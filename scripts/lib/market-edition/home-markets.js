/**
 * Homepage market figures: the instruments the homepage strip and Markets table show, fetched from the same
 * Yahoo chart endpoint the editions use and formatted for display, so the browser only swaps text in.
 * Output (written to /data/markets.json by scripts/publish-home-markets.js):
 *   { generatedAt, fresh, items: [{ symbol, price, change, isPositive, range, open, asOf, live,
 *                                   last, prevClose, fmt, points: [[unixSeconds, value], ...] }] }
 * `points` are today's 5-minute closes (at most 120) for the homepage charts; `fmt` tells the browser how
 * to format chart values in the same style as `price`.
 * `symbol` is the homepage's own label (e.g. 'NSE:NIFTY'). A quote that fails keeps its previous row, with
 * its own older `asOf`, so one bad fetch never blanks a figure or passes old data off as new.
 */
import { exchangeDate, marketStatus, sessionChange } from './market-data.js';

// The India 10-year G-Sec is left out on purpose: there is no reliable free quote for it.
// `changeFromBars` measures the move from daily bars: after the close Yahoo's previous close can be a session old (30 Dec
// 2026: Nifty shown -1.23% for a -0.78% day). It matches what the morning brief does; never set it on a currency.
// `exchange` (exchange-calendar.js) keeps an index off "live" on its holidays; 24-hour markets have none.
export const HOME_INSTRUMENTS = Object.freeze([
  { symbol: 'NSE:NIFTY', yahoo: '^NSEI', style: 'inr', exchange: 'NSE', changeFromBars: true },
  { symbol: 'BSE:SENSEX', yahoo: '^BSESN', style: 'inr', exchange: 'NSE', changeFromBars: true },
  { symbol: 'NSE:BANKNIFTY', yahoo: '^NSEBANK', style: 'inr', exchange: 'NSE', changeFromBars: true },
  { symbol: 'SPX', yahoo: '^GSPC', style: 'num', exchange: 'NYSE' },
  { symbol: 'IXIC', yahoo: '^IXIC', style: 'num', exchange: 'NYSE' },
  { symbol: 'NI225', yahoo: '^N225', style: 'num', exchange: 'JPX', changeFromBars: true },
  { symbol: 'USDINR', yahoo: 'USDINR=X', style: 'fx2' },
  { symbol: 'EURINR', yahoo: 'EURINR=X', style: 'fx2' },
  { symbol: 'GBPINR', yahoo: 'GBPINR=X', style: 'fx2' },
  { symbol: 'EURUSD', yahoo: 'EURUSD=X', style: 'fx4' },
  { symbol: 'DXY', yahoo: 'DX-Y.NYB', style: 'num' },
  { symbol: 'GOLD', yahoo: 'GC=F', style: 'usd' },
  { symbol: 'USOIL', yahoo: 'CL=F', style: 'usd' },
  { symbol: 'COPPER', yahoo: 'HG=F', style: 'usd' },
  { symbol: 'US10Y', yahoo: '^TNX', style: 'yield', exchange: 'CBOE_RATES' },
  { symbol: 'BTCUSDT', yahoo: 'BTC-USD', style: 'usd0' },
  { symbol: 'ETHUSDT', yahoo: 'ETH-USD', style: 'usd' },
]);

const numberFormat = (locale, digits) => new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });

const FORMATS = Object.freeze({
  inr: numberFormat('en-IN', 2),
  num: numberFormat('en-US', 2),
  fx2: numberFormat('en-US', 2),
  fx4: numberFormat('en-US', 4),
  usd: numberFormat('en-US', 2),
  usd0: numberFormat('en-US', 0),
  usd4: numberFormat('en-US', 4),
  yield: numberFormat('en-US', 2),
});

const BASIS_POINTS_PER_PERCENT = 100;

function formatValue(style, value) {
  if (!Number.isFinite(value)) return null;
  const text = FORMATS[style].format(value);
  if (style === 'usd' || style === 'usd0' || style === 'usd4') return `$${text}`;
  return style === 'yield' ? `${text}%` : text;
}

// The move as displayed: basis points for yields, percent of the previous close (2 dp) for everything else.
// Rounding first means a move that shows as zero is also coloured and signed as zero.
function displayedMove(style, quote) {
  if (style === 'yield') {
    return Number.isFinite(quote.change) ? { value: Math.round(quote.change * BASIS_POINTS_PER_PERCENT), unit: 'bp' } : null;
  }
  return Number.isFinite(quote.changePct) ? { value: Math.round(quote.changePct * 100) / 100, unit: '%' } : null;
}

