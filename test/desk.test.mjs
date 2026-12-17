import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { quote } from '../src/recipes.mjs'
import { rail } from '../src/policy.mjs'
import { txID } from '../src/protocol.mjs'
import { catalog } from './lab.mjs'

test('captured input digest, summary and simulation labels match the stored evidence', () => {
  const proof = JSON.parse(readFileSync('demo-live-output.json'))
  assert.equal(createHash('sha256').update(readFileSync('evidence/catalog.json')).digest('hex'),proof.catalogSHA256)
  assert.equal(proof.executableQuote,false)
  assert.equal(proof.spentAtomic,'0')
  const demo = JSON.parse(readFileSync('evidence/walkthrough.json'))
  assert.equal(demo.freeSample.card.data.transactions.value,744590)
  assert.equal(demo.simulationOnly.before.receipt.status,'SIMULATION_ONLY')
  assert.equal(demo.simulationOnly.atCutoff.status,'EXPIRED')
  assert.deepEqual(demo.quote, proof)
})
function desk() {
  const html = readFileSync('desk.html', 'utf8')
  const element = () => ({
    children: [], append(x) { this.children.push(x) }, replaceChildren() { this.children = [] },
    setAttribute(k, v) { this[k] = v }
  })
  const nodes = Object.fromEntries([...html.split('<script>')[0].matchAll(/\sid="([^"]+)"/g)].map(([, id]) => [id, element()]))
  const document = { getElementById: id => nodes[id] ?? null, createElement: element }
  const src = html.match(/<script>([\s\S]+)<\/script>/)[1]
  const ctx = { document }
  runInNewContext(src, ctx, { timeout: 1000 })
  const cards = JSON.parse(JSON.stringify(runInNewContext('cards', ctx)))
  const select = id => nodes.tasks.children[cards.findIndex(c => c.task.id === id)].onclick()
  const visible = id => assert.deepEqual(['history', 'quotes', 'simulation'].filter(k => !nodes[k].hidden), [id])
  return { nodes, cards, select, visible }
}

test('offline comparison controls match live policy, enforce ceilings and expire in a DOM harness', () => {
  const { nodes, cards, visible } = desk()
  visible('history')
  assert.equal(nodes.tasks.children.length, 10)
  assert.equal(new Set(cards.map(c => c.task.id)).size, 10)
  nodes.showQuotes.onclick()
  visible('quotes')
  assert.equal(nodes.correction.textContent, '')
  assert.equal(nodes.openLab.hidden, false)
  nodes.openLab.onclick()
  visible('simulation')
  assert.equal(nodes.cmd.textContent, '')
  assert.doesNotMatch(nodes.outcome.textContent, /EXPIRED/)
  nodes.clock.onclick()
  assert.match(nodes.outcome.textContent, /EXPIRED/)
  nodes.back.onclick()
  visible('quotes')
  assert.equal(nodes.outcome.textContent, '')
  nodes.openLab.onclick()
  assert.doesNotMatch(nodes.outcome.textContent, /EXPIRED/)
  nodes.back.onclick()
  for (const [i, button] of nodes.tasks.children.entries()) {
    button.onclick()
    const { task, selected } = cards[i]
    const expected = quote(catalog, { recipe: task.id, coin: task.coin, chain: task.chain })
    assert.deepEqual(selected, expected.selected)
    const ttl = nodes.kind.textContent.match(/Data valid up to (\d+)([mhd])$/)
    assert.ok(ttl, task.id)
    assert.equal(Number(ttl[1]) * ({ m:60, h:3600, d:86400 })[ttl[2]], expected.dataTtlSeconds)
    assert.equal(nodes.skip.children.length, expected.declined.length)
    assert.equal(button['aria-pressed'], 'true')
    assert.equal(nodes.price.textContent, selected.usdc + ' USDC')
    assert.match(nodes.budget.textContent, /WITHIN CAP/)
    assert.match(nodes.cmd.textContent, new RegExp('--capture --recipe ' + task.id))
    assert.doesNotMatch(nodes.cmd.textContent, /--pay/)
    assert.equal(nodes.outcome.textContent, '')
    if (selected.atomic !== '0') {
      nodes.less.onclick()
      assert.equal(nodes.exact.value, String(BigInt(selected.atomic) - 1n))
      assert.match(nodes.budget.textContent, /OVER_CAP/)
      nodes.limit.value = '0'
      nodes.limit.oninput()
      assert.match(nodes.budget.textContent, /REFUSE/)
      assert.equal(nodes.openLab.hidden, true)
      nodes.exact.value = '50000'
      nodes.exact.oninput()
      assert.equal(nodes.exact.value, expected.capAtomic)
    } else {
      assert.equal(nodes.limit.disabled, true)
      assert.equal(nodes.exact.value, '0')
    }
  }
})

test('task switches preserve a lower cap and remove the previous clock, decision and exercise', () => {
  const { nodes, select, visible } = desk()
  nodes.showQuotes.onclick()
  nodes.openLab.onclick()
  nodes.clock.onclick()
  nodes.showQuotes.onclick()
  select('sample')
  visible('quotes')
  assert.equal(nodes.labTime.textContent, '')
  assert.equal(nodes.openLab.hidden, true)
  assert.equal(nodes.outcome.textContent, '')
  select('events')
  nodes.exact.value = '30000'
  nodes.exact.oninput()
  assert.match(nodes.budget.textContent, /WITHIN CAP/)
  select('window')
  assert.match(nodes.budget.textContent, /REFUSE · OVER_CAP/)
  assert.match(nodes.cmd.textContent, /--cap 30000$/)
  select('open')
  assert.equal(nodes.exact.value, '10000')
  nodes.limit.value = '0'
  nodes.limit.oninput()
  assert.match(nodes.budget.textContent, /REFUSE/)
  nodes.openLab.onclick()
  visible('quotes')
  assert.equal(nodes.outcome.textContent, '')
  nodes.showPaid.onclick()
  visible('history')
  assert.equal(nodes.cmd.textContent, '')
  assert.ok(nodes.correction.textContent)
})

test('range and exact cap both step by one atomic and keep exact budgets', () => {
  const html = readFileSync('desk.html', 'utf8')
  for (const id of ['limit', 'exact'])
    assert.match(html, new RegExp('<input id="' + id + '"[^>]* step="1"(?:>| )'), id)
  const { nodes, select } = desk()
  nodes.showQuotes.onclick()
  const check = n => {
    assert.equal(nodes.limit.value, n)
    assert.equal(nodes.exact.value, n)
    assert.equal(nodes.budget.textContent, 'REFUSE · OVER_CAP / ' + n)
    assert.match(nodes.cmd.textContent, new RegExp(' --cap ' + n + '$'))
  }
  for (const [task, n] of [['open','9999'], ['controls','19999'], ['events','29999'], ['window','49999']]) {
    select(task)
    nodes.exact.value = n
    nodes.exact.oninput()
    check(n)
  }
  select('events')
  nodes.limit.value = '29999'
  nodes.limit.oninput()
  check('29999')
  select('window')
  check('29999')
  select('open')
  assert.equal(nodes.limit.value, '10000')
  assert.equal(nodes.exact.value, '10000')
  select('events')
  check('29999')
})

test('historical brief is separate from the simulation and needs no remote content', () => {
  const html=readFileSync('desk.html','utf8')
  const file='evidence/settled-payment.json'
  const paid=JSON.parse(readFileSync(file))
  const {transaction, explorer, network, status, spentAtomic}=paid.receipt
  assert.equal(paid.slot,JSON.parse(readFileSync('demo-live-output.json')).slot)
  assert.equal(paid.task.id,'open')
  assert.equal(network,rail.network)
  assert.ok(txID(transaction))
  assert.equal(explorer,rail.explorer+transaction)
  assert.equal(status,'SETTLED')
  assert.equal(spentAtomic,'10000')
  assert.equal(paid.spentAtomic,spentAtomic)
  assert.equal(paid.status,'REVIEW')
  assert.equal(paid.asOf.slice(0,10),'2026-12-15')
  assert.deepEqual(paid.data.coins.map(c=>c.symbol),['btc','eth','sol','xrp'])
  for (const key of ['change24h','change7d','change30d']) {
    assert.deepEqual(paid.data.breadth[key],{observed:4,up:0,down:4})
    assert.ok(paid.data.coins.every(c=>c[key]<0))
  }
  assert.match(html, /id="history"[\s\S]*HISTORICAL[\s\S]*EXPIRED[\s\S]*<section class="row receipt"/)
  assert.match(html, /id="simulation" hidden[\s\S]*Simulated decision/)
  assert.match(html, /default-src 'none'/)
  assert.ok(!html.includes(transaction))
  const strip=html.match(/<section class="row receipt"[\s\S]*?<\/section>/)[0]
  const label='TX '+transaction.slice(0,10)+'…'+transaction.slice(-8)
  assert.ok(strip.includes('Paid brief · '+rail.name))
  assert.match(strip,/SETTLED.*10000 atomic USDC.*2026-12-15/)
  assert.ok(strip.includes('href="'+file+'"') && strip.includes(label))
  assert.ok(readFileSync('README.md','utf8').includes('['+label+']('+file+')'))
  assert.doesNotMatch(html,/(?:src|href)="https?:|\bfetch\(|XMLHttpRequest|WebSocket/)
})

import { archive, simulate } from '../inspect.mjs'

test('historical HOLD is isolated from each simulated interval in the browser script', () => {
  const { nodes: n, visible } = desk()
  const saved = archive(Date.parse('2026-12-16T00:00:00Z'))
  assert.ok(n.correction.textContent.includes(saved.remainingSeconds + ' s'))
  assert.ok(n.correction.textContent.includes(saved.preTrade.gate))
  n.tryLab.onclick()
  visible('simulation')
  assert.equal(n.correction.textContent, '')
  for (const [id, horizon, elapsed] of [['case0','119',0], ['case1','120',0],
    ['case2','60',59999], ['case3','60',60000], ['clock','60',120000]]) {
    n[id].onclick()
    const row = simulate(horizon, elapsed)
    assert.ok(n.outcome.textContent.includes(row.status + ' · ' + row.preTrade.gate))
    assert.match(n.outcome.textContent, /tradeSubmitted=false/)
  }
  n.showPaid.onclick()
  visible('history')
  assert.equal(n.outcome.textContent, '')
})
