# Blockchain IQ Risk Window for Solana Agent Kit

**Which moves deserve review, and when does the evidence expire?** One Blockchain IQ brief costs up to **0.01 USDC on Solana mainnet**. Two Agent Kit actions let you buy it once and ask follow-ups for free. Only `BIQ_MARKET_BRIEF` can spend.

## Try it offline · Node.js 22.12.0+ and npm

```sh
npm ci --ignore-scripts --no-audit && npm run demo
```

| October 10, 2026 · UTC | What the agent decides |
| --- | --- |
| 07:15:24 | `review_opposing_trends` for BTC, up 0.21% over 24h and down 8.7% over 30d. ETH, SOL and XRP lack comparable data. |
| 08:10:24 | `snapshot_expired`. The one-hour limit arrives before PPI at 12:30. With a zero budget the agent returns `review_budget_at_catalog_price`. |

The demo runs both actions with one fixture read and **0.00 USDC spent**. The optional `bigint` pure JS fallback warning is expected.

## Check a live offer · no signer

```sh
npm run quote && npm run preflight
```

At 0.01 USDC expect `unsigned_quote` with `"amount": "10000"`, then `unsigned_preflight` with `"status": "ready"`. Stop on any error. [Check the seller](#check-the-seller-before-paying) for recovery steps.

**[Make one paid call](#make-one-paid-call)** with `npm run brief` and a dedicated funded signer only after reviewing the quote and preflight. The [December 11, 2026 receipt](https://explorer.solana.com/tx/57U5t3dZcVzN7ZA9Bnai6HwS34iT5P7aZprD8TU6re1GeFXAVEuAoU2zXHbUvB3Q96Q4yytDGZtjoMcXnF6kWryN) records a 0.01 USDC purchase. It predates preflight and the review list. This revision has no new paid run. Preflight tests use simulated RPC replies.

## Check the seller before paying

`npm run preflight` calls `createBriefClient().preflight()` before you load a signer. It derives the seller’s USDC associated token account (ATA) from the selected recipient, SPL Token program and mint, then reads it with [getAccountInfo](https://solana.com/docs/rpc/http/getaccountinfo) at `confirmed` commitment. The account must belong to the SPL Token program. Its [token data](https://docs.rs/spl-token-interface/latest/src/spl_token_interface/state.rs.html) must show the pinned mint, the seller as owner and an initialized, unfrozen account.

Both unsigned commands fetch a fresh offer and honor `BIQ_BUDGET_USDC` (default `0.01`). The quote stops at HTTP 402. Preflight and the paid command use Solana’s public mainnet RPC by default. Set `BIQ_SOLANA_RPC_URL` in your environment to use a trusted HTTPS provider instead. A custom RPC must first report the mainnet genesis hash. Preflight never signs, reserves funds, creates an account or sends a paid GET.

| Status | What to do |
| --- | --- |
| `ready` | The destination matched at the time of the read. Review the quoted `amountAtomic` before deciding whether to pay. |
| `destination_missing` | The RPC returned an explicit null account. Stop and check with the seller, even if the offer requests ATA creation. |
| `destination_mismatch` | Stop. Check `reason` for a program owner, executable flag, mint, token owner, account state or [native SOL flag](https://solana.com/docs/tokens/basics/create-token-account) mismatch. |
| `rpc_unavailable` | Stop and read `reason` and the CLI’s `nextStep`. Wait on `rate_limited`. Correct the RPC URL on `wrong_network`. For transport, timeout, HTTP, RPC or malformed replies, check the provider before rerunning preflight. |

Only `ready` exits 0. Other statuses and rejected quotes exit 1. Configuration errors exit 2. **Do not proceed on failure or an unknown result.** The check is independent. `brief` obtains a fresh offer and does not run or enforce preflight. The account can change between calls, and `ready` does not guarantee settlement.

<details>
<summary>Example with the captured 402 and a mock RPC reporting a missing account</summary>

```json
{
  "mode": "unsigned_preflight",
  "network": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  "mint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "payTo": "HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu",
  "amountAtomic": "10000",
  "destinationAta": "125cp4PdbGujPCwuvHE8FQPfgnvgZAjmYhnZWS8YWvZd",
  "status": "destination_missing",
  "nextStep": "Stop. Confirm the missing USDC account with the seller."
}
```

</details>

## Make one paid call

Use a dedicated Solana **mainnet** signer with at least **0.01 USDC in its associated token account** for the mint below. At the [catalog](https://www.blockchainiq.co/api/x402/v1) price, 0.01 USDC is 10,000 atomic units. The CLI caps each purchase and the entire default session at that amount.

In a private Bash terminal with tracing off, use the following block once. At the hidden prompt, paste your dedicated signer’s Solana CLI-format keypair as **one JSON array of exactly 64 decimal integers in 0–255**. The first 32 bytes are the Ed25519 private seed and the last 32 bytes are its matching public key. This command accepts an environment value only. File paths, base58 strings and 32-byte seeds produce configuration errors. The subshell scopes the variable to this invocation.

```bash
(
  set +x
  IFS= read -r -s -p 'Dedicated Solana keypair JSON: ' BIQ_SOLANA_KEYPAIR_JSON </dev/tty || exit 2
  printf '\n'
  [[ -n "$BIQ_SOLANA_KEYPAIR_JSON" ]] || exit 2
  export BIQ_SOLANA_KEYPAIR_JSON
  npm run brief
)
```

The CLI invokes `BIQ_MARKET_BRIEF` through the installed host’s `executeAction`. Read the original JSON at `brief`, the analysis at `digest`, and the facilitator-reported Solana transaction at **`payment.receipt.transaction`** when `payment.settlement` is `reported_settled`. That transaction ID can be checked independently. **Do not retry an uncertain outcome.** Check the original wallet’s USDC history first. A new CLI process starts a new budget.

**SOL and rent.** The captured offer names a separate facilitator fee payer. Under those terms the facilitator pays the transaction fee in SOL. A buyer with a funded USDC ATA ordinarily needs no SOL for this call. Provisioning or funding the buyer’s account separately can require SOL for fees and the rent deposit. The captured offer did not request destination ATA creation. If the seller ATA is missing, that transfer can fail. When an offer explicitly requests ATA creation, the pinned SDK can add an idempotent destination-account instruction funded by the facilitator. The package never creates or funds the buyer’s account. [Solana token account costs](https://solana.com/docs/tokens/basics/create-token-account)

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

Use `digest.review` to decide which comparisons are current. A fresh brief with opposite 24h and 30d signs returns `review_opposing_trends` and every matching symbol. The list starts with the widest gap between the two moves. `missingComparisons` identifies missing assets or missing values for either period. If no opposition is visible, the result is `check_coverage` until all four symbols are comparable, then `no_opposing_trends`. At expiry the review list clears, while `digest.divergences` keeps the evidence for inspection. The free action’s `nextAction` separately accounts for budget and any unresolved payment. It never triggers a purchase.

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

The suite has **91 tests**. [Preflight tests](test/preflight.test.js) cover matching, missing and mismatched destinations, failed or malformed RPC replies and rejected offers. They assert zero signer calls, zero paid requests and an unchanged budget.

Where the Node test runner reports only file totals, run `node --experimental-test-isolation=none --test test/*.test.js` on Node 22.24.0 for individual results.

The tests exercise the installed Solana Agent Kit registration and action executor. Mock RPC and inert signer bytes let the suite decode the **real SDK-built transaction** and inspect the mint, sender and recipient ATAs, amount, decimals and fee-payer slot. Other tests cover the paid HTTP request count, lost replies, receipt damage, quote expiry, budget races, CLI input and event cutoffs. The offline demo’s brief comes from the seller’s example inside the captured 402. The fixture contains no settlement receipt. [Captured 402](fixtures/brief-402.json)

The scanner checks filenames, JSON keypair arrays, key-shaped assignments and base58 tokens that decode to exactly 64 bytes. It exempts the exact public Explorer receipt link above. Any other public transaction signature can also have that encoding and merits manual review. Ordinary 32-byte public addresses are allowed. Findings report paths and reasons only.

| Observation | Meaning and action |
| --- | --- |
| `EBADENGINE` during installation | Run `node -v`. The locked `commander` package needs Node 22.12.0 or newer. After switching versions, rerun `npm ci --ignore-scripts --no-audit`. |
| `CONFIG`, CLI exit 2 | Check the keypair format, decimal budget or HTTPS RPC URL. The CLI prints a diagnostic without the supplied value. |
| Unsigned `TRANSPORT`, `NO_QUOTE` or `INVALID_CHALLENGE` | Check HTTPS access to www.blockchainiq.co and that the response includes HTTP 402 and a readable PAYMENT-REQUIRED header. Rerun only the unsigned check. |
| `PRICE_CAP`, `BUDGET` or `PAYMENT_TERMS` | Compare the unsigned quote with the catalog and check `BIQ_BUDGET_USDC`. A higher total budget cannot override the per-call cap or recipient. |
| `PREPARATION` or `RPC_NETWORK` | No paid GET was sent. Check both halves of the keypair and RPC availability. The default is Solana’s public mainnet RPC. A host can supply a trusted HTTPS `rpcUrl`, or the CLI can use `BIQ_SOLANA_RPC_URL`. Custom RPCs must report the mainnet genesis hash before signing. |
| Signed `HTTP_ERROR`, `TRANSPORT`, `PAYMENT_REJECTED` or `BRIEF_BODY`, CLI exit 1 | Inspect the returned payment fields and the original wallet’s USDC transfer history. An HTTP error can follow settlement. Starting another CLI run would create another purchase opportunity. |
| Data printed and CLI exit 3 | The server delivered JSON without a usable success receipt, or delivered it unsigned. Keep the data. Check the original transfer before seeking a receipt or funding another call. |
| `bigint: Failed to load bindings, pure JS will be used` | A Solana Agent Kit dependency selected its JavaScript implementation under `--ignore-scripts`. The installed host and demo work with that implementation. |

The lockfile pins `solana-agent-kit@2.0.10` as a direct dependency with its AI SDK 4 and Zod 3 stack. Its distributed `dist/index.d.ts` defines `Plugin`, `Action`, `.use(plugin)` and `executeAction(action, agent, input)`. The client imports `@x402/svm/exact/client` from `@x402/svm@2.34.0` and uses its Solana Kit transaction-signer contract. `@solana/kit@8.6.0` exports the lazy 64-byte keypair signer used by the CLI. SDK packages retain their own licenses. The captured publisher example carries its source, terms and disclaimer. This integration’s original code uses the MIT license. [License](LICENSE)