/** 'up', 'down' or 'flat' (no move, or none known) for the displayed change. */
function direction(move) {
  if (!move || move.value === 0) return 'flat';
  return move.value > 0 ? 'up' : 'down';
}

function formatChange(move) {
  if (!move) return '—';
  const sign = move.value > 0 ? '+' : move.value < 0 ? '-' : '';
  const size = Math.abs(move.value);
  return move.unit === 'bp' ? `${sign}${size} bp` : `${sign}${size.toFixed(2)}%`;
}

// How the browser formats chart axis and tooltip values for each style (it has no Intl presets of its own).
export const CHART_FORMATS = Object.freeze({
  inr: { locale: 'en-IN', digits: 2, prefix: '', suffix: '' },
  num: { locale: 'en-US', digits: 2, prefix: '', suffix: '' },
  fx2: { locale: 'en-US', digits: 2, prefix: '', suffix: '' },
  fx4: { locale: 'en-US', digits: 4, prefix: '', suffix: '' },
  usd: { locale: 'en-US', digits: 2, prefix: '$', suffix: '' },
  usd0: { locale: 'en-US', digits: 0, prefix: '$', suffix: '' },
  usd4: { locale: 'en-US', digits: 4, prefix: '$', suffix: '' },
  yield: { locale: 'en-US', digits: 2, prefix: '', suffix: '%' },
});
const MAX_POINTS = 120;
const SIGNIFICANT_DIGITS = 6;

const round = (value) => Number(value.toPrecision(SIGNIFICANT_DIGITS));

/** Chart points as [unix seconds, value], thinned evenly to MAX_POINTS while always keeping the latest. */
export function chartPoints(points = []) {
  const valid = points.filter((p) => Number.isFinite(p?.t) && Number.isFinite(p?.close));
  const step = Math.ceil(valid.length / MAX_POINTS);
  const kept = valid.filter((_, i) => (valid.length - 1 - i) % step === 0);
  return kept.map((p) => [Math.floor(p.t / 1000), round(p.close)]);
}

/** One display row for a fetched quote, with the numbers and points its chart needs. */
export function formatHomeItem(instrument, quote, now = Date.now()) {
  const { style } = instrument;
  const hasRange = Number.isFinite(quote.dayLow) && Number.isFinite(quote.dayHigh);
  const move = displayedMove(style, quote);
  return {
    symbol: instrument.symbol,
    price: formatValue(style, quote.price),
    change: formatChange(move),
    direction: direction(move),
    // Kept for pages built before `direction` existed: they colour anything not negative as up.
    isPositive: direction(move) !== 'down',
    range: hasRange ? `${formatValue(style, quote.dayLow)} – ${formatValue(style, quote.dayHigh)}` : null,
    open: formatValue(style, quote.open),
    asOf: Number.isFinite(quote.asOf) ? quote.asOf : null,
    live: marketStatus({ ...quote, exchange: instrument.exchange }, now) === 'live',
    last: quote.price,
    prevClose: Number.isFinite(quote.prevClose) ? quote.prevClose : null,
    fmt: CHART_FORMATS[style],
    points: chartPoints(quote.points),
  };
}

/** Query for the daily bars used when an instrument's intraday window has no bars yet (between sessions). */
export const DAILY_BARS = 'interval=1d&range=5d';
/** Query for recent 5-minute bars, used to draw the last session when the one-day window holds none. */
export const FIVE_DAY_BARS = 'interval=5m&range=5d';
const DAY_MS = 86_400_000;

/** The bars of the newest UTC day that has at least two of them (a single bar cannot draw a line), else []. */
export function latestSessionBars(bars = []) {
  const byDay = new Map();
  for (const bar of bars) {
    const day = Math.floor(bar.t / DAY_MS);
    byDay.set(day, [...(byDay.get(day) ?? []), bar]);
  }
  return [...byDay.entries()].filter(([, list]) => list.length >= 2).sort(([a], [b]) => a - b).at(-1)?.[1] ?? [];
}

const finite = Number.isFinite;

function barRange(bars) {
  return { open: bars[0].open, low: Math.min(...bars.map((b) => b.low)), high: Math.max(...bars.map((b) => b.high)) };
}

// A day range must contain the price it is shown next to.
function rangeWith(range, price) {
  return { dayLow: Math.min(range.low, price), dayHigh: Math.max(range.high, price) };
}

/** Whether a Yahoo symbol is a currency pair, whose daily closes cannot be trusted. */
export const isCurrency = (yahooSymbol = '') => yahooSymbol.endsWith('=X');

