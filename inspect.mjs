import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { review } from './review.mjs'
import { preTrade } from './src/host.mjs'
import { catalogUrl, check, rail, units } from './src/policy.mjs'
import { txID } from './src/protocol.mjs'

const read = file => JSON.parse(readFileSync(new URL('./evidence/' + file, import.meta.url)))
const help = `node inspect.mjs [--archive] | --simulate --horizon SECONDS [--elapsed-ms 0..120000]
Historical checks and a fixed simulated release only. No trade, signer or RPC.`

export function archive(now = Date.now()) {
  const card = read('settled-payment.json')
  const { receipt: r, preTrade: saved } = card
  check(card.slot === 'Solana Agent Kit' && card.transport === 'BIQ HTTPS' && card.action === 'BIQ_PRE_TRADE' &&
    card.task.id === 'open' && card.source === catalogUrl + '/brief' && r.source === card.source &&
    r.status === 'SETTLED' && r.http === 200 && txID(r.transaction) && r.explorer === rail.explorer + r.transaction &&
    r.network === rail.network && r.asset === rail.asset && r.payTo === rail.payTo &&
    r.authorizedAtomic === r.spentAtomic && r.spentAtomic === card.spentAtomic &&
    units(card.spentAtomic) > 0n && units(card.spentAtomic) <= 10000n, 'INVALID_ARCHIVE')
  const point = Date.parse(card.checkedAt)
  const observed = review(card, point)
  const gate = preTrade(observed, String(saved.horizonSeconds)).preTrade
  check(observed.usable && now >= point && gate.gate === saved.gate && saved.tradeSubmitted === false, 'INVALID_ARCHIVE')
  return { mode: 'HISTORICAL', action: card.action, payment: r.status, spentAtomic: r.spentAtomic,
    newSpendAtomic: '0', atObservation: observed.status, reuseNow: review(card, now).status,
    checkedAt: card.checkedAt, cutoffExclusive: card.expiresAt,
    remainingSeconds: (Date.parse(card.expiresAt) - point) / 1000,
    flags: observed.data.flags.length,
    untimedHigh: observed.data.events.filter(e => e.importance === 3 && !e.at).length,
    preTrade: gate, currentText: null }
}

export function simulate(horizon, elapsedMs = 0) {
  const { before } = read('walkthrough.json').simulationOnly
  check(before.receipt.status === 'SIMULATION_ONLY' && !before.receipt.transaction &&
    before.task.id === 'open' && before.expiresAt === before.data.nextHigh.at, 'INVALID_FIXTURE')
  const start = Date.parse(before.checkedAt)
  const cutoff = Date.parse(before.expiresAt)
  check(Number.isSafeInteger(elapsedMs) && elapsedMs >= 0 && start + elapsedMs <= cutoff, 'BAD_ELAPSED')
  const checked = review(before, start + elapsedMs)
  // Recompute for this horizon even if the fixture originally used a different one.
  const { preTrade: gate } = preTrade(checked, horizon)
  return { mode: 'SIMULATED', status: checked.status, elapsedMs,
    remainingSeconds: (cutoff - start - elapsedMs) / 1000, cutoffExclusive: before.expiresAt,
    preTrade: gate, newSpendAtomic: '0' }
}

export function parse(args) {
  const { values: v, tokens } = parseArgs({ args, tokens: true, options: {
    archive: { type: 'boolean' }, simulate: { type: 'boolean' }, help: { type: 'boolean' },
    horizon: { type: 'string' }, 'elapsed-ms': { type: 'string' }
  } })
  check(tokens.length === Object.keys(v).length &&
    [v.help, v.simulate, v.archive].filter(Boolean).length <= 1, 'INVALID_ARGUMENTS')
  if (v.simulate) {
    check(/^[1-9]\d{0,3}$/.test(v.horizon) && +v.horizon <= 3600 &&
      /^(0|[1-9]\d{0,5})$/.test(v['elapsed-ms'] ?? '0') && +(v['elapsed-ms'] ?? 0) <= 120000, 'INVALID_ARGUMENTS')
  } else check(!('horizon' in v || 'elapsed-ms' in v), 'INVALID_ARGUMENTS')
  return v
}

function main() {
  let args
  try { args = parse(process.argv.slice(2)) }
  catch { console.error('INVALID_ARGUMENTS'); process.exitCode = 2; return }
  if (args.help) return console.log(help)
  try {
    const result = args.simulate ? simulate(args.horizon, Number(args['elapsed-ms'] ?? 0)) : archive()
    console.log(JSON.stringify(result, null, 2))
  } catch { console.error('INVALID_EVIDENCE'); process.exitCode = 1 }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
