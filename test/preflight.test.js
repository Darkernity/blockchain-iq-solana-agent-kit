import assert from 'node:assert/strict';
import test from 'node:test';
import { getAddressEncoder } from '@solana/kit';
import { createBriefClient } from '../src/index.js';
import { MAINNET_GENESIS, MINT, NETWORK, PAY_TO, RPC_URL } from '../src/policy.js';
import { buyer, capture, challenge, offer, sequence, stubSigner, tokenProgram } from './fixture.js';

const destinationAta = '125cp4PdbGujPCwuvHE8FQPfgnvgZAjmYhnZWS8YWvZd';
const info = value => ({ context: { slot: 42 }, value });

function account({ mint = MINT, tokenOwner = PAY_TO, state = 1, delegateTag = 0, nativeTag = 0, ...fields } = {}) {
  const bytes = Buffer.alloc(165);
  const address = getAddressEncoder();
  bytes.set(address.encode(mint), 0);
  bytes.set(address.encode(tokenOwner), 32);
  bytes.writeUInt32LE(delegateTag, 72);
  bytes[108] = state;
  bytes.writeUInt32LE(nativeTag, 109);
  return { owner: tokenProgram, executable: false, lamports: 1, rentEpoch: 0, space: bytes.length,
    data: [bytes.toString('base64'), 'base64'], ...fields };
}

async function preflight(t, reply, { required = capture, genesis, methods = ['getAccountInfo'] } = {}) {
  const rpcUrl = genesis ? RPC_URL + '/fixture' : RPC_URL;
  const wire = sequence(challenge(required));
  const sign = t.mock.fn();
  const client = createBriefClient({ ...wire, rpcUrl, signer: stubSigner(sign) });
  const budget = client.spending();
  const rpc = t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { id, method } = JSON.parse(init.body);
    if (typeof reply === 'function') return reply(id);
    return Response.json({ jsonrpc: '2.0', id, result: method === 'getGenesisHash' ? genesis : reply });
  });
  try {
    return await client.preflight();
  } finally {
    assert.equal(sign.mock.callCount(), 0);
    assert.equal(wire.calls.length, 1);
    assert.equal(new Headers(wire.calls[0].headers).has('PAYMENT-SIGNATURE'), false);
    assert.deepEqual(client.spending(), budget);
    assert.deepEqual(rpc.mock.calls.map(({ arguments: [url, init] }) => {
      assert.equal(url, new URL(rpcUrl).href);
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'error');
      assert.equal(new Headers(init.headers).has('PAYMENT-SIGNATURE'), false);
      const { method, params } = JSON.parse(init.body);
      if (method === 'getAccountInfo') assert.deepEqual(params, [destinationAta, { encoding: 'base64', commitment: 'confirmed' }]);
      return method;
    }), methods);
  }
}

test('preflight derives the seller ATA from the lowest guarded offer without buying', async t => {
  const required = { ...capture, accepts: [...capture.accepts,
    { ...offer, amount: '1', payTo: buyer }, { ...offer, amount: '9000', destinationAta: buyer }] };
  const result = await preflight(t, info(account()), { required });
  assert.deepEqual(result, { mode: 'unsigned_preflight', network: NETWORK, mint: MINT, payTo: PAY_TO,
    amountAtomic: '9000', destinationAta, status: 'ready' });
});

test('preflight rejects unpinned terms before any RPC', async t => {
  const required = { ...capture, accepts: [{ ...offer, asset: buyer }] };
  await assert.rejects(preflight(t, null, { required, methods: [] }), { code: 'PAYMENT_TERMS' });
});

test('preflight distinguishes an explicitly missing ATA', async t => {
  assert.equal((await preflight(t, info(null))).status, 'destination_missing');
});

test('a request to create the destination does not make a missing ATA ready', async t => {
  const required = { ...capture, accepts: [{ ...offer, extra: { ...offer.extra, ataCreationRequired: true } }] };
  assert.equal((await preflight(t, info(null), { required })).status, 'destination_missing');
});

for (const [name, fields, reason] of [
  ['another program', { owner: buyer }, 'program_owner'],
  ['an executable account', { executable: true }, 'executable'],
  ['another mint', { mint: buyer }, 'mint'],
  ['another token owner', { tokenOwner: buyer }, 'token_owner'],
  ['an uninitialized account', { state: 0 }, 'state'],
  ['a frozen account', { state: 2 }, 'state'],
  ['a USDC account marked as native SOL', { nativeTag: 1 }, 'native_token'],
]) {
  test('preflight rejects ' + name, async t => {
    const result = await preflight(t, info(account(fields)));
    assert.deepEqual([result.status, result.reason], ['destination_mismatch', reason]);
  });
}

for (const [name, reply, reason = 'malformed_reply'] of [
  ['transport failure', () => { throw Error('private RPC details'); }, 'transport'],
  ['HTTP failure', () => new Response(null, { status: 503 }), 'http_error'],
  ['rate limiting', () => new Response('private RPC details', { status: 429 }), 'rate_limited'],
  ['malformed JSON', () => new Response('{')],
  ['RPC error', id => Response.json({ jsonrpc: '2.0', id, error: { code: -32000, message: 'private RPC details' } }), 'rpc_error'],
  ['wrong response ID', () => Response.json({ jsonrpc: '2.0', id: 'wrong', result: info(account()) })],
  ['missing context', { value: null }],
  ['missing value', { context: { slot: 42 } }],
  ['malformed metadata', info(account({ lamports: '1' }))],
  ['an invalid account state', info(account({ state: 3 }))],
  ['an invalid delegate tag', info(account({ delegateTag: 2 }))],
  ['an invalid native reserve tag', info(account({ nativeTag: 2 }))],
  ['truncated account', info(account({ data: ['AAAA', 'base64'] }))],
  ['invalid base64', info(account({ data: [account().data[0] + '!', 'base64'] }))],
]) {
  test('preflight reports RPC unavailable on ' + name, async t => {
    const result = await preflight(t, reply);
    assert.equal(result.status, 'rpc_unavailable');
    assert.equal(result.reason, reason);
    assert.ok(!JSON.stringify(result).includes('private RPC details'));
  });
}

test('preflight checks the custom RPC network before reading the ATA', async t => {
  const result = await preflight(t, info(account()), { genesis: MAINNET_GENESIS, methods: ['getGenesisHash', 'getAccountInfo'] });
  assert.equal(result.status, 'ready');
});

test('preflight stops at a custom RPC with the wrong genesis', async t => {
  const result = await preflight(t, info(account()), { genesis: MINT, methods: ['getGenesisHash'] });
  assert.equal(result.status, 'rpc_unavailable');
  assert.equal(result.reason, 'wrong_network');
});

test('the preflight deadline ends a stalled RPC without another request', async t => {
  const controller = new AbortController();
  const original = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', ms => ms === 10_000 ? controller.signal : original(ms));
  const result = await preflight(t, () => {
    controller.abort(Error('private RPC details'));
    return new Promise(() => {});
  });
  assert.equal(result.status, 'rpc_unavailable');
  assert.equal(result.reason, 'timeout');
  assert.ok(!JSON.stringify(result).includes('private RPC details'));
});
