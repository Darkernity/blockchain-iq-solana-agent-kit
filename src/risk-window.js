import { z } from 'zod';

const figure = z.number().finite().nullable();
const coin = z.object({
  symbol: z.string().min(1), price: figure, change24h: figure, change7d: figure,
  change30d: figure, marketCapRank: figure,
});
const event = z.object({
  date: z.string().date(), time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable(),
  title: z.string().min(1), importance: z.number().int().min(1).max(3),
});
export const briefSchema = z.object({
  source: z.string().optional(), disclaimer: z.string().optional(),
  data: z.object({
    asOf: z.string().datetime({ offset: true }).nullish(), coins: z.array(coin),
    events: z.array(event), flags: z.array(z.string()).optional(),
  }),
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const fields = ['price', 'change24h', 'change7d', 'change30d', 'marketCapRank'];
const symbols = ['BTC', 'ETH', 'SOL', 'XRP'];
const eastern = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'longOffset' });
const iso = ms => new Date(ms).toISOString();
const byText = (a, b) => a < b ? -1 : Number(a > b);

function offsetAt(time) {
  const zone = eastern.formatToParts(time).find(part => part.type === 'timeZoneName').value;
  const [hours, minutes, seconds = 0] = zone.slice(4).split(':').map(Number);
  return (zone[3] === '-' ? -1 : 1) * (hours * 3600 + minutes * 60 + seconds) * 1000;
}

function easternInstants(wallTime) {
  const offsets = new Set([offsetAt(wallTime - DAY), offsetAt(wallTime + DAY)]);
  return [...offsets].filter(offset => offsetAt(wallTime - offset) === offset).map(offset => wallTime - offset);
}

function schedule(events) {
  const unique = new Map();
  for (const { importance, date, time, title } of events) {
    if (importance !== 3) continue;
    const instants = time === null ? [] : easternInstants(Date.parse(date + 'T' + time + ':00Z'));
    let item;
    if (instants.length === 1) {
      item = { title, start: instants[0], at: iso(instants[0]) };
    } else {
      // Unknown times and DST gaps/folds stay on the seller's Eastern calendar day.
      const day = Date.parse(date + 'T00:00:00Z');
      item = { title, start: easternInstants(day)[0], end: easternInstants(day + DAY)[0], at: date };
    }
    unique.set(JSON.stringify([title.trim().toLowerCase(), item.at]), item);
  }
  return [...unique.values()].sort((a, b) => a.start - b.start || byText(a.title, b.title));
}

function topMovers(rows, field) {
  return rows.filter(row => row[field] !== null)
    .map(row => ({ symbol: row.symbol, changePct: row[field] }))
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct) || byText(a.symbol, b.symbol)).slice(0, 2);
}

// Only publish a current review list. Historical divergences remain in the digest.
function trendReview(bySymbol, divergences, expired) {
  const missingComparisons = symbols.filter(symbol => {
    const row = bySymbol.get(symbol);
    return !row || row.change24h === null || row.change30d === null;
  });
  const targets = expired ? [] : divergences.map(row => row.symbol);
  let decision = 'no_opposing_trends';
  if (expired) decision = 'snapshot_expired';
  else if (targets.length) decision = 'review_opposing_trends';
  else if (missingComparisons.length) decision = 'check_coverage';
  return { decision, symbols: targets, missingComparisons };
}

/** Input has passed briefSchema. Both clocks are epoch milliseconds owned by the session. */
export function riskWindow(brief, fetchedAt, asOf) {
  const data = brief.data;
  const source = Date.parse(data.asOf);
  const useSource = Number.isFinite(source) && source <= fetchedAt;
  const snapshot = useSource ? source : fetchedAt;
  const events = schedule(data.events);
  const cutoffEvent = events.find(e => !e.end && e.start > snapshot && e.start <= snapshot + HOUR);
  const cutoff = cutoffEvent?.start ?? snapshot + HOUR;
  const bySymbol = new Map();
  for (const row of data.coins) {
    const symbol = row.symbol.trim().toUpperCase();
    if (symbols.includes(symbol) && !bySymbol.has(symbol)) bySymbol.set(symbol, { ...row, symbol });
  }
  const rows = [...bySymbol.values()];
  const divergences = rows.filter(row => row.change24h !== null && row.change30d !== null &&
      Math.sign(row.change24h) * Math.sign(row.change30d) < 0)
    .map(({ symbol, change24h, change30d }) => ({ symbol, change24h, change30d }))
    .sort((a, b) => Math.abs(b.change24h - b.change30d) - Math.abs(a.change24h - a.change30d) || byText(a.symbol, b.symbol));
  const missingFigures = rows.map(row => ({ symbol: row.symbol, fields: fields.filter(field => row[field] === null) }))
    .filter(row => row.fields.length);
  return {
    asOf: iso(asOf),
    source: brief.source ?? null, sourceAsOf: data.asOf ?? null, fetchedAt: iso(fetchedAt),
    ageBasis: useSource ? 'sourceAsOf' : 'fetchedAt',
    refresh: { decision: asOf < cutoff ? 'reuse' : 'refresh_due', at: iso(cutoff),
      reason: cutoffEvent ? 'high_importance_event' : 'one_hour_age', event: cutoffEvent?.title ?? null },
    review: trendReview(bySymbol, divergences, asOf >= cutoff),
    movers: { '24h': topMovers(rows, 'change24h'), '7d': topMovers(rows, 'change7d') },
    divergences, missingFigures, missingSymbols: symbols.filter(symbol => !rows.some(row => row.symbol === symbol)),
    next48h: events.filter(e => (e.end === undefined ? e.start >= asOf : e.end > asOf) && e.start <= asOf + 2 * DAY)
      .map(e => e.end === undefined ? { title: e.title, at: e.at } : { title: e.title, easternDate: e.at, time: null }),
    flags: [...new Set(data.flags ?? [])], disclaimer: brief.disclaimer ?? null,
  };
}
