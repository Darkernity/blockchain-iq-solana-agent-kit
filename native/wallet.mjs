import { base58 } from '@scure/base'
import { createKeyPairSignerFromBytes } from '@solana/kit'
import { PublicKey } from '@solana/web3.js'
import { x402Client } from '@x402/core/client'
import { x402HTTPClient } from '@x402/core/http'
import { ExactSvmScheme } from '@x402/svm/exact/client'
import { rail, check, Stop } from '../src/policy.mjs'
import { sdkWallet } from '../src/protocol.mjs'
import { tokenProgram, verifyAccounts } from '../src/host.mjs'
import { rpc, rpcUrl } from './rpc.mjs'

export { rpcUrl }
const associatedTokenProgram = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export function ata(owner) {
  return PublicKey.findProgramAddressSync([new PublicKey(owner).toBuffer(), new PublicKey(tokenProgram).toBuffer(),
    new PublicKey(rail.asset).toBuffer()], associatedTokenProgram)[0].toBase58()
}

export async function wallet(term) {
  const secret = process.env.SOLANA_PRIVATE_KEY
  check(typeof secret === 'string' && /^[1-9A-HJ-NP-Za-km-z]{87,88}$/.test(secret), 'SOLANA_PRIVATE_KEY_REQUIRED')
  let signer
  try {
    const bytes = base58.decode(secret)
    try { signer = await createKeyPairSignerFromBytes(bytes) } finally { bytes.fill(0) }
    check(new PublicKey(term.extra.feePayer).toBase58() !== signer.address, 'SELF_FEE_PAYER')
  } catch { throw new Stop('INVALID_SIGNER_OR_FEE_PAYER') }
  try {
    const hash = await rpc('getGenesisHash')
    const accounts = await rpc('getMultipleAccounts', [
      [ata(signer.address), ata(rail.payTo)], { encoding: 'jsonParsed', commitment: 'confirmed' }
    ])
    verifyAccounts(hash, accounts?.value, signer.address, term.amount)
  } catch (err) {
    if (err instanceof Stop) throw err
    throw new Stop('RPC_UNAVAILABLE')
  }
  const client = new x402Client().register(rail.network, new ExactSvmScheme(signer, {rpcUrl}))
  return sdkWallet(new x402HTTPClient(client), signer.address)
}
