import { PublicKey } from '@solana/web3.js';
import { SolanaAgentKit, executeAction } from 'solana-agent-kit';
import { createBlockchainIqPlugin } from './index.js';
import { MINT, RPC_URL } from './policy.js';

// The CLI delegates all payment signing to the injected Kit partial signer.
// The Agent Kit host needs a BaseWallet interface but receives no spending capability.
export function actionRunner(options = {}) {
  const disabled = async () => { throw new Error('The agent host has no wallet signing or sending capability.'); };
  const hostWallet = {
    publicKey: new PublicKey(options.signer?.address ?? MINT),
    signTransaction: disabled, signAllTransactions: disabled, signAndSendTransaction: disabled, signMessage: disabled,
  };
  const agent = new SolanaAgentKit(hostWallet, options.rpcUrl ?? RPC_URL, { signOnly: true });
  agent.use(createBlockchainIqPlugin(options));
  return name => {
    const action = agent.actions.find(candidate => candidate.name === name);
    return executeAction(action, agent, {});
  };
}
