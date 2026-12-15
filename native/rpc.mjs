import { check, Stop } from '../src/policy.mjs'
import { json } from '../src/protocol.mjs'
import { postRpc } from '../src/transport.mjs'

export const rpcUrl = 'https://api.mainnet-beta.solana.com'

export async function rpc(method, params = []) {
  const response = await postRpc(rpcUrl, JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }))
  if (response.status < 200 || response.status >= 300) {
    await response.body.cancel().catch(() => {})
    throw new Stop('RPC_UNAVAILABLE')
  }
  const body = await json(response)
  check(body && !body.error && body.id === 1, 'RPC_UNAVAILABLE')
  return body.result
}
