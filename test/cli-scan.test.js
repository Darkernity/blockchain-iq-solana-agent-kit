import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { getBase58Decoder } from '@solana/kit';
import { runCli } from '../cli.js';
import { contentFinding } from '../scripts/scan-secrets.js';
import { BRIEF_URL, MINT, PAY_TO } from '../src/policy.js';
import { challenge, mockRpc } from './fixture.js';

// Regular files also capture CLI diagnostics where child-process pipes are restricted.
function cliProcess(command, env) {
  const path = fileURLToPath(new URL('../cli.js', import.meta.url));
  const dir = mkdtempSync('.biq-cli-');
  const output = [join(dir, 'stdout'), join(dir, 'stderr')];
  const files = output.map(name => openSync(name, 'w'));
  try {
    const child = spawnSync(process.execPath, [path, command], { env, stdio: ['ignore', ...files] });
    assert.ifError(child.error);
    const [stdout, stderr] = output.map(name => readFileSync(name, 'utf8'));
    return { status: child.status, stdout, stderr };
  } finally {
    files.forEach(fd => closeSync(fd));
    rmSync(dir, { recursive: true });
  }
}

test('paid CLI configuration errors precede network access and never echo the input', async () => {
  const bad = 'unusable-value-for-cli-test';
  for (const env of [{}, { BIQ_SOLANA_KEYPAIR_JSON: bad }, { BIQ_SOLANA_KEYPAIR_JSON: '[]' },
    { BIQ_SOLANA_KEYPAIR_JSON: JSON.stringify(Array(64).fill(256)) }, { BIQ_BUDGET_USDC: '1e-2' },
    { BIQ_BUDGET_USDC: '0.0000001' }, { BIQ_SOLANA_RPC_URL: 'http://example.invalid/' }]) {
    await assert.rejects(runCli(['brief'], env), e => e.code === 'CONFIG' && !e.message.includes(bad));
  }
  const failed = cliProcess('brief', { BIQ_SOLANA_KEYPAIR_JSON: bad });
  assert.equal(failed.status, 2);
  assert.equal(failed.stdout, '');
  assert.match(failed.stderr, /64 integer bytes/);
  assert.ok(!failed.stderr.includes(bad));
  await assert.rejects(runCli(['brief', '--url=ignored'], {}), { code: 'CONFIG' });
});

function mockUnsignedGet(t) {
  return t.mock.method(https, 'get', (url, options, callback) => {
    assert.equal(url, BRIEF_URL);
    assert.equal(new Headers(options.headers).has('payment-signature'), false);
    const response = Readable.from([]);
    response.statusCode = 402;
    response.headers = Object.fromEntries(challenge().headers);
    queueMicrotask(() => callback(response));
    return new EventEmitter();
  });
}

test('quote CLI applies the same decimal budget as preflight and only contacts BIQ', async t => {
  const get = mockUnsignedGet(t);
  const methods = mockRpc(t);
  const limited = new Proxy({ BIQ_BUDGET_USDC: '0.009999' }, { get(env, key) {
    assert.equal(key, 'BIQ_BUDGET_USDC');
    return env[key];
  } });
  await assert.rejects(runCli(['quote'], limited), { code: 'BUDGET' });
  const allowed = await runCli(['quote'], { BIQ_BUDGET_USDC: '0.01' });
  assert.equal(allowed.amount, '10000');
  assert.equal(allowed.mode, 'unsigned_quote');
  await assert.rejects(runCli(['quote'], { BIQ_BUDGET_USDC: '0.01usd' }), { code: 'CONFIG' });
  assert.equal(get.mock.callCount(), 2);
  assert.deepEqual(methods, []);
});

