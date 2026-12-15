import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dispatch, rightCallPlugin } from './plugin.mjs'
import { ata } from './wallet.mjs'
import { rail } from '../src/policy.mjs'

const snapshot = JSON.parse(readFileSync(new URL('../evidence/catalog.json', import.meta.url)))
const card = await dispatch({recipe:'open'}, {snapshot}, '90')
assert.equal(card.action, 'BIQ_PRE_TRADE')
assert.equal(card.preTrade.gate, 'HOLD')
assert.equal(card.selected.atomic, '10000')
const publicAction = rightCallPlugin({snapshot}).actions[0]
assert.equal((await publicAction.handler(null, {recipe:'events'})).selected.id, 'calendar')
assert.equal(publicAction.schema.safeParse({recipe:'open',pay:true}).success,false)
assert.notEqual(ata(rail.payTo), rail.payTo)
console.log('Agent Kit registered and ran the action. ATA derived locally. No signer or RPC used.')
