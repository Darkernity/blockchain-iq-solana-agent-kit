import { isAddress } from '@solana/kit';

export const BRIEF_URL = 'https://www.blockchainiq.co/api/x402/v1/brief';
export const NETWORK = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const PAY_TO = 'HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu';
export const BRIEF_CAP = 10_000n;
export const RPC_URL = 'https://api.mainnet-beta.solana.com';
export const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';

export class BiqError extends Error {
  constructor(code, message, { status, payment } = {}) {
    super(message);
    this.name = 'BiqError';
    this.code = code;
    this.status = status;
    this.payment = payment;
  }

  toJSON() {
    return { code: this.code, message: this.message, httpStatus: this.status, payment: this.payment };
  }
}

export function budgetAtomic(value = '0.01') {
  if (typeof value !== 'string' || value.length > 24 || !/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value) || /\s/.test(value)) {
    throw new BiqError('CONFIG', 'The USDC budget must be a non-negative decimal string with at most six decimal places.');
  }
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

function validAddress(value) {
  if (typeof value !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  return isAddress(value);
}

function refuse(code, message) {
  throw new BiqError(code, message, { status: 402 });
}

function checkOffer(offer, signerAddress) {
  if (offer.scheme !== 'exact' || offer.asset !== MINT || offer.payTo !== PAY_TO) {
    refuse('PAYMENT_TERMS', 'Expected exact Solana mainnet USDC to the Blockchain IQ catalog recipient.');
  }
  if (typeof offer.amount !== 'string' || !/^[1-9]\d{0,19}$/.test(offer.amount) || /\D/.test(offer.amount)) {
    refuse('INVALID_CHALLENGE', 'Expected positive integer USDC atomic units.');
  }
  if (!Number.isInteger(offer.maxTimeoutSeconds) || offer.maxTimeoutSeconds < 1 || offer.maxTimeoutSeconds > 300) {
    refuse('PAYMENT_TERMS', 'The offer must specify a timeout of 1 through 300 whole seconds.');
  }
  const extra = offer.extra;
  if (!validAddress(extra?.feePayer) || extra.feePayer === signerAddress) {
    refuse('FEE_PAYER', 'The offer needs a valid facilitator fee payer distinct from the buyer.');
  }
  // The SDK interprets extras such as splits and a seller-supplied blockhash.
  // Only the single-recipient terms supported by this package may reach it.
  const allowed = ['feePayer', 'ataCreationRequired', 'transactionVersions'];
  if (Object.keys(extra).some(key => !allowed.includes(key)) ||
      ('ataCreationRequired' in extra && typeof extra.ataCreationRequired !== 'boolean') ||
      ('transactionVersions' in extra && !(Array.isArray(extra.transactionVersions) &&
        extra.transactionVersions.includes(0) && extra.transactionVersions.every(v => v === 0 || v === 1)))) {
    refuse('PAYMENT_TERMS', 'Unsupported Solana payment extras. This client accepts a single recipient and a v0 transaction.');
  }
  return BigInt(offer.amount);
}

/** Select and narrow one v2 offer before the SDK can see any payment terms. */
export function selectOffer(url, challenge, remaining, signerAddress) {
  if (challenge?.x402Version !== 2 || !Array.isArray(challenge.accepts) || !challenge.accepts.length) {
    refuse('INVALID_CHALLENGE', 'Expected an x402 v2 PAYMENT-REQUIRED header with offers.');
  }
  if (url !== BRIEF_URL || challenge.resource?.url !== BRIEF_URL) {
    refuse('RESOURCE_MISMATCH', 'The requested URL and challenge must both match the exact Blockchain IQ brief URL.');
  }
  let selected;
  let firstError;
  for (const offer of challenge.accepts) {
    if (offer?.network !== NETWORK) continue;
    try {
      const amount = checkOffer(offer, signerAddress);
      if (!selected || amount < selected.amount) selected = { offer, amount };
    } catch (error) {
      if (!(error instanceof BiqError)) throw error;
      firstError ??= error;
    }
  }
  if (!selected) throw firstError ?? new BiqError('NETWORK', 'No exact Solana mainnet offer is available.', { status: 402 });
  if (selected.amount > BRIEF_CAP) refuse('PRICE_CAP', 'The quote exceeds the fixed 0.01 USDC brief cap.');
  if (selected.amount > remaining) refuse('BUDGET', 'The quote exceeds the remaining session budget.');
  return {
    amount: selected.amount,
    required: { x402Version: 2, resource: { url: BRIEF_URL }, accepts: [selected.offer] },
  };
}