test('preflight CLI never reads a keypair or sends a paid GET', async t => {
  const env = new Proxy({}, { get(_, key) {
    assert.ok(['BIQ_BUDGET_USDC', 'BIQ_SOLANA_RPC_URL'].includes(key));
  } });
  const methods = mockRpc(t);
  const get = mockUnsignedGet(t);
  const result = await runCli(['preflight'], env);
  assert.equal(result.status, 'destination_missing');
  assert.match(result.nextStep, /^Stop.*seller/);
  await assert.rejects(runCli(['preflight'], { BIQ_BUDGET_USDC: '0' }), { code: 'BUDGET' });
  assert.equal(get.mock.callCount(), 2);
  assert.deepEqual(methods, ['getAccountInfo']);
});

test('preflight CLI explains a rate limit without exposing provider messages or URL parameters', async t => {
  const get = mockUnsignedGet(t);
  const rpc = t.mock.method(globalThis, 'fetch', async () => new Response('internal error details', { status: 429 }));
  const result = await runCli(['preflight'], { BIQ_SOLANA_RPC_URL: 'https://example.invalid/?param=private-query' });
  assert.equal(result.status, 'rpc_unavailable');
  assert.equal(result.reason, 'rate_limited');
  assert.match(result.nextStep, /^Stop.*rate limit.*npm run preflight/);
  assert.doesNotMatch(JSON.stringify(result), /private-query|internal error details/);
  assert.deepEqual([get.mock.callCount(), rpc.mock.callCount()], [1, 1]);
});

test('preflight CLI rejects RPC configuration errors without printing the supplied URL', () => {
  const bad = 'http://example.invalid/private-query';
  const failed = cliProcess('preflight', { BIQ_SOLANA_RPC_URL: bad });
  assert.equal(failed.status, 2);
  assert.equal(failed.stdout, '');
  assert.match(failed.stderr, /HTTPS URL/);
  assert.ok(!failed.stderr.includes(bad));
});

test('the offline CLI uses the captured example through real actions with no environment or live fetch', async t => {
  const external = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected network'); });
  const forbidden = new Proxy({}, { get: () => { throw Error('Unexpected environment read'); } });
  const out = await runCli(['demo'], forbidden);
  assert.equal(out.mode, 'offline_fixture');
  assert.deepEqual([out.fixtureReads, out.actualSpendUsdc, external.mock.callCount()], [1, '0.00', 0]);
  assert.deepEqual(out.decisions.map(row => [row.decision, row.newAuthorizationAtomic]), [['reuse', '0'], ['refresh_due', '0']]);
  assert.deepEqual(out.opposingTrends, [{ symbol: 'BTC', change24h: 0.21, change30d: -8.7 }]);
  assert.equal(out.decisions[0].nextAction, 'reuse_snapshot');
  assert.equal(out.decisions[1].nextAction, 'review_budget_at_catalog_price');
  assert.equal(out.decisions[1].remainingAtomic, '0');
  assert.equal(out.decisions[1].at, '2026-10-10T08:10:24.000Z');
  assert.equal(out.cutoffReason, 'one_hour_age');
  assert.ok(out.decisions[1].at < out.nextHighImportanceEvent.at);
  assert.deepEqual(out.review, { decision: 'review_opposing_trends', symbols: ['BTC'], missingComparisons: ['ETH', 'SOL', 'XRP'] });
  assert.equal(out.decisions[1].reviewDecision, 'snapshot_expired');
});

test('the scanner flags 64-byte base58 and JSON forms while accepting public addresses and npm integrity', () => {
  const marker = new Uint8Array(64).fill(123);
  const token = getBase58Decoder().decode(marker);
  assert.match(contentFinding(token, 'sample.txt'), /base58/);
  assert.match(contentFinding('[' + [...marker].join(',\n') + ']', 'sample.js'), /JSON keypair/);
  assert.equal(contentFinding(MINT + ' ' + PAY_TO, 'sample.txt'), null);
  assert.match(contentFinding('secretKey = "' + PAY_TO + '"', 'sample.txt'), /assigned secret/);
  const integrity = JSON.stringify({ integrity: 'sha512-' + Buffer.from(marker).toString('base64') });
  assert.equal(contentFinding(integrity, 'package-lock.json'), null);
  assert.match(contentFinding(integrity + '\n' + token, 'package-lock.json'), /base58/);
});
