# Blockchain IQ Risk Window for Solana Agent Kit

**Buy one market brief for up to 0.01 USDC. Ask follow-up questions for free.** The brief action gets Blockchain IQ’s prices, moves, events and flags. The risk-window action shows the largest moves, which ones run against the 30-day trend, and the next high-importance event. It tells the agent when another brief is worth considering and whether the session can afford it. Only the brief action can spend.

Run the demo from a clean checkout with **Node.js 22 or newer**.

```sh
npm ci --ignore-scripts --no-audit
npm run demo
```

The offline demo runs both registered actions in Solana Agent Kit. Blockchain IQ’s public example shows BTC up 0.21% over 24 hours and down 8.7% over 30 days. Watch the two follow-ups change from `reuse` to `refresh_due`. The output stays at **one fixture read and 0.00 USDC spent**. All example times are historical. For a live price check, run `npm run quote`. It stops at the unsigned 402.

## Make one paid call

Use a dedicated Solana **mainnet** signer with at least **0.01 USDC in its associated token account** for the mint below. The live brief quote checked on December 11, 2026 was 10,000 atomic units. The CLI caps each purchase and the entire default session at that amount. [Blockchain IQ catalog](https://www.blockchainiq.co/api/x402/v1)

In Bash, use the following block once. At the hidden prompt, paste your dedicated signer’s Solana CLI-format keypair as **one JSON array of exactly 64 decimal integers in 0–255**. The first 32 bytes are the Ed25519 private seed and the last 32 bytes are its matching public key. This command accepts an environment value only. File paths, base58 strings and 32-byte seeds produce configuration errors. The subshell scopes the variable to this invocation.

```bash
(
  IFS= read -r -s -p 'Dedicated Solana keypair JSON: ' BIQ_SOLANA_KEYPAIR_JSON
  printf '\n'
  export BIQ_SOLANA_KEYPAIR_JSON
  npm run brief
)
```

The CLI invokes `BIQ_MARKET_BRIEF` through the installed host’s `executeAction`. Read the original JSON at `brief`, the analysis at `digest`, and the facilitator-reported Solana transaction at **`payment.receipt.transaction`** when `payment.settlement` is `reported_settled`. That transaction ID can be checked independently. **Verified live on December 11, 2026.** This package settled one 0.01 USDC brief on Solana mainnet, 10,000 atomic units to the pinned recipient, with the facilitator paying the SOL fee and the buyer spending no SOL. [Solana Explorer receipt](https://explorer.solana.com/tx/57U5t3dZcVzN7ZA9Bnai6HwS34iT5P7aZprD8TU6re1GeFXAVEuAoU2zXHbUvB3Q96Q4yytDGZtjoMcXnF6kWryN)

**SOL and rent.** The captured offer names a separate facilitator fee payer. Under those terms the facilitator pays the transaction fee in SOL. A buyer with a funded USDC associated token account (ATA) ordinarily needs no SOL for this call. Provisioning or funding the buyer’s account separately can require SOL for fees and the rent deposit. The captured offer did not request destination ATA creation. If the seller ATA is missing, that transfer can fail. When an offer explicitly requests ATA creation, the pinned SDK can add an idempotent destination-account instruction funded by the facilitator. The package never creates or funds the buyer’s account. [Solana token account costs](https://solana.com/docs/tokens/basics/create-token-account)

## Use the plugin in an agent

Supply an existing Solana Agent Kit host and an `@solana/kit` partial transaction signer. The host owns the budget. Both actions accept strictly `{}`. Tool input cannot change the route, signer, chain, price cap or recipient.

```js
import { executeAction } from 'solana-agent-kit';
import { BRIEF_ACTION, WINDOW_ACTION, createBlockchainIqPlugin } from './src/index.js';

export function registerResearchActions(agent, signer) {
  agent.use(createBlockchainIqPlugin({ signer, budgetUsdc: '0.01' }));
  const run = name => executeAction(agent.actions.find(a => a.name === name), agent, {});
  return {
    marketBrief: () => run(BRIEF_ACTION),
    riskWindow: () => run(WINDOW_ACTION),
  };
}
```

| Action | First use | Later use |
| --- | --- | --- |
| `BIQ_MARKET_BRIEF` | Gets one brief. A guarded 402 can trigger one authorization. | An explicit invocation requests a fresh brief within the remaining budget. |
| `BIQ_RISK_WINDOW` | Reports an empty snapshot and the available budget. | Recomputes the digest locally, even when the snapshot is stale or the budget is exhausted. |

A timed importance-3 event after the source snapshot can shorten the one-hour reuse window. The exact cutoff is already due. BIQ event clocks use America/New_York. A missing clock, daylight-saving gap or repeated wall time retains the Eastern date without assigning a precise instant. An unavailable or future source time falls back to retrieval time. The digest identifies the age basis, missing symbols and null figures. A measured zero participates in ranking. [Risk-window calculation](src/risk-window.js)

Use one plugin instance per agent. Its snapshot, budget and reconciliation state live in memory. A new CLI process starts a new session. `BIQ_BUDGET_USDC` can lower the CLI’s default total budget. A host can also increase the total for multiple deliberate calls, while the per-brief cap stays fixed at 0.01 USDC. Budgets use decimal strings with up to six fractional digits.

## Payment contract

| Pinned field | Value |
| --- | --- |
| Method and resource | `GET https://www.blockchainiq.co/api/x402/v1/brief` |
| Protocol and scheme | x402 v2, `exact` |
| Network | `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` |
| USDC mint | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` |
| Recipient | `HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu` |

1. An unsigned GET obtains `PAYMENT-REQUIRED`. The client validates the exact resource, selects a matching offer, checks whole positive atomic units against cap and remaining budget, and requires a separate fee payer. It accepts a 1–300 second quote timeout. It rejects split recipients, seller-supplied blockhashes and unsupported extras.
2. The client reserves the amount before the signer runs. It registers only the mainnet scheme with `x402Client` and exposes only partial transaction signing to `ExactSvmScheme`. The SDK uses a recent blockhash and builds a v0 SPL `TransferChecked`. The 30-second client deadline and the quote deadline bound dispatch. A late signer result cannot submit. The Solana blockhash governs on-chain validity.
3. One native HTTPS GET carries `PAYMENT-SIGNATURE` to the pinned resource. Both GETs stop on redirects. A second 402, dropped connection or HTTP error ends the attempt. Before dispatch, a failure releases the reservation. After dispatch, the amount stays charged to the local budget even when settlement is uncertain.
4. A missing, malformed, unsuccessful or mismatched `PAYMENT-RESPONSE` preserves a delivered brief with a warning. A signed request with an uncertain outcome blocks a new purchase in that session. Valid JSON that has changed shape stays in `brief` with a warning and leaves the last usable risk snapshot intact. Error responses carry the available payment metadata. [Payment implementation](src/payment.js)

## Verification and troubleshooting

```sh
npm test
npm run scan:secrets
```

The tests exercise the installed Solana Agent Kit registration and action executor. Mock RPC and inert signer bytes let the suite decode the **real SDK-built transaction** and inspect the mint, sender and recipient ATAs, amount, decimals and fee-payer slot. Other tests cover the paid HTTP request count, lost replies, receipt damage, quote expiry, budget races, CLI input and event cutoffs. The offline demo’s brief comes from the seller’s example inside the captured 402. The fixture contains no settlement receipt. [Captured 402](fixtures/brief-402.json)

The scanner checks filenames, JSON keypair arrays, key-shaped assignments and base58 tokens that decode to exactly 64 bytes. The one verified public Explorer receipt link above is exempted exactly; any other public transaction signature can also have that encoding and merits manual review. Ordinary 32-byte public addresses are allowed. Findings report paths and reasons only.

| Observation | Meaning and action |
| --- | --- |
| `CONFIG`, CLI exit 2 | Check the keypair format, decimal budget or HTTPS RPC URL. The CLI prints a diagnostic without the supplied value. |
| `PRICE_CAP`, `BUDGET` or `PAYMENT_TERMS` | Compare the unsigned quote with the catalog. A higher total budget cannot override the per-call cap or recipient. |
| `PREPARATION` or `RPC_NETWORK` | No paid GET was sent. Check both halves of the keypair and RPC availability. The default is Solana’s public mainnet RPC. A host can supply a trusted HTTPS `rpcUrl`, or the CLI can use `BIQ_SOLANA_RPC_URL`. Custom RPCs must report the mainnet genesis hash before signing. |
| Signed `HTTP_ERROR`, `TRANSPORT`, `PAYMENT_REJECTED` or `BRIEF_BODY`, CLI exit 1 | Inspect the returned payment fields and the original wallet’s USDC transfer history. An HTTP error can follow settlement. Starting another CLI run would create another purchase opportunity. |
| Data printed and CLI exit 3 | The server delivered JSON without a usable success receipt, or delivered it unsigned. Keep the data. Check the original transfer before seeking a receipt or funding another call. |
| `bigint: Failed to load bindings, pure JS will be used` | A Solana Agent Kit dependency selected its JavaScript implementation under `--ignore-scripts`. The installed host and demo work with that implementation. |

The lockfile pins `solana-agent-kit@2.0.10` as a direct dependency with its AI SDK 4 and Zod 3 stack. Its distributed `dist/index.d.ts` defines `Plugin`, `Action`, `.use(plugin)` and `executeAction(action, agent, input)`. The client imports `@x402/svm/exact/client` from `@x402/svm@2.34.0` and uses its Solana Kit transaction-signer contract. `@solana/kit@8.6.0` exports the lazy 64-byte keypair signer used by the CLI. SDK packages retain their own licenses. The captured publisher example carries its source, terms and disclaimer. This integration’s original code uses the MIT license. [License](LICENSE)
