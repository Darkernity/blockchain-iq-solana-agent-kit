import { getAddressEncoder, getProgramDerivedAddress, isAddress } from '@solana/kit';
import { readLimitedText } from '@x402/core/http';
import { MAINNET_GENESIS, RPC_URL } from './policy.js';
import { waitFor } from './wait.js';

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const UNAVAILABLE = { status: 'rpc_unavailable', reason: 'malformed_reply' };

// Only fixed diagnostic codes leave the RPC boundary. A URL or error body can contain credentials.
class RpcFailure extends Error {}

// Check the JSON-RPC envelope before interpreting a null account as evidence of absence.
async function readRpc(url, method, params, signal) {
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params }),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new RpcFailure(response.status === 429 ? 'rate_limited' : 'http_error');
  }
  let body;
  try { body = JSON.parse(await readLimitedText(response, 16 * 1024)); }
  catch { throw new RpcFailure('malformed_reply'); }
  if (body?.jsonrpc !== '2.0' || body.id !== method) throw new RpcFailure('malformed_reply');
  if ('error' in body) throw new RpcFailure('rpc_error');
  if (!('result' in body)) throw new RpcFailure('malformed_reply');
  return body.result;
}

function accountStatus(result, mint, recipient) {
  const slot = result?.context?.slot;
  if (!Number.isSafeInteger(slot) || slot < 0) return UNAVAILABLE;
  const account = result.value;
  if (account === null) return { status: 'destination_missing' };
  if (typeof account?.owner !== 'string' || !isAddress(account.owner) || typeof account.executable !== 'boolean' ||
      !Number.isInteger(account.lamports) || account.lamports <= 0 || !Number.isInteger(account.rentEpoch) || account.rentEpoch < 0) {
    return UNAVAILABLE;
  }
  if (account.owner !== TOKEN_PROGRAM) return { status: 'destination_mismatch', reason: 'program_owner' };
  if (account.executable) return { status: 'destination_mismatch', reason: 'executable' };

  // Classic SPL Token Account layout. Buffer.from alone accepts malformed base64.
  const { data, space } = account;
  if (!Array.isArray(data) || data.length !== 2 || data[1] !== 'base64' || typeof data[0] !== 'string') return UNAVAILABLE;
  const bytes = Buffer.from(data[0], 'base64');
  if (bytes.length !== 165 || (space != null && space !== bytes.length) || bytes.toString('base64') !== data[0]) {
    return UNAVAILABLE;
  }
  // Validate the state enum and COption tags for delegate, native reserve and close authority.
  if (bytes[108] > 2 || [72, 109, 129].some(offset => bytes.readUInt32LE(offset) > 1)) return UNAVAILABLE;
  if (!bytes.subarray(0, 32).equals(mint)) return { status: 'destination_mismatch', reason: 'mint' };
  if (!bytes.subarray(32, 64).equals(recipient)) return { status: 'destination_mismatch', reason: 'token_owner' };
  if (bytes[108] !== 1) return { status: 'destination_mismatch', reason: 'state' };
  // A wrapped SOL account cannot also be a USDC account.
  if (bytes.readUInt32LE(109) === 1) return { status: 'destination_mismatch', reason: 'native_token' };
  return { status: 'ready' };
}

/** Called only with the offer selected by the unsigned quote. No signer or purchase callback. */
export async function checkDestination({ network, asset, payTo, amount, maxTimeoutSeconds }, rpcUrl) {
  const address = getAddressEncoder();
  const recipient = address.encode(payTo);
  const mint = address.encode(asset);
  const [destinationAta] = await getProgramDerivedAddress({
    programAddress: ATA_PROGRAM, seeds: [recipient, address.encode(TOKEN_PROGRAM), mint],
  });
  const summary = { mode: 'unsigned_preflight', network, mint: asset, payTo, amountAtomic: amount, destinationAta };
  const signal = AbortSignal.timeout(Math.min(10_000, maxTimeoutSeconds * 1000));
  const read = (method, params) => waitFor(readRpc(rpcUrl, method, params, signal), signal);
  try {
    if (rpcUrl !== new URL(RPC_URL).href && await read('getGenesisHash', []) !== MAINNET_GENESIS) {
      return { ...summary, ...UNAVAILABLE, reason: 'wrong_network' };
    }
    const result = await read('getAccountInfo', [destinationAta, { encoding: 'base64', commitment: 'confirmed' }]);
    return { ...summary, ...accountStatus(result, mint, recipient) };
  } catch (error) {
    const reason = signal.aborted ? 'timeout' : error instanceof RpcFailure ? error.message : 'transport';
    return { ...summary, ...UNAVAILABLE, reason };
  }
}
