import { SolanaAgentKit } from 'solana-agent-kit'
import { PublicKey } from '@solana/web3.js'
import { z } from 'zod'
import { rpcUrl, wallet } from './wallet.mjs'
import { run } from '../src/run.mjs'
import { preTrade } from '../src/host.mjs'
import { check, Stop } from '../src/policy.mjs'

const schema = z.object({ recipe: z.enum(['open','events','window','pulse','controls','state','research','sample','library','sellers']),
  horizon: z.string().optional(), days: z.string().optional(), min: z.string().optional(), coin: z.string().optional(), chain: z.string().optional(),
  seller: z.string().optional() }).strict()

function plugin(checkTrade, inputSchema) {
  return {
    name: 'RightCall',
    methods: { rightCall: checkTrade },
    actions: [{
      name: 'BIQ_PRE_TRADE', description: 'Check evidence for a proposed Solana review interval. Never trade.',
      similes: ['check Solana flags', 'review event timing before a swap'],
      examples: [{input:{recipe:'open'},output:{status:'QUOTE'},explanation:'Review price and data lifetime first.'}],
      schema: inputSchema, handler: async (agent, args) => checkTrade(agent, inputSchema.parse(args))
    }],
    initialize() {}
  }
}

// Use with agent.use(rightCallPlugin()). Tool input cannot opt into payment.
export function rightCallPlugin(deps = {}) {
  return plugin(async (_agent, args) => {
    const {horizon, ...request} = schema.parse(args)
    return preTrade(await run({...request, mode:'quote'}, deps), horizon)
  }, schema)
}

// Standalone contest host. Agent Kit never holds the x402 private key or submits a trade.
export async function dispatch(options, deps, horizon) {
  const refuse = async () => { throw new Stop('TRADE_DISABLED') }
  const observer = { publicKey: PublicKey.default, signMessage: refuse, signTransaction: refuse,
    signAllTransactions: refuse, sendTransaction: refuse, signAndSendTransaction: refuse }
  const action = plugin(async () => preTrade(await run(options, {...deps, wallet}), horizon), z.object({}).strict())
  const agent = new SolanaAgentKit(observer, rpcUrl, {}).use(action)
  const registered = agent.actions.find(item => item.name === 'BIQ_PRE_TRADE')
  check(registered, 'PLUGIN_NOT_REGISTERED')
  return { ...await registered.handler(agent, {}), action: registered.name }
}
