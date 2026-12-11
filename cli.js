import { pathToFileURL } from 'node:url';
import { createLazyKeyPairSignerFromBytes } from '@solana/kit';
import { BRIEF_ACTION, createBriefClient } from './src/index.js';
import { checkedRpcUrl } from './src/payment.js';
import { BiqError, budgetAtomic } from './src/policy.js';

function signerFromEnv(raw) {
  const format = 'Set BIQ_SOLANA_KEYPAIR_JSON to a JSON array of 64 integer bytes (0–255), private half followed by public half.';
  let array;
  try { array = JSON.parse(raw); } catch { throw new BiqError('CONFIG', format); }
  if (!Array.isArray(array) || array.length !== 64 || !array.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
    throw new BiqError('CONFIG', format);
  }
  const bytes = Uint8Array.from(array);
  array.fill(0);
  // Kit gets the address from the public half. Even its key-pair self-check waits for the guarded sign call.
  try { return createLazyKeyPairSignerFromBytes(bytes); }
  catch { throw new BiqError('CONFIG', 'Solana Kit could not load this 64-byte keypair. Verify its format locally.'); }
  finally { bytes.fill(0); }
}

export async function runCli(args, env) {
  const [command] = args;
  if (args.length !== 1 || !['demo', 'quote', 'brief'].includes(command)) {
    throw new BiqError('CONFIG', 'Usage: node cli.js demo | quote | brief');
  }
  if (command === 'demo') return (await import('./src/demo.js')).offlineDemo();
  if (command === 'quote') return createBriefClient().quote();
  const budgetUsdc = env.BIQ_BUDGET_USDC;
  budgetAtomic(budgetUsdc);
  const rpcUrl = checkedRpcUrl(env.BIQ_SOLANA_RPC_URL);
  const signer = signerFromEnv(env.BIQ_SOLANA_KEYPAIR_JSON);
  const { actionRunner } = await import('./src/host.js');
  return actionRunner({ signer, rpcUrl, budgetUsdc })(BRIEF_ACTION);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runCli(process.argv.slice(2), process.env);
    console.log(JSON.stringify(result, null, 2));
    if (result.status === 'error') process.exitCode = 1;
    else if (process.argv[2] === 'brief' && result.payment?.settlement !== 'reported_settled') process.exitCode = 3;
  } catch (error) {
    const safe = error instanceof BiqError ? error.toJSON() : { code: 'CLI_ERROR', message: 'The command failed before a usable result was available.' };
    console.error(JSON.stringify(safe));
    process.exitCode = safe.code === 'CONFIG' ? 2 : 1;
  }
}
