import assert from 'node:assert/strict';
import test from 'node:test';
import { SolanaAgentKit, createLangchainTools, executeAction } from 'solana-agent-kit';
import { BRIEF_ACTION, WINDOW_ACTION, createBlockchainIqPlugin } from '../src/index.js';
import { RPC_URL } from '../src/policy.js';
import { actionRunner } from '../src/host.js';
import { example, challenge, mockRpc, sequence, settlementHeader, stubSigner } from './fixture.js';

test('the installed host registers both actions, builds tools and rejects model-supplied payment fields', async () => {
  const wire = sequence();
  const plugin = createBlockchainIqPlugin(wire);
  // A wallet test double that fails on access proves registration and a free read need no wallet capability.
  const wallet = new Proxy({}, { get: () => { throw Error('Unexpected host wallet access'); } });
  const host = new SolanaAgentKit(wallet, RPC_URL, {}).use(plugin).use(plugin);
  assert.deepEqual(host.actions.map(a => a.name), [WINDOW_ACTION, BRIEF_ACTION]);
  assert.deepEqual(createLangchainTools(host, host.actions).map(a => a.name), [WINDOW_ACTION, BRIEF_ACTION]);
  const empty = await executeAction(host.actions[0], host, {});
  assert.deepEqual([empty.snapshot, empty.digest, empty.nextAction, empty.spend.newAuthorizationAtomic], ['empty', null, 'request_brief', '0']);
  const bad = { payTo: 'override', budgetUsdc: '10' };
  assert.equal((await executeAction(host.actions[1], host, bad)).code, 'VALIDATION_ERROR');
  assert.equal((await host.actions[1].handler(host, bad)).code, 'INVALID_INPUT');
  const differentHost = new SolanaAgentKit(wallet, RPC_URL, {});
  assert.throws(() => differentHost.use(plugin), { code: 'PLUGIN_OWNER' });
  assert.equal((await host.actions[1].handler(differentHost, {})).code, 'PLUGIN_OWNER');
  assert.equal(wire.calls.length, 0);
});

test('one mocked paid Agent Kit action warms free reads, including the exact budget-exhausted cutoff', async t => {
  mockRpc(t);
  const wire = sequence(challenge(), Response.json(example, { headers: { 'payment-response': settlementHeader() } }));
  let now = Date.parse(example.data.asOf);
  const run = actionRunner({ ...wire, signer: stubSigner(), now: () => now });
  const paid = await run(BRIEF_ACTION);
  assert.equal(paid.status, 'success');
  assert.equal(paid.payment.amountAtomic, '10000');
  assert.deepEqual(paid.brief, example);
  paid.brief.data.coins[0].change24h = 100;
  now += 300_000;
  const warm = await run(WINDOW_ACTION);
  assert.deepEqual(warm.digest.movers['24h'], [{ symbol: 'BTC', changePct: 0.21 }]);
  assert.equal(warm.nextAction, 'reuse_snapshot');
  assert.equal(warm.spend.remainingAtomic, '0');
  now = Date.parse(paid.digest.refresh.at);
  const due = await run(WINDOW_ACTION);
  assert.equal(due.nextAction, 'review_budget_at_catalog_price');
  assert.equal(due.digest.refresh.decision, 'refresh_due');
  now -= 1;
  assert.equal((await run(WINDOW_ACTION)).digest.refresh.decision, 'refresh_due');
  assert.equal(due.spend.newAuthorizationAtomic, '0');
  assert.equal(wire.calls.length, 2);
});

test('a signed error survives the host executor with amount and reconciliation advice', async t => {
  mockRpc(t);
  const wire = sequence(challenge(), new Response(null, { status: 503 }));
  const run = actionRunner({ ...wire, signer: stubSigner() });
  const failed = await run(BRIEF_ACTION);
  assert.deepEqual([failed.status, failed.code, failed.httpStatus, failed.payment.amountAtomic], ['error', 'HTTP_ERROR', 503, '10000']);
  assert.equal((await run(WINDOW_ACTION)).nextAction, 'reconcile_payment');
  assert.equal((await run(BRIEF_ACTION)).code, 'RECONCILE');
  assert.equal(wire.calls.length, 2);
});

test('a changed paid schema retains the original JSON and receipt while preserving the last valid snapshot', async t => {
  mockRpc(t);
  const changed = { source: example.source, data: { newSchema: true } };
  const wire = sequence(Response.json(example), challenge(), Response.json(changed, { headers: { 'payment-response': settlementHeader() } }));
  const run = actionRunner({ ...wire, signer: stubSigner(), now: () => Date.parse(example.data.asOf) });
  const seeded = await run(BRIEF_ACTION);
  assert.equal(seeded.payment, null);
  const delivered = await run(BRIEF_ACTION);
  assert.equal(delivered.digest, null);
  assert.deepEqual(delivered.brief, changed);
  assert.ok(delivered.payment.receipt.transaction);
  assert.match(delivered.warning, /schema/);
  assert.deepEqual((await run(WINDOW_ACTION)).digest, seeded.digest);
});
