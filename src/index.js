import { z } from 'zod';
import { createBriefClient } from './payment.js';
import { BiqError, BRIEF_CAP } from './policy.js';
import { briefSchema, riskWindow } from './risk-window.js';

export { createBriefClient };
export { BiqError } from './policy.js';
export const BRIEF_ACTION = 'BIQ_MARKET_BRIEF';
export const WINDOW_ACTION = 'BIQ_RISK_WINDOW';
const emptyInput = z.object({}).strict();

/** Each registration owns a snapshot, a signer and one in-memory spending budget. */
export function createBlockchainIqPlugin({ now = Date.now, ...options } = {}) {
  const client = createBriefClient(options);
  let owner;
  let snapshot;
  let lastTime = -Infinity;

  function clock() {
    const ms = now();
    if (typeof ms !== 'number' || !Number.isFinite(new Date(ms).getTime())) {
      throw new BiqError('CLOCK', 'The host clock must return valid epoch milliseconds.');
    }
    lastTime = Math.max(lastTime, ms);
    return lastTime;
  }

  function inspect() {
    const spend = { newAuthorizationAtomic: '0', briefCapAtomic: String(BRIEF_CAP), ...client.spending() };
    const digest = snapshot ? riskWindow(snapshot.brief, snapshot.fetchedAt, clock()) : null;
    let nextAction = 'request_brief';
    if (digest?.refresh.decision === 'reuse') nextAction = 'reuse_snapshot';
    else if (spend.needsReview) nextAction = 'reconcile_payment';
    else if (BigInt(spend.remainingAtomic) < BRIEF_CAP) nextAction = 'review_budget_at_catalog_price';
    return { snapshot: snapshot ? 'available' : 'empty', nextAction, spend, digest };
  }

  async function buy() {
    const started = clock();
    const result = await client.fetchBrief();
    if (!briefSchema.safeParse(result.brief).success) {
      return { ...result, digest: null, warning: 'Unrecognized brief schema. Original JSON retained. The risk window still uses the last valid brief.' };
    }
    let fetchedAt;
    try { fetchedAt = clock(); } catch { fetchedAt = started; }
    snapshot = { brief: structuredClone(result.brief), fetchedAt };
    return { ...result, digest: riskWindow(snapshot.brief, fetchedAt, fetchedAt) };
  }

  function action(name, description, similes, run, examples = []) {
    return {
      name, description, similes, examples, schema: emptyInput,
      async handler(agent, input) {
        if (!owner || owner !== agent) return { status: 'error', code: 'PLUGIN_OWNER', message: 'Register this plugin on this agent first.' };
        if (!emptyInput.safeParse(input).success) return { status: 'error', code: 'INVALID_INPUT', message: 'This action accepts only {}.' };
        try {
          return await run();
        } catch (error) {
          // executeAction's generic catch drops payment evidence. Return public error fields through its normal result path.
          if (error instanceof BiqError) return { status: 'error', ...error.toJSON() };
          throw error;
        }
      },
    };
  }

  return {
    name: 'blockchain-iq-risk-window',
    methods: {},
    initialize(agent) {
      if (owner && owner !== agent) throw new BiqError('PLUGIN_OWNER', 'Create a new plugin instance for each agent.');
      owner = agent;
    },
    actions: [
      action(WINDOW_ACTION, 'Read the saved Blockchain IQ brief for free. Get movers, opposing trends, upcoming high-importance events, freshness and the remaining USDC budget. Call this first. It never purchases a refresh.',
        ['what should I watch', 'is the brief still fresh', 'check the risk window'], inspect, [[{
          input: {}, output: { snapshot: 'empty', nextAction: 'request_brief', digest: null },
          explanation: 'An excerpt from the first read in a new session with the default one-cent budget.',
        }]]),
      action(BRIEF_ACTION, 'Request one fresh Blockchain IQ market brief when the host authorizes a purchase. The price cap is 0.01 Solana USDC. Seeds the free risk window. A failed or uncertain paid attempt requires reconciliation.',
        ['buy one market brief', 'refresh the Blockchain IQ snapshot'], buy, [[{
          input: {}, output: { status: 'error', code: 'SIGNER_REQUIRED', httpStatus: 402 },
          explanation: 'A valid paid offer in a session without a signer stops at the quote. These are the diagnostic fields.',
        }]]),
    ],
  };
}
