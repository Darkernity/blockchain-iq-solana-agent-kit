import test from 'node:test'
import assert from 'node:assert/strict'
import { archive, simulate, parse } from '../inspect.mjs'

test('a genuine 120 s check still held despite 299.053 s remaining', () => {
  const card = archive(Date.parse('2026-12-16T00:00:00Z'))
  assert.equal(card.mode, 'HISTORICAL')
  assert.equal(card.atObservation, 'REVIEW')
  assert.equal(card.remainingSeconds, 299.053)
  assert.equal(card.flags, 1)
  assert.equal(card.untimedHigh, 1)
  assert.equal(card.preTrade.horizonSeconds, 120)
  assert.equal(card.preTrade.gate, 'HOLD')
  assert.equal(card.preTrade.tradeSubmitted, false)
  assert.equal(card.reuseNow, 'EXPIRED')
  assert.equal(card.currentText, null)
  assert.equal(card.payment, 'SETTLED')
  assert.equal(card.spentAtomic, '10000')
  assert.equal(card.newSpendAtomic, '0')
  assert.throws(() => archive(0))
})

test('simulated horizon is recomputed from the reviewed card, including both strict boundaries', () => {
  for (const [seconds, elapsed, gate] of [['119', 0, 'REVIEW_READY'], ['120', 0, 'HOLD'],
    ['60', 59999, 'REVIEW_READY'], ['60', 60000, 'HOLD'], ['60', 120000, 'HOLD']]) {
    const row = simulate(seconds, elapsed)
    assert.equal(row.mode, 'SIMULATED')
    assert.equal(row.status, elapsed === 120000 ? 'EXPIRED' : 'READY')
    assert.equal(row.preTrade.gate, gate)
    assert.equal(row.preTrade.horizonSeconds, +seconds)
    assert.equal(row.preTrade.tradeSubmitted, false)
    assert.equal(row.newSpendAtomic, '0')
    assert.doesNotMatch(JSON.stringify(row), /SETTLED|transaction|receipt/)
  }
})

test('inspect cannot authorize a purchase, mix clocks or override the paid horizon', () => {
  assert.equal(parse(['--simulate', '--horizon', '119']).horizon, '119')
  for (const args of [['--archive', '--simulate'], ['--archive', '--horizon', '1'], ['--pay'],
    ['--simulate', '--horizon', '3601'], ['--elapsed-ms', '1'], ['--archive', '--archive'],
    ['--simulate', '--horizon', '60', '--elapsed-ms', '120001']]) assert.throws(() => parse(args))
})
