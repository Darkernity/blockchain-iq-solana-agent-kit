import { check, units, rail } from './policy.mjs'
import { normalize } from './recipes.mjs'
import { run } from './run.mjs'

export const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
export const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export function verifyAccounts(hash, accounts, payer, amount) {
  check(hash === genesis, 'WRONG_CLUSTER')
  for (const [i, owner] of [payer, rail.payTo].entries()) {
    const account = accounts?.[i]
    const info = account?.data?.parsed?.info
    check(account && account.owner === tokenProgram && info?.owner === owner && info?.mint === rail.asset &&
      info?.state === 'initialized' && info?.tokenAmount?.decimals === 6, i ? 'UNVERIFIED_PAYEE_ATA' : 'UNVERIFIED_PAYER_ATA')
    if (!i) check(units(info.tokenAmount.amount) >= units(amount), 'INSUFFICIENT_USDC')
  }
}

// This gate concerns evidence for a proposed review interval, never permission to submit a swap.
export function preTrade(card, horizon = '120') {
  check(/^[1-9]\d{0,3}$/.test(horizon) && Number(horizon) <= 3600, 'BAD_HORIZON')
  const seconds = Number(horizon)
  const minEnd = Date.parse(card.checkedAt) + seconds * 1000
  let gate = 'HOLD', reason = 'No current market evidence. A quote alone cannot clear a check.'
  if (['controls','state','research','sample','sellers','library'].includes(card.task?.id)) {
    reason = 'Context only. This resource does not verify a Solana trade.'
  } else if (card.task?.id === 'pulse' && card.task.chain !== 'sol') {
    reason = 'The observations refer to a different chain.'
  } else if (card.usable && card.status === 'REVIEW') {
    reason = 'Inspect flags or event uncertainty before proceeding.'
  } else if (card.status === 'READY' && card.usable) {
    if (!(Date.parse(card.expiresAt) > minEnd)) reason = 'The evidence expires within the proposed interval.'
    else if (card.task.id === 'open' && !card.data.coins.some(c => c.symbol?.toLowerCase() === 'sol' && Number.isFinite(c.price))) {
      reason = 'Missing SOL quote.'
    } else {
      gate = 'REVIEW_READY'
      reason = 'Evidence covers the interval. Verify venue, mint and simulation separately.'
    }
  }
  return { ...card, preTrade: { gate, horizonSeconds: seconds, reason, tradeSubmitted: false } }
}

export const host = {
  slot: 'Solana Agent Kit',
  async execute(opts, deps, flags) {
    preTrade({}, flags.horizon)
    normalize(opts)
    if (flags.native) {
      const { dispatch } = await import('../native/plugin.mjs')
      return dispatch(opts, deps, flags.horizon)
    }
    return preTrade(await run(opts, deps), flags.horizon)
  }
}
