import assert from 'node:assert/strict';
import test from 'node:test';
import { riskWindow } from '../src/risk-window.js';
import { example } from './fixture.js';

const snapshot = Date.parse(example.data.asOf);
function digest(patch, fetchedAt = snapshot, asOf = fetchedAt) {
  return riskWindow({ ...example, data: { ...example.data, ...patch } }, fetchedAt, asOf);
}

test('absolute movers, opposing trends and missing figures preserve zero, null, ties and distinct assets', () => {
  const coin = example.data.coins[0];
  const coins = [
    { ...coin, symbol: 'sol', change24h: -5, change7d: 0, change30d: 5 },
    { ...coin, symbol: 'btc', change24h: 5, change7d: null, change30d: 1 },
    { ...coin, symbol: 'SOL', change24h: 99 },
    { ...coin, symbol: 'eth', change24h: null, change7d: -3, change30d: null },
  ];
  const out = digest({ coins });
  assert.deepEqual(out.movers, {
    '24h': [{ symbol: 'BTC', changePct: 5 }, { symbol: 'SOL', changePct: -5 }],
    '7d': [{ symbol: 'ETH', changePct: -3 }, { symbol: 'SOL', changePct: 0 }],
  });
  assert.deepEqual(out.divergences, [{ symbol: 'SOL', change24h: -5, change30d: 5 }]);
  assert.deepEqual(out.missingSymbols, ['XRP']);
  assert.deepEqual(out.missingFigures, [{ symbol: 'BTC', fields: ['change7d'] }, { symbol: 'ETH', fields: ['change24h', 'change30d'] }]);
});

test('the first timed importance-3 event shortens the hour and becomes due at its Eastern instant', () => {
  const asOf = '2026-12-11T12:00:00Z';
  const start = Date.parse(asOf);
  const scheduled = { date: '2026-12-11', time: '07:30', title: 'Fixture release', importance: 3 };
  const patch = { asOf, events: [scheduled, scheduled, { ...scheduled, time: '07:10', importance: 2 }] };
  const before = digest(patch, start, start + 30 * 60_000 - 1);
  const at = digest(patch, start, start + 30 * 60_000);
  assert.deepEqual(before.refresh, { decision: 'reuse', at: '2026-12-11T12:30:00.000Z', reason: 'high_importance_event', event: scheduled.title });
  assert.equal(at.refresh.decision, 'refresh_due');
  assert.deepEqual(at.next48h, [{ title: scheduled.title, at: at.refresh.at }]);
  assert.deepEqual(digest(patch, start, start + 30 * 60_000 + 1).next48h, []);
});

test('DST gaps, folds and unspecified times remain Eastern dates without invented refresh instants', () => {
  for (const [date, time, midnight] of [
    ['2026-03-08', '02:30', '2026-03-09T04:00:00Z'],
    ['2026-11-01', '01:30', '2026-11-02T05:00:00Z'],
    ['2026-07-23', null, '2026-07-24T04:00:00Z'],
  ]) {
    const end = Date.parse(midnight);
    const patch = { asOf: new Date(end - 600_000).toISOString(), events: [{ date, time, title: 'Fixture release', importance: 3 }] };
    const before = digest(patch, end - 60_000, end - 1);
    assert.deepEqual(before.next48h, [{ title: 'Fixture release', easternDate: date, time: null }]);
    assert.equal(before.refresh.reason, 'one_hour_age');
    assert.deepEqual(digest(patch, end - 60_000, end).next48h, []);
  }
});

test('old upstream data is already due on arrival, while missing or future source time uses retrieval time', () => {
  const fetched = snapshot + 3_600_000;
  assert.equal(digest({}, fetched).refresh.decision, 'refresh_due');
  for (const asOf of [null, new Date(fetched + 1).toISOString()]) {
    const out = digest({ asOf, events: [] }, fetched);
    assert.equal(out.sourceAsOf, asOf);
    assert.equal(out.ageBasis, 'fetchedAt');
    assert.equal(Date.parse(out.refresh.at), fetched + 3_600_000);
  }
});

test('review includes all opposing symbols and identifies gaps in either horizon', () => {
  const row = example.data.coins[0];
  const out = digest({ coins: [
    { ...row, symbol: 'SOL', change24h: -3, change30d: 1 },
    { ...row, symbol: 'XRP', change24h: null },
    { ...row, symbol: 'ETH', change30d: null },
    { ...row, symbol: 'BTC', change24h: 3, change30d: -1 },
  ] });
  assert.deepEqual(out.review, {
    decision: 'review_opposing_trends', symbols: ['BTC', 'SOL'], missingComparisons: ['ETH', 'XRP'],
  });
});

test('a missing comparison prevents an all-clear even when the observed move is zero', () => {
  const row = { ...example.data.coins[0], change24h: 0 };
  const coins = ['BTC', 'ETH', 'SOL', 'XRP'].map(symbol => ({ ...row, symbol }));
  assert.deepEqual(digest({ coins }).review, { decision: 'no_opposing_trends', symbols: [], missingComparisons: [] });
  coins[2].change30d = null;
  assert.deepEqual(digest({ coins }).review, { decision: 'check_coverage', symbols: [], missingComparisons: ['SOL'] });
  assert.equal(digest({ coins: [] }).review.decision, 'check_coverage');
});

test('at the event cutoff, retire the review list and retain its historical evidence', () => {
  const events = [{ date: '2026-10-10', time: '03:30', title: 'Early release', importance: 3 }];
  const at = Date.parse('2026-10-10T07:30:00Z');
  const before = digest({ events }, snapshot, at - 1);
  assert.deepEqual(before.review.symbols, ['BTC']);
  const due = digest({ events }, snapshot, at);
  assert.equal(due.refresh.reason, 'high_importance_event');
  assert.equal(due.review.decision, 'snapshot_expired');
  assert.deepEqual(due.review.symbols, []);
  assert.deepEqual(due.divergences, before.divergences);
});
