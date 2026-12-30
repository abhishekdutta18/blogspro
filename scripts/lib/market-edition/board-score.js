/**
 * The analyst board's votes for the 08:00 brief, scored from the data by fixed rules. A model asked for a "conviction
 * out of 5" gives a different answer each time it is asked; these change only when a signal crosses its threshold.
 * The model still writes each analyst's reasons (view-board.js). Each signal is -1, 0 or +1, or left out when its data
 * is missing.
 */
const MIN_SIGNALS = 3;
/** -1 at or below `low`, +1 at or above `high`, 0 between them; NaN for a missing value, which drops the signal. */
const between = (value, low, high) => (!Number.isFinite(value) ? NaN : value <= low ? -1 : value >= high ? 1 : 0);
const inverse = (value, low, high) => 0 - between(value, low, high);
/** Where the last price sits in the session range, 0 to 1, or NaN without a range. */
const rangePlace = (q) => (q?.dayHigh > q?.dayLow && q.dayLow > 0 ? (q.price - q.dayLow) / (q.dayHigh - q.dayLow) : NaN);

const RULES = Object.freeze({
  momentum: [
    ['Nifty against its 50-day average (1% either side is neutral)', (d) => between(d.nifty?.trend && (d.nifty.price / d.nifty.trend.average50 - 1) * 100, -1, 1)],
    ['Nifty against its 200-day average (1% either side is neutral)', (d) => between(d.nifty?.trend && (d.nifty.price / d.nifty.trend.average200 - 1) * 100, -1, 1)],
    ['Nifty over one month (2% either way)', (d) => between(d.nifty?.trend?.month, -2, 2)],
    ['advances per decline (below 0.67, above 1.5)', (d) => between(d.breadth?.declines > 0 ? d.breadth.advances / d.breadth.declines : NaN, 0.67, 1.5)],
    ['last price within the session range (lowest or highest quarter)', (d) => between(rangePlace(d.nifty), 0.25, 0.75)],
  ],
  risk: [
    ['India VIX (above 18 is a warning, below 13 is calm)', (d) => inverse(d.indiaVix?.price, 13, 18)],
    ['FII share of index futures held long (below 30%, above 60%)', (d) => between(d.fii && (d.fii.long / (d.fii.long + d.fii.short)) * 100, 30, 60)],
    ['VIX against its 3-month version (above it is stress, 15% below is calm)', (d) => inverse(d.vix3m && d.vix?.price / d.vix3m.price, 0.85, 1)],
    ['a central bank or US data release within two days', (d) => (d.eventSoon === undefined ? NaN : d.eventSoon ? -1 : 0)],
  ],
  macro: [
    ['FII cash buying or selling (₹1,000 crore either way)', (d) => between(d.cash?.fii, -1000, 1000)],
    ['Brent over one month (5% either way, a fall helps India)', (d) => inverse(d.brent?.trend?.month, -5, 5)],
    ['India-US 10-year yield gap (below 250 bp, above 350 bp)', (d) => between(d.yieldGapBp, 250, 350)],
    ['USD/INR on the day (0.3% either way, a rise hurts)', (d) => inverse(d.rupee?.changePct, -0.3, 0.3)],
  ],
});

const stanceFor = (ratio) => (ratio <= -0.6 ? 'bearish' : ratio <= -0.2 ? 'cautious' : ratio < 0.2 ? 'neutral' : ratio < 0.6 ? 'constructive' : 'bullish');

/** `{ stance, conviction, signals: [{ label, score }] }` for one persona, or null with too few signals. */
export function scorePersona(id, data) {
  const signals = (RULES[id] || []).map(([label, rule]) => ({ label, raw: rule(data) }))
    .filter(({ raw }) => Number.isFinite(raw)).map(({ label, raw }) => ({ label, score: raw }));
  if (signals.length < MIN_SIGNALS) return null;
  const ratio = signals.reduce((sum, s) => sum + s.score, 0) / signals.length;
  // A direction is as strong as its signals agree. Neutral is firm when every signal is quiet, weaker when they cancel out.
  const strength = ratio > -0.2 && ratio < 0.2 ? 1 - Math.abs(ratio) - signals.filter((s) => s.score !== 0).length / signals.length / 2 : Math.abs(ratio);
  return { stance: stanceFor(ratio), conviction: Math.min(5, Math.max(1, Math.round(strength * 5))), signals };
}

/** What the rules read, from the edition's data. A missing input is undefined and drops its signal. */
export function boardData({ markets, internals, cash, events, now }) {
  const quotes = new Map(markets.flatMap((g) => g.quotes).filter((q) => q.ok).map((q) => [q.symbol, q]));
  const india10 = quotes.get('IN10Y');
  const us10 = quotes.get('^TNX');
  const soon = now.getTime() + 2 * 86_400_000;
  return {
    nifty: quotes.get('^NSEI'), indiaVix: quotes.get('^INDIAVIX'), vix: quotes.get('^VIX'), vix3m: quotes.get('^VIX3M'),
    brent: quotes.get('BZ=F'), rupee: quotes.get('USDINR=X'), breadth: internals?.breadth, fii: internals?.futures?.FII, cash,
    yieldGapBp: india10 && us10 ? (india10.price - us10.price) * 100 : undefined,
    eventSoon: events.some((e) => ['rbi', 'fomc', 'bls'].includes(e.kind) && e.at > now && e.at.getTime() <= soon),
  };
}

/** Prompt text: the vote and what it rests on. */
export const scoreText = ({ stance, conviction, signals }) => `Your vote is already set by the desk's rules: ${stance}, conviction ${conviction}/5. ` +
  `Signals (+1 helps shares, -1 hurts, 0 neutral): ${signals.map((s) => `${s.label}: ${s.score > 0 ? '+1' : s.score}`).join('; ')}.`;
