import test from 'node:test'
import assert from 'node:assert/strict'
import { genesis, verifyAccounts, tokenProgram, preTrade, host } from '../src/host.mjs'
import { rail } from '../src/policy.mjs'
import { lab, payer, catalog } from './lab.mjs'

const accounts = () => [payer,rail.payTo].map(owner=>({owner:tokenProgram,data:{parsed:{info:{
  mint:rail.asset,owner,state:'initialized',tokenAmount:{decimals:6,amount:'10000'}
}}}}))
test('verify mainnet genesis, both owners, USDC mint, initialized accounts and balance', () => {
  verifyAccounts(genesis,accounts(),payer,'10000')
  assert.throws(()=>verifyAccounts(rail.network.split(':')[1],accounts(),payer,'10000'),/WRONG_CLUSTER/)
  assert.throws(()=>verifyAccounts(genesis,accounts(),payer,'10001'),/INSUFFICIENT/)
})
test('missing recipient or non-token program cannot trigger provisioning', () => {
  for (const invalid of [null,undefined,{owner:'other',data:accounts()[1].data}])
    assert.throws(()=>verifyAccounts(genesis,[accounts()[0],invalid],payer,'10000'),/PAYEE_ATA/)
})
test('owner, mint, frozen or wrong precision block before signing', () => {
  for (const diff of [{owner:payer},{mint:'other'},{state:'frozen'},{tokenAmount:{decimals:9}}]) {
    const a=accounts()
    Object.assign(a[1].data.parsed.info,diff)
    assert.throws(()=>verifyAccounts(genesis,a,payer,'10000'),/PAYEE_ATA/)
  }
})
test('Solana payee comparison is case sensitive',async()=>{
  const {call,track}=lab()
  track.challenge.accepts[0].payTo=rail.payTo.toLowerCase()
  assert.equal((await call()).code,'PAYEE_MISMATCH')
  assert.equal(track.signed,0)
})
test('a free quote always holds, even if the price is under cap', async()=>{
  const card=await host.execute({recipe:'open'},{snapshot:catalog},{horizon:'60'})
  assert.equal(card.preTrade.gate,'HOLD')
  assert.equal(card.preTrade.tradeSubmitted,false)
  assert.equal(card.payment.network,rail.network)
})
test('the first high event truncates an otherwise fresh pre-trade interval', async()=>{
  const d=await lab().call()
  assert.equal(preTrade(d,'179').preTrade.gate,'REVIEW_READY')
  assert.equal(preTrade(d,'180').preTrade.gate,'HOLD')
  assert.equal(preTrade(d,'179').preTrade.tradeSubmitted,false)
})
test('a fresh EVM control report or missing SOL price cannot clear Solana review', async()=>{
  const d=await lab().call()
  assert.equal(preTrade({...d,task:{id:'state'}}).preTrade.gate,'HOLD')
  d.data.coins = d.data.coins.filter(c=>c.symbol!=='sol')
  assert.equal(preTrade(d).preTrade.gate,'HOLD')
})
test('unknown horizon and flagged data fail closed', async()=>{
  for (const value of ['0','3601','12.5']) assert.throws(()=>preTrade({},value))
  const {call,track}=lab()
  track.body.data.flags.push('Review')
  assert.equal(preTrade(await call()).preTrade.gate,'HOLD')
})
