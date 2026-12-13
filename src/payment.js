import https from 'node:https';
import { Readable } from 'node:stream';
import { createSolanaRpc, isAddress, isSignature } from '@solana/kit';
import { x402Client } from '@x402/core/client';
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader, readLimitedText } from '@x402/core/http';
import { ExactSvmScheme } from '@x402/svm/exact/client';
import { BiqError, BRIEF_URL, MAINNET_GENESIS, NETWORK, PAY_TO, RPC_URL, budgetAtomic, selectOffer } from './policy.js';
import { checkDestination } from './preflight.js';
import { waitFor } from './wait.js';

const RECONCILE = 'Check the original Solana USDC transfer before another purchase.';

// One Node HTTPS request. There is no redirect, retry, or payment-recovery handler.
function getOnce(url, { headers, signal }) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers, signal }, incoming => {
      const status = incoming.statusCode;
      const bodyless = [204, 205, 304].includes(status);
      if (bodyless) incoming.resume();
      resolve(new Response(bodyless ? null : Readable.toWeb(incoming), { status, headers: incoming.headers }));
    }).on('error', reject);
  });
}

function discard(response) {
  void response.body?.cancel().catch(() => {});
}

function readChallenge(response) {
  discard(response);
  try {
    const header = response.headers.get('PAYMENT-REQUIRED');
    if (header) return decodePaymentRequiredHeader(header);
  } catch { /* A malformed offer never reaches the signer. */ }
  throw new BiqError('INVALID_CHALLENGE', 'HTTP 402 needs a readable x402 v2 PAYMENT-REQUIRED header.', { status: 402 });
}

function settlement(response, submitted, signerAddress) {
  const header = response.headers.get('PAYMENT-RESPONSE');
  const uncertain = warning => ({ ...submitted, warning: warning + ' ' + RECONCILE });
  if (!header) return uncertain('Missing PAYMENT-RESPONSE.');
  try {
    const receipt = decodePaymentResponseHeader(header);
    if (receipt.network !== NETWORK || (receipt.payer !== undefined && receipt.payer !== signerAddress) ||
        (receipt.amount !== undefined && receipt.amount !== submitted.amountAtomic)) {
      return uncertain('Settlement fields differ from the authorized transfer.');
    }
    const hasTransaction = typeof receipt.transaction === 'string' && isSignature(receipt.transaction) &&
      receipt.transaction !== '1'.repeat(64);
    const evidence = hasTransaction ? { success: receipt.success, network: NETWORK, transaction: receipt.transaction,
      ...(receipt.payer ? { payer: receipt.payer } : {}), ...(receipt.amount ? { amount: receipt.amount } : {}) } : null;
    if (receipt.success === false) {
      return { ...uncertain('Facilitator reported failure.'), settlement: 'reported_failed', receipt: evidence };
    }
    if (receipt.success === true && evidence) {
      return { ...submitted, settlement: 'reported_settled', receipt: evidence };
    }
  } catch { /* Preserve the brief even when receipt decoding fails. */ }
  return uncertain('Unusable Solana settlement receipt.');
}

export function checkedRpcUrl(value = RPC_URL) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.hash) return url.href;
  } catch { /* Never include a host's RPC credentials in errors. */ }
  throw new BiqError('CONFIG', 'The RPC URL must be an absolute HTTPS URL without userinfo or a fragment.');
}

async function buildAuthorization(required, signer, rpcUrl, signal) {
  if (rpcUrl !== new URL(RPC_URL).href) {
    const genesis = await createSolanaRpc(rpcUrl).getGenesisHash().send({ abortSignal: signal });
    if (genesis !== MAINNET_GENESIS) throw new BiqError('RPC_NETWORK', 'The configured RPC did not identify Solana mainnet.');
  }
  // Expose only partial signing to the SDK, even when a host also supports sending.
  let called = false;
  const guardedSigner = {
    address: signer.address,
    async signTransactions(transactions, config) {
      signal.throwIfAborted();
      if (called || transactions.length !== 1) throw new Error('Expected one transaction for this offer.');
      called = true;
      const signatures = await signer.signTransactions(transactions, { ...config, abortSignal: signal });
      signal.throwIfAborted();
      const own = signatures?.[0]?.[this.address];
      if (signatures?.length !== 1 || Object.keys(signatures[0] ?? {}).length !== 1 ||
          !(own instanceof Uint8Array) || own.length !== 64 || !own.some(byte => byte !== 0)) {
        throw new Error('Expected one buyer signature.');
      }
      return signatures;
    },
  };
  const scheme = new ExactSvmScheme(guardedSigner, { rpcUrl, transactionVersions: [0] });
  const sdk = new x402Client().register(NETWORK, scheme);
  const payload = await sdk.createPaymentPayload(required);
  if (!called) throw new Error('The buyer was not asked to sign.');
  return encodePaymentSignatureHeader(payload);
}

