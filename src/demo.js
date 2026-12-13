import { readFile } from 'node:fs/promises';
import { actionRunner } from './host.js';
import { BRIEF_ACTION, WINDOW_ACTION } from './index.js';

export async function offlineDemo() {
  const capture = JSON.parse(await readFile(new URL('../fixtures/brief-402.json', import.meta.url), 'utf8'));
  const example = capture.extensions.bazaar.info.output.example;
  let now = Date.parse(example.data.asOf);
  let fixtureReads = 0;
  const run = actionRunner({
    now: () => now,
    // Feed the public example into a host that cannot authorize any purchase.
    budgetUsdc: '0',
    request: async () => { fixtureReads++; return Response.json(example); },
  });
  const first = await run(BRIEF_ACTION);
  if (first.status !== 'success' || !first.digest) throw new Error('Fixture brief action failed.');
  now += 5 * 60_000;
  const reuse = await run(WINDOW_ACTION);
  now = Date.parse(first.digest.refresh.at);
  const due = await run(WINDOW_ACTION);
  return {
    mode: 'offline_fixture', source: 'Example from Blockchain IQ’s unsigned brief 402, captured 2026-12-11',
    sourceAsOf: example.data.asOf, actualSpendUsdc: '0.00', fixtureReads,
    review: reuse.digest.review, cutoffReason: reuse.digest.refresh.reason,
    movers24h: first.digest.movers['24h'], opposingTrends: first.digest.divergences,
    nextHighImportanceEvent: first.digest.next48h[0] ?? null,
    decisions: [reuse, due].map(({ digest, nextAction, spend }) => ({
      at: digest.asOf, decision: digest.refresh.decision, reviewDecision: digest.review.decision,
      nextAction, remainingAtomic: spend.remainingAtomic, newAuthorizationAtomic: spend.newAuthorizationAtomic,
    })),
  };
}
