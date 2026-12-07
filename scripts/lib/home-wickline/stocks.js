/**
 * The homepage stock explorer's data, shaped from Wickline:
 *   - the universe and today's quotes from /api/heatmap?market=IN (the largest NSE stocks by market cap), and
 *   - daily closes from /api/yahoo/chart, which always returns a stock's full history (~30 years of bars),
 *     so only the last few months are kept, aligned on one shared date axis.
 * Names pass through as plain strings: the page renders them with textContent.
 */

const TEXT_MAX = 80;

/** History older than this is refetched for every stock; younger history is reused and only topped up. */
export const HISTORY_REFRESH_MS = 20 * 60 * 60 * 1000;
export const DEFAULT_UNIVERSE_SIZE = 100;
/** About six months of NSE sessions. */
export const DEFAULT_SESSIONS = 130;

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const orNull = (value) => (isNumber(value) ? value : null);
const shortText = (value) => (typeof value === 'string' && value.trim() && value.length <= TEXT_MAX ? value.trim() : null);
const roundPaise = (value) => Math.round(value * 100) / 100;
/** Orders ISO dates and epoch times alike (the default sort compares numbers as text). */
const ascending = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function toQuote(raw) {
  const ticker = shortText(raw?.s);
  if (!ticker?.endsWith('.NS')) return null;
  if (!isNumber(raw.p) || !isNumber(raw.c) || !isNumber(raw.m) || raw.m <= 0) return null;
  const symbol = ticker.slice(0, -'.NS'.length);
  return {
    symbol,
    name: shortText(raw.n) ?? symbol,
    sector: shortText(raw.sec),
    price: raw.p,
    change: raw.c,
    cap: raw.m,
    returns: { w1: orNull(raw.r1w), m1: orNull(raw.r1m), m3: orNull(raw.r3m), y1: orNull(raw.y1) },
  };
}

/**
 * The `size` largest NSE stocks with a price, a change and a market cap, largest first:
 * [{ symbol (no .NS), name, sector, price, change, cap, returns: { w1, m1, m3, y1 } }].
 */
export function pickUniverse(json, size = DEFAULT_UNIVERSE_SIZE) {
  if (!Array.isArray(json?.rows)) return [];
  const largestFirst = json.rows.map(toQuote).filter(Boolean).sort((a, b) => b.cap - a.cap);
  const seen = new Set();
  return largestFirst.filter((quote) => !seen.has(quote.symbol) && seen.add(quote.symbol)).slice(0, size);
}

/** The last `sessions` daily closes as [['YYYY-MM-DD', close]], skipping bars without a close. */
export function closesFromBars(bars, sessions = DEFAULT_SESSIONS) {
  if (!Array.isArray(bars)) return [];
  return bars
    .filter((bar) => isNumber(bar?.time) && isNumber(bar?.close))
    .map((bar) => [new Date(bar.time * 1000).toISOString().slice(0, 10), roundPaise(bar.close)])
    .slice(-sessions);
}

/**
 * Puts every series on the union of their dates (ISO days, or epoch times for intraday series), keeping the
 * last `sessions`: { dates, closes: Map(symbol -> [close | null] aligned to dates) }.
 */
export function alignCloses(seriesBySymbol, sessions = DEFAULT_SESSIONS) {
  const allDates = new Set();
  for (const series of seriesBySymbol.values()) for (const [date] of series) allDates.add(date);
  const dates = [...allDates].sort(ascending).slice(-sessions);
  const closes = new Map();
  for (const [symbol, series] of seriesBySymbol) {
    const byDate = new Map(series);
    closes.set(symbol, dates.map((date) => byDate.get(date) ?? null));
  }
  return { dates, closes };
}

/** Rebuilds [[date, close]] series from a previously published file, so they can be reused. */
export function seriesFromSnapshot(snapshot) {
  const series = new Map();
  if (!Array.isArray(snapshot?.dates) || !Array.isArray(snapshot?.stocks)) return series;
  for (const stock of snapshot.stocks) {
    if (typeof stock?.symbol !== 'string' || !Array.isArray(stock.closes)) continue;
    const pairs = snapshot.dates.map((date, i) => [date, stock.closes[i]]).filter(([, close]) => isNumber(close));
    if (pairs.length > 0) series.set(stock.symbol, pairs);
  }
  return series;
}

/** True when a snapshot's history was fully fetched less than HISTORY_REFRESH_MS before `now`. */
export function isHistoryFresh(snapshot, now) {
  const at = snapshot?.historyFetchedAt;
  return isNumber(at) && now - at >= 0 && now - at < HISTORY_REFRESH_MS;
}
