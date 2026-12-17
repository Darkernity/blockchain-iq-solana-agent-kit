**Tested baseline [5001c6374c7831098c9bf5369db1f4180546cc64](https://github.com/Darkernity/blockchain-iq-solana-agent-kit/tree/5001c6374c7831098c9bf5369db1f4180546cc64) · Checks 16 Dec 2026 (UTC) · Node v22.24.0 / npm 10.9.9**

# Solana Agent Kit · Release checks

Core checks ran on isolated Linux copies of this revision with empty HOME, temporary storage and npm cache, without wallet variables. The second runtime was Node v20.19.2 / npm 9.2.0.

On 16 Dec 2026, setup and the unsigned probe also ran directly on Linux with Node v22.24.0. Setup logs, probe output and Chromium screenshots are archived outside this repository.

| Check | Result | Evidence and scope |
|---|---|---|
| Anonymous public baseline | passed | Earlier 15 Dec UTC record, 51 files, Node 24.22.1, through the unsigned probe and setup |
| Public clone of this revision | not recorded in-tree | This table records checks run before publication. A clone of the published tree cannot be recorded inside the exact tree it verifies, so no result is claimed here |
| Historical transaction | passed | [15 Dec paid brief](settled-payment.json) · Solana · HTTP 200 · SETTLED · 10000 atomic. Local receipt checks only |
| New payment on this revision | unverified | No new payment or signature. Historical replay only |
| Frozen payment files | passed | Zero-byte Git diff for existing CLI, source, native, review, manifests and locks |
| Locked setup | passed | `npm run setup` exited 0 after installing 286 packages. [Agent Kit](../native/check.mjs) registered and ran the action and derived the ATA locally without a signer or RPC. The bigint module used its JavaScript fallback. |
| Live unsigned probe | passed | 16 Dec 2026 14:30:06.175 UTC · `MATCHED_402` · `brief` · quoted 10000 atomic · `spentAtomic=0` |
| Offline root install and [tests](../test/run.mjs) | passed | 116 passed on Node v24.22.1 in the final rerun (earlier 115 on each of Node 22 and 20), 110 baseline cases retained, zero failures or skips |
| [Routing](../test/accuracy.mjs) | passed | 38/38 development tasks. Separate 27/30 historical holdout was not rerun |
| [Pattern scan](../test/scan.mjs) | passed | 54 files, 0 findings |
| [README offline steps](../README.md#replay-offline) | passed | 22 core commands on Node 22, including 3 expected exit-1 checks. Empty HOME lookup returned NO_RECEIPT |
| [Review interval](../test/inspect.test.mjs) | passed | Original HOLD, simulated 119 s REVIEW_READY and 120 s HOLD, no trade |
| [Page interactions](../test/desk.test.mjs) | passed | DOM harness, 10 quotes and caps. Historical HOLD separate from simulated horizons |
| Chromium layout | passed | The 1280 × 900 desktop and 390 × 844 mobile screenshots of [the desk](../desk.html) were visually checked. No visible overflow or overlap. |
| Browser keyboard, console and network activity | passed | Headless Chrome 159, 33/33 checks across 1280×900 and 390×844: real clicks, Tab and arrow keys, exact one-atomic budgets, zero console errors, page errors or external requests |
| Native Windows and independent reader trial | unverified | Neither tested |

Reproduce the offline checks from [the repository root](../README.md#evidence-and-scope). The [archive](../inspect.mjs) and [local desk](../desk.html) require no setup.

## Published revision verification · 18 Dec 2026

Anonymous public copy of `83a9a4a1324ae51b696002f8f6fd1596e3664dbb` on isolated Linux (Node v22.14.0): locked setup exit 0, unsigned probe `MATCHED_402` (`brief`, 10000 atomic, `spentAtomic=0`), core tests 116/116, accuracy 38/38, pattern scan 0 findings.

A new real paid call on this revision settled on Solana: [21DWtij8…5EDbosTJ](paid-2026-12-18.json) · HTTP 200 · SETTLED · 10000 atomic USDC. Independently read back on chain: slot 482688256, err null, payer USDC -10000 atomic, quoted payee +10000. The 15 Dec archive above is unchanged; its replay stays historical.
