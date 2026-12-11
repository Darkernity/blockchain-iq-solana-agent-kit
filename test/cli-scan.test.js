import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { getBase58Decoder } from '@solana/kit';
import { runCli } from '../cli.js';
import { contentFinding } from '../scripts/scan-secrets.js';
import { MINT, PAY_TO } from '../src/policy.js';

test('paid CLI configuration errors precede network access and never echo the input', async () => {
  const bad = 'unusable-value-for-cli-test';
  for (const env of [{}, { BIQ_SOLANA_KEYPAIR_JSON: bad }, { BIQ_SOLANA_KEYPAIR_JSON: '[]' },
    { BIQ_SOLANA_KEYPAIR_JSON: JSON.stringify(Array(64).fill(256)) }, { BIQ_BUDGET_USDC: '1e-2' },
    { BIQ_BUDGET_USDC: '0.0000001' }, { BIQ_SOLANA_RPC_URL: 'http://example.invalid/' }]) {
    await assert.rejects(runCli(['brief'], env), e => e.code === 'CONFIG' && !e.message.includes(bad));
  }
  const path = fileURLToPath(new URL('../cli.js', import.meta.url));
  const failed = spawnSync(process.execPath, [path, 'brief'], { env: { BIQ_SOLANA_KEYPAIR_JSON: bad }, encoding: 'utf8' });
  assert.equal(failed.status, 2);
  assert.equal(failed.stdout, '');
  assert.match(failed.stderr, /64 integer bytes/);
  assert.ok(!failed.stderr.includes(bad));
  await assert.rejects(runCli(['brief', '--url=ignored'], {}), { code: 'CONFIG' });
});

test('the offline CLI uses the captured example through real actions with no environment or live fetch', async t => {
  const external = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected network'); });
  const forbidden = new Proxy({}, { get: () => { throw Error('Unexpected environment read'); } });
  const out = await runCli(['demo'], forbidden);
  assert.equal(out.mode, 'offline_fixture');
  assert.deepEqual([out.fixtureReads, out.actualSpendUsdc, external.mock.callCount()], [1, '0.00', 0]);
  assert.deepEqual(out.decisions.map(row => [row.decision, row.newAuthorizationAtomic]), [['reuse', '0'], ['refresh_due', '0']]);
  assert.deepEqual(out.opposingTrends, [{ symbol: 'BTC', change24h: 0.21, change30d: -8.7 }]);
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