/** One bar per exchange-timezone day, built from intraday bars in time order. */
function dailyFromIntraday(bars, timeZone) {
  const byDay = new Map();
  for (const bar of bars) {
    const day = exchangeDate(bar.t, timeZone);
    byDay.set(day, [...(byDay.get(day) ?? []), bar]);
  }
  return [...byDay.values()].map((list) => {
    const { open, low, high } = barRange(list);
    return { t: list.at(-1).t, open, high, low, close: list.at(-1).close };
  });
}

const barsOf = (fetched) => (fetched?.ok && Array.isArray(fetched.bars) ? fetched.bars : []);

/** The quote's figures from one bar per session; all unknown (null) without an earlier session to compare with. */
function betweenSessions(quote, sessions) {
  const measured = sessionChange(quote, sessions, 1);
  // sessionChange reports an open only when the newest bar is the quote's own session.
  const range = measured.open === null ? { dayLow: null, dayHigh: null } : rangeWith(sessions.at(-1), quote.price);
  return { ...measured, ...range };
}

/**
 * The quote with its open, day range and change all taken from one session, so they agree with each other
 * and with the chart. `quote` is an intraday quote fetched with bars; `daily` (DAILY_BARS) and `recent`
 * (FIVE_DAY_BARS) are the same instrument's, only needed when the intraday window has no bars.
 * - Intraday bars present: open from the first bar; the range is Yahoo's day high/low when it covers every
 *   bar (the exchange's official figures), else the bars' own extremes (Yahoo's can belong to another day).
 * - No intraday bars (a closed futures market at the weekend, or FX after the day rolls, where Yahoo's
 *   previous close equals the price or belongs to a session with no trades): the change is measured from
 *   the last session dated before the quote's own (sessionChange).
 *   Currencies take those sessions from the five-day intraday bars, because Yahoo's FX daily closes are
 *   wrong (EUR/INR 14 Dec 2026: daily 96.699, last traded 99.045); everything else from the daily bars.
 * - Neither: change, open and range are unknown (null) rather than a made-up 0%.
 * The bars themselves are dropped; the file carries `points` only.
 */
export function sessionQuote(quote, daily = null, recent = null) {
  const { bars = [], ...rest } = quote;
  if (bars.length > 0) {
    const own = barRange(bars);
    const official = finite(quote.dayLow) && finite(quote.dayHigh) && quote.dayLow <= own.low && quote.dayHigh >= own.high;
    return { ...rest, open: own.open, ...rangeWith(official ? { low: quote.dayLow, high: quote.dayHigh } : own, quote.price) };
  }
  const sessions = isCurrency(quote.symbol) ? dailyFromIntraday(barsOf(recent), quote.exchangeTz || 'UTC') : barsOf(daily);
  return betweenSessions(rest, sessions);
}

/**
 * sessionQuote, with the change taken from the daily bars where Yahoo's previous close is wrong (`changeFromBars`).
 * If that request fails the quote counts as failed, so the previous row stays rather than a wrong move going out; if
 * Yahoo has no earlier session (it happens for some NSE sector indices) the price shows with its change unknown.
 */
export function measuredQuote(instrument, intraday, daily = null, recent = null) {
  if (!intraday.ok) return intraday;
  const quote = sessionQuote(intraday, daily, recent);
  if (!instrument.changeFromBars) return quote;
  if (!daily?.ok) return { ok: false };
  const { prevClose, change, changePct } = sessionChange(quote, daily.bars, 1);
  return { ...quote, prevClose, change, changePct };
}

/**
 * The file contents for this run: a fresh row per successful quote, else the previous file's row (re-judged
 * for liveness against `now`). `fresh` counts rows fetched this run; zero means nothing new was learned.
 */
export function buildHomeMarkets(instruments, quotes, { previous = null, now = Date.now() } = {}) {
  const previousItems = Array.isArray(previous?.items) ? previous.items : [];
  const kept = new Map(previousItems.map((item) => [item.symbol, item]));
  const rows = instruments.map((instrument, index) => {
    const quote = quotes[index];
    if (quote?.ok) return { item: formatHomeItem(instrument, quote, now), fresh: true };
    const old = kept.get(instrument.symbol);
    if (!old) return null;
    return { item: { ...old, live: marketStatus({ asOf: old.asOf, exchange: instrument.exchange }, now) === 'live' }, fresh: false };
  }).filter(Boolean);
  return {
    generatedAt: now,
    fresh: rows.filter((r) => r.fresh).length,
    items: rows.map((r) => r.item),
  };
}