/** Owns one process-local spending budget. The only configurable transport seam is host-side. */
export function createBriefClient({ signer, budgetUsdc, rpcUrl, request = getOnce } = {}) {
  const budget = budgetAtomic(budgetUsdc);
  const rpc = checkedRpcUrl(rpcUrl);
  if (signer !== undefined && (typeof signer?.address !== 'string' || !isAddress(signer.address) ||
      typeof signer.signTransactions !== 'function')) {
    throw new BiqError('CONFIG', 'Supply a Solana Kit partial transaction signer with address and signTransactions.');
  }
  let committed = 0n;
  let needsReview = false;
  let purchasing = false;

  async function read(signal, authorization, payment) {
    const headers = { Accept: 'application/json', 'Accept-Encoding': 'identity', 'Cache-Control': 'no-store' };
    if (authorization) headers['PAYMENT-SIGNATURE'] = authorization;
    let response;
    try {
      signal.throwIfAborted();
      response = await waitFor(request(BRIEF_URL, { method: 'GET', headers, signal, redirect: 'manual' }), signal);
    } catch {
      throw new BiqError('TRANSPORT', payment ? 'Signed request outcome unknown. ' + RECONCILE :
        'Unsigned request failed. Check HTTPS access to www.blockchainiq.co.', { payment });
    }
    const wrongLocation = response.redirected || response.type === 'opaqueredirect' || (response.url && response.url !== BRIEF_URL);
    if (wrongLocation || (response.status >= 300 && response.status < 400)) {
      discard(response);
      const evidence = payment && !wrongLocation ? settlement(response, payment, signer.address) : payment;
      throw new BiqError('REDIRECT', 'Blocked a redirect at the brief endpoint.' + (payment ? ' ' + RECONCILE : ''),
        { status: response.status, payment: evidence });
    }
    return response;
  }

  async function readData(response, payment, signal) {
    const status = response.status;
    if (status !== 200) {
      discard(response);
      throw new BiqError(status === 402 ? 'PAYMENT_REJECTED' : 'HTTP_ERROR',
        'Blockchain IQ returned HTTP ' + status + '.' + (payment ? ' ' + RECONCILE : ''), { status, payment });
    }
    try {
      const body = await waitFor(readLimitedText(response, 1024 * 1024), signal);
      return { brief: JSON.parse(body), payment };
    } catch {
      throw new BiqError('BRIEF_BODY', 'Could not read the complete brief as JSON.' + (payment ? ' ' + RECONCILE : ''),
        { status, payment });
    }
  }

  function terms(response) {
    return selectOffer(BRIEF_URL, readChallenge(response), budget - committed, signer?.address);
  }

  async function purchase(signal) {
    if (needsReview) throw new BiqError('RECONCILE', RECONCILE);
    const initial = await read(signal);
    if (initial.status !== 402) return readData(initial, null, signal);
    const { amount, required } = terms(initial);
    if (!signer) throw new BiqError('SIGNER_REQUIRED', 'This quote requires a host-supplied Solana Kit signer.', { status: 402 });
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(required.accepts[0].maxTimeoutSeconds * 1000)]);
    committed += amount;
    let authorization;
    try {
      deadline.throwIfAborted();
      authorization = await waitFor(buildAuthorization(required, signer, rpc, deadline), deadline);
      deadline.throwIfAborted();
    } catch (error) {
      committed -= amount;
      if (error instanceof BiqError && error.code === 'RPC_NETWORK') throw error;
      throw new BiqError('PREPARATION', 'Could not prepare payment. Check the mainnet RPC, signer and deadline. No paid GET was sent.');
    }
    const submitted = { amountAtomic: amount.toString(), network: NETWORK, payTo: PAY_TO, settlement: 'unconfirmed', receipt: null };
    needsReview = true;
    const response = await read(deadline, authorization, submitted);
    const payment = settlement(response, submitted, signer.address);
    const result = await readData(response, payment, deadline);
    needsReview = payment.settlement !== 'reported_settled';
    return result;
  }

  async function quote() {
    const response = await read(AbortSignal.timeout(30_000));
    if (response.status !== 402) {
      discard(response);
      throw new BiqError('NO_QUOTE', 'Expected a 402 offer for the brief.', { status: response.status });
    }
    const { required } = terms(response);
    return { mode: 'unsigned_quote', resource: BRIEF_URL, ...required.accepts[0] };
  }

  return {
    spending() {
      return { budgetAtomic: String(budget), remainingAtomic: String(budget - committed), needsReview };
    },
    quote,
    async preflight() {
      return checkDestination(await quote(), rpc);
    },
    async fetchBrief({ signal } = {}) {
      if (purchasing) throw new BiqError('IN_PROGRESS', 'A brief purchase is already in progress in this session.');
      purchasing = true;
      try {
        const timeout = AbortSignal.timeout(30_000);
        return await purchase(signal ? AbortSignal.any([signal, timeout]) : timeout);
      } finally {
        purchasing = false;
      }
    },
  };
}
