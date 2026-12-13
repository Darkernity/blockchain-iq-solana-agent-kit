import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import test from 'node:test';
import { getAddressEncoder, getCompiledTransactionMessageDecoder, getProgramDerivedAddress, getTransactionDecoder } from '@solana/kit';
import { decodePaymentSignatureHeader } from '@x402/core/http';
import { createBriefClient } from '../src/payment.js';
import { BRIEF_URL, MINT, NETWORK, PAY_TO, RPC_URL } from '../src/policy.js';
import { buyer, capture, challenge, example, mockRpc, offer, sequence, settlementHeader, signatureMarker, stubSigner, tokenProgram } from './fixture.js';

const onlyOffer = changed => ({ ...capture, accepts: [{ ...offer, ...changed }] });

for (const [name, required, code] of [
  ['changed resource query', { ...capture, resource: { url: BRIEF_URL + '?a=1' } }, 'RESOURCE_MISMATCH'],
  ['lookalike origin', { ...capture, resource: { url: BRIEF_URL.replace('www.', 'x.') } }, 'RESOURCE_MISMATCH'],
  ['v1', { ...capture, x402Version: 1 }, 'INVALID_CHALLENGE'],
  ['no offers', { ...capture, accepts: [] }, 'INVALID_CHALLENGE'],
  ['devnet', onlyOffer({ network: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1' }), 'NETWORK'],
  ['non-exact scheme', onlyOffer({ scheme: 'upto' }), 'PAYMENT_TERMS'],
  ['wrong mint', onlyOffer({ asset: PAY_TO }), 'PAYMENT_TERMS'],
  ['case-changed recipient', onlyOffer({ payTo: PAY_TO.toLowerCase() }), 'PAYMENT_TERMS'],
  ['zero', onlyOffer({ amount: '0' }), 'INVALID_CHALLENGE'],
  ['fractional atom', onlyOffer({ amount: '0.1' }), 'INVALID_CHALLENGE'],
  ['numeric amount', onlyOffer({ amount: 10000 }), 'INVALID_CHALLENGE'],
  ['one atom over cap', onlyOffer({ amount: '10001' }), 'PRICE_CAP'],
  ['missing fee payer', onlyOffer({ extra: {} }), 'FEE_PAYER'],
  ['malformed fee payer', onlyOffer({ extra: { feePayer: '0OIl' } }), 'FEE_PAYER'],
  ['buyer as fee payer', onlyOffer({ extra: { feePayer: buyer } }), 'FEE_PAYER'],
  ['alternate split recipient', onlyOffer({ extra: { ...offer.extra, splits: [{ payTo: buyer, amount: '1000' }] } }), 'PAYMENT_TERMS'],
  ['seller-selected blockhash', onlyOffer({ extra: { ...offer.extra, recentBlockhash: MINT } }), 'PAYMENT_TERMS'],
  ['incompatible version', onlyOffer({ extra: { ...offer.extra, transactionVersions: [1] } }), 'PAYMENT_TERMS'],
  ['zero timeout', onlyOffer({ maxTimeoutSeconds: 0 }), 'PAYMENT_TERMS'],
  ['fractional timeout', onlyOffer({ maxTimeoutSeconds: 1.5 }), 'PAYMENT_TERMS'],
  ['excessive timeout', onlyOffer({ maxTimeoutSeconds: 301 }), 'PAYMENT_TERMS'],
]) {
  test('refuses ' + name + ' before RPC, signing or a second GET', async t => {
    const methods = mockRpc(t);
    const wire = sequence(challenge(required));
    const sign = t.mock.fn();
    const client = createBriefClient({ ...wire, signer: stubSigner(sign), budgetUsdc: '0.10' });
    await assert.rejects(client.fetchBrief(), { code });
    assert.deepEqual([methods.length, sign.mock.callCount(), wire.calls.length], [0, 0, 1]);
    assert.equal(client.spending().remainingAtomic, '100000');
  });
}

test('missing, malformed and body-only 402 challenges fail closed', async () => {
  for (const headers of [{}, { 'payment-required': 'not base64!' }]) {
    const wire = sequence(Response.json(capture, { status: 402, headers }));
    await assert.rejects(createBriefClient(wire).fetchBrief(), { code: 'INVALID_CHALLENGE' });
    assert.equal(wire.calls.length, 1);
  }
});

test('a lower valid Solana offer is selected from a mixed-chain 402 without any signing', async () => {
  const wire = sequence(challenge({ ...capture, accepts: [...capture.accepts, { ...offer, amount: '9000' }] }));
  const quote = await createBriefClient(wire).quote();
  assert.deepEqual([quote.mode, quote.network, quote.amount, wire.calls.length], ['unsigned_quote', NETWORK, '9000', 1]);
  assert.equal(wire.calls[0].headers['PAYMENT-SIGNATURE'], undefined);
});

async function tokenAccount(owner) {
  const addr = getAddressEncoder();
  const [ata] = await getProgramDerivedAddress({
    programAddress: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
    seeds: [addr.encode(owner), addr.encode(tokenProgram), addr.encode(MINT)],
  });
  return ata;
}

test('the real SDK encodes one v0 TransferChecked to the seller ATA and leaves the facilitator signature empty', async t => {
  const methods = mockRpc(t);
  const sign = t.mock.fn(stubSigner().signTransactions);
  const ok = Response.json(example, { headers: { 'payment-response': settlementHeader() } });
  const wire = sequence(challenge(), ok, challenge());
  const client = createBriefClient({ signer: stubSigner(sign), ...wire });
  const result = await client.fetchBrief();
  assert.deepEqual(result.brief, example);
  assert.equal(result.payment.settlement, 'reported_settled');
  assert.ok(result.payment.receipt.transaction);
  assert.equal(sign.mock.callCount(), 1);
  assert.deepEqual(methods, ['getAccountInfo', 'getLatestBlockhash']);
  assert.equal(wire.calls.length, 2);
  assert.equal(wire.calls[0].headers['PAYMENT-SIGNATURE'], undefined);
  const payload = decodePaymentSignatureHeader(wire.calls[1].headers['PAYMENT-SIGNATURE']);
  assert.equal(payload.resource.url, BRIEF_URL);
  assert.deepEqual(payload.accepted, offer);
  const tx = getTransactionDecoder().decode(Buffer.from(payload.payload.transaction, 'base64'));
  assert.equal(tx.signatures[offer.extra.feePayer], null);
  assert.deepEqual([...tx.signatures[buyer]], [...signatureMarker()]);
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  assert.equal(msg.version, 0);
  assert.equal(msg.staticAccounts[0], offer.extra.feePayer);
  const transfers = msg.instructions.filter(ix => msg.staticAccounts[ix.programAddressIndex] === tokenProgram);
  assert.equal(transfers.length, 1);
  assert.deepEqual(transfers[0].accountIndices.map(i => msg.staticAccounts[i]), [await tokenAccount(buyer), MINT, await tokenAccount(PAY_TO), buyer]);
  const data = Buffer.from(transfers[0].data);
  assert.deepEqual([data[0], data.readBigUInt64LE(1), data[9]], [12, 10_000n, 6]);
  await assert.rejects(client.fetchBrief(), { code: 'BUDGET' });
  assert.equal(sign.mock.callCount(), 1);
});

test('one atom below budget refuses signing even at the catalog cap', async t => {
  const methods = mockRpc(t);
  const wire = sequence(challenge());
  await assert.rejects(createBriefClient({ signer: stubSigner(), ...wire, budgetUsdc: '0.009999' }).fetchBrief(), { code: 'BUDGET' });
  assert.deepEqual(methods, []);
});

test('optional destination ATA creation is funded by the facilitator, with no buyer rent instruction', async t => {
  const methods = mockRpc(t);
  const required = onlyOffer({ extra: { ...offer.extra, ataCreationRequired: true } });
  const wire = sequence(challenge(required), Response.json(example));
  await createBriefClient({ ...wire, signer: stubSigner() }).fetchBrief();
  const payload = decodePaymentSignatureHeader(wire.calls[1].headers['PAYMENT-SIGNATURE']);
  const tx = getTransactionDecoder().decode(Buffer.from(payload.payload.transaction, 'base64'));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  const creation = msg.instructions.filter(ix => msg.staticAccounts[ix.programAddressIndex] === 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
  assert.equal(creation.length, 1);
  assert.deepEqual(creation[0].accountIndices.slice(0, 4).map(i => msg.staticAccounts[i]),
    [offer.extra.feePayer, await tokenAccount(PAY_TO), PAY_TO, MINT]);
  assert.deepEqual(methods, ['getAccountInfo', 'getAccountInfo', 'getLatestBlockhash']);
});

test('the production HTTPS transport issues one unsigned GET and one signed GET even on HTTP 421', async t => {
  mockRpc(t);
  const calls = [];
  t.mock.method(https, 'get', (url, options, callback) => {
    assert.equal(url, BRIEF_URL);
    calls.push(options.headers);
    const response = Readable.from([]);
    response.statusCode = calls.length === 1 ? 402 : 421;
    response.headers = calls.length === 1 ? Object.fromEntries(challenge().headers) : {};
    queueMicrotask(() => callback(response));
    return new EventEmitter();
  });
  await assert.rejects(createBriefClient({ signer: stubSigner() }).fetchBrief(), { code: 'HTTP_ERROR', status: 421 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0]['PAYMENT-SIGNATURE'], undefined);
  assert.equal(decodePaymentSignatureHeader(calls[1]['PAYMENT-SIGNATURE']).accepted.network, NETWORK);
});

test('competing purchases cannot reserve the same budget twice', async t => {
  mockRpc(t);
  const held = Promise.withResolvers();
  const wire = sequence(() => held.promise, Response.json(example));
  const client = createBriefClient({ signer: stubSigner(), ...wire });
  const first = client.fetchBrief();
  await assert.rejects(client.fetchBrief(), { code: 'IN_PROGRESS' });
  held.resolve(challenge());
  await first;
  assert.equal(wire.calls.length, 2);
});

for (const [name, header, state] of [
  ['absent', null, 'unconfirmed'],
  ['unreadable', 'invalid!', 'unconfirmed'],
  ['another network', settlementHeader({ network: 'eip155:8453' }), 'unconfirmed'],
  ['another payer', settlementHeader({ payer: PAY_TO }), 'unconfirmed'],
  ['different amount', settlementHeader({ amount: '10001' }), 'unconfirmed'],
  ['invalid signature', settlementHeader({ transaction: 'wrong' }), 'unconfirmed'],
  ['reported failure', settlementHeader({ success: false }), 'reported_failed'],
]) {
  test('paid brief survives receipt ' + name + ' and prevents a blind second purchase', async t => {
    mockRpc(t);
    const wire = sequence(challenge(), Response.json(example, { headers: header ? { 'payment-response': header } : {} }));
    const client = createBriefClient({ signer: stubSigner(), budgetUsdc: '0.02', ...wire });
    const result = await client.fetchBrief();
    assert.deepEqual(result.brief, example);
    assert.equal(result.payment.settlement, state);
    if (state === 'reported_failed') assert.equal(result.payment.receipt.success, false);
    else assert.equal(result.payment.receipt, null);
    assert.match(result.payment.warning, /original Solana USDC transfer/);
    assert.equal(client.spending().remainingAtomic, '10000');
    await assert.rejects(client.fetchBrief(), { code: 'RECONCILE' });
    assert.equal(wire.calls.length, 2);
  });
}

for (const [name, reply, code] of [
  ['lost reply', () => { throw Error('fixture lost acknowledgement'); }, 'TRANSPORT'],
  ['second 402', challenge, 'PAYMENT_REJECTED'],
  ['HTTP 503', () => new Response(null, { status: 503 }), 'HTTP_ERROR'],
  ['redirect', () => new Response(null, { status: 307, headers: { location: 'https://example.invalid' } }), 'REDIRECT'],
  ['truncated JSON', () => new Response('{', { headers: { 'payment-response': settlementHeader() } }), 'BRIEF_BODY'],
]) {
  test('signed ' + name + ' retains payment context and never replays', async t => {
    mockRpc(t);
    const wire = sequence(challenge(), () => reply());
    const client = createBriefClient({ signer: stubSigner(), ...wire });
    await assert.rejects(client.fetchBrief(), error => {
      assert.equal(error.code, code);
      assert.equal(error.payment.amountAtomic, '10000');
      if (code === 'BRIEF_BODY') assert.ok(error.payment.receipt.transaction);
      return true;
    });
    assert.equal(client.spending().remainingAtomic, '0');
    await assert.rejects(client.fetchBrief(), { code: 'RECONCILE' });
    assert.equal(wire.calls.filter(o => o.headers['PAYMENT-SIGNATURE']).length, 1);
  });
}

test('the first redirect, unsigned 503 and missing signer have no payment context', async () => {
  for (const [response, code] of [[new Response(null, { status: 302 }), 'REDIRECT'],
    [new Response(null, { status: 503 }), 'HTTP_ERROR'], [challenge(), 'SIGNER_REQUIRED']]) {
    const wire = sequence(response);
    await assert.rejects(createBriefClient(wire).fetchBrief(), e => e.code === code && !e.payment);
    assert.equal(wire.calls.length, 1);
  }
});

test('wrong RPC genesis halts before mint lookup or signing', async t => {
  const methods = mockRpc(t, call => call.method === 'getGenesisHash' ? MINT : undefined);
  const sign = t.mock.fn();
  const wire = sequence(challenge());
  const client = createBriefClient({ ...wire, rpcUrl: RPC_URL + '/fixture', signer: stubSigner(sign) });
  await assert.rejects(client.fetchBrief(), { code: 'RPC_NETWORK' });
  assert.deepEqual(methods, ['getGenesisHash']);
  assert.equal(sign.mock.callCount(), 0);
});

test('an empty signer result or signer error cannot send a payload or burn a reservation', async t => {
  mockRpc(t);
  for (const sign of [async () => [{}], async () => { throw Error('private signer diagnostics'); }]) {
    const wire = sequence(challenge());
    const client = createBriefClient({ ...wire, signer: stubSigner(sign) });
    await assert.rejects(client.fetchBrief(), e => e.code === 'PREPARATION' && !JSON.stringify(e).includes('private signer diagnostics'));
    assert.equal(client.spending().remainingAtomic, '10000');
    assert.equal(wire.calls.length, 1);
  }
});

test('cancellation while the signer is pending cannot submit its late result', async t => {
  mockRpc(t);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const controller = new AbortController();
  const signer = stubSigner(async () => { entered.resolve(); await release.promise; return [{ [buyer]: signatureMarker() }]; });
  const wire = sequence(challenge());
  const client = createBriefClient({ ...wire, signer });
  const pending = client.fetchBrief({ signal: controller.signal });
  await entered.promise;
  controller.abort();
  await assert.rejects(pending, { code: 'PREPARATION' });
  release.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(wire.calls.length, 1);
  assert.equal(client.spending().remainingAtomic, '10000');
});

test('an expired quote stops a late mint read from ever reaching the buyer signer', async t => {
  const release = Promise.withResolvers();
  const blockhash = Promise.withResolvers();
  mockRpc(t, async call => {
    if (call.method === 'getAccountInfo') await release.promise;
    if (call.method === 'getLatestBlockhash') blockhash.resolve();
  });
  const wire = sequence(challenge(onlyOffer({ maxTimeoutSeconds: 1 })));
  const sign = t.mock.fn();
  const client = createBriefClient({ ...wire, signer: stubSigner(sign) });
  // The SDK owns the uncancellable read. Let it finish only after the offer expires.
  const timer = setTimeout(release.resolve, 1200);
  try {
    await assert.rejects(client.fetchBrief(), { code: 'PREPARATION' });
    // Keep the SDK's late blockhash read inside this mock and out of subsequent preflight checks.
    await blockhash.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sign.mock.callCount(), 0);
    assert.equal(wire.calls.length, 1);
    assert.equal(client.spending().remainingAtomic, '10000');
  } finally { clearTimeout(timer); release.resolve(); }
});
