/**
 * Where a market stands beyond today's move, from a year of daily closes: change over a week, a month and the year so
 * far, distance from the 52-week high, and whether it is above its 50- and 200-day averages. Shared by the 08:00
 * morning brief and the homepage (data/markets/trends.json).
 * Not for currencies: Yahoo's FX daily closes are wrong (see home-markets.js, sessionQuote).
 */
import { withLatestClose } from './market-data.js';

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const MAX_BASE_GAP_DAYS = 7; // a base close further than this before its target date is not "a week ago"
const MIN_YEAR_POINTS = 200; // fewer closes cannot give a 200-day average or an honest 52-week high
// No index or fund here moves this much in a day. Yahoo serves some funds with splits half applied: the Topix ETF
// (1306.T) "rose" 948% in a day on 30 Dec 2026.
const MAX_DAILY_MOVE = 0.4;

const pct = (value, base) => (value / base - 1) * 100;
const average = (points) => points.reduce((sum, p) => sum + p.close, 0) / points.length;

function changeSince(points, last, target) {
  const base = points.findLast((p) => p.t <= target);
  return base && target - base.t <= MAX_BASE_GAP_DAYS * DAY_MS ? pct(last.close, base.close) : null;
}

/** The same time one calendar month earlier, or that month's last day when it is shorter (31 Mar -> 28 Feb). */
function monthBefore(ms) {
  const d = new Date(ms);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)).getUTCDate();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes());
}

/**
 * { week, month, ytd, fromHigh (percent), range (0 at the 52-week closing low, 100 at the high), average50, average200, above50, above200, asOf } from daily closes in time order, or null when the
 * series is too short or broken. A figure whose starting close is missing is null.
 */
export function computeTrend(points) {
  if (!Array.isArray(points) || points.length < MIN_YEAR_POINTS) return null;
  if (points.some((p, i) => i > 0 && Math.abs(p.close / points[i - 1].close - 1) > MAX_DAILY_MOVE)) return null;
  const last = points.at(-1);
  const closes = points.map((p) => p.close);
  const [low, high] = [Math.min(...closes), Math.max(...closes)];
  const [average50, average200] = [50, 200].map((days) => average(points.slice(-days)));
  const yearStart = Date.UTC(new Date(last.t).getUTCFullYear(), 0, 1);
  return {
    week: changeSince(points, last, last.t - WEEK_DAYS * DAY_MS),
    month: changeSince(points, last, monthBefore(last.t)),
    ytd: changeSince(points, last, yearStart - 1),
    fromHigh: pct(last.close, high),
    range: high > low ? ((last.close - low) / (high - low)) * 100 : null,
    average50,
    average200,
    above50: last.close > average50,
    above200: last.close > average200,
    asOf: last.t,
  };
}

/** The groups with `trend` on each quote that has a year of closes in `histories`, ending on the quote itself. */
export function withTrends(groups, histories) {
  const points = new Map(histories.map((h) => [h.symbol, h.points]));
  const trendOf = (quote) => (quote.ok ? computeTrend(withLatestClose(points.get(quote.symbol), quote)) : null);
  return groups.map((group) => ({
    ...group,
    quotes: group.quotes.map((quote) => {
      const trend = trendOf(quote);
      return trend ? { ...quote, trend } : quote;
    }),
  }));
}

/** "+1.23%", "-0.40%" or null. */
export function signedPct(value, digits = 2) {
  if (!Number.isFinite(value)) return null;
  const rounded = Number(value.toFixed(digits));
  return `${rounded > 0 ? '+' : ''}${(rounded === 0 ? 0 : rounded).toFixed(digits)}%`;
}

/** "above both", "below both", "above 200-day only" or "above 50-day only". */
export function averagesText({ above50, above200 }) {
  if (above50 === above200) return above50 ? 'above both' : 'below both';
  return above50 ? 'above 50-day only' : 'above 200-day only';
}

// Closer than this to an average, a market is at it: a half-point gap in 7,400 is not a break.
const AT_AVERAGE_PCT = 0.5;

/** Each average with the last close's place against it: "50-day average 7394.10 (last is at it)". */
function averageText(days, level, price) {
  if (!(price > 0)) return `${days}-day average ${level.toFixed(2)}`;
  const gap = pct(price, level);
  const place = Math.abs(gap) < AT_AVERAGE_PCT ? 'last is at it, neither above nor below' : `last is ${Math.abs(gap).toFixed(1)}% ${gap > 0 ? 'above' : 'below'}`;
  return `${days}-day average ${level.toFixed(2)} (${place})`;
}

/** One line for the prompt: "1 week +1.2%, 1 month -3.0%, year to date +7.2%, 5.8% below 52-week high, ...". */
export function trendText(trend, price) {
  const high = Number(Math.abs(trend.fromHigh).toFixed(1));
  return [
    ['1 week', trend.week], ['1 month', trend.month], ['year to date', trend.ytd],
  ].filter(([, value]) => Number.isFinite(value)).map(([label, value]) => `${label} ${signedPct(value, 1)}`)
    .concat(high === 0 ? 'at its 52-week closing high' : `${high.toFixed(1)}% below its 52-week closing high`, averageText(50, trend.average50, price), averageText(200, trend.average200, price),
      trend.average50 < trend.average200 ? '50-day average is below the 200-day' : '50-day average is above the 200-day')
    .join(', ');
}
