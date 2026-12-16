/**
 * Homepage stock explorer: reads /data/stocks.json, which scripts/publish-home-stocks.js builds on the server
 * every 15 minutes from Wickline (wickline.blogspro.in, behind a sign-in, so never called from the browser):
 *   { fetchedAt, historyFetchedAt, dates: ['YYYY-MM-DD'],
 *     stocks: [{ symbol, name, sector, price, change, cap, returns: { w1, m1, m3, y1 }, closes: [close | null] }] }
 * The file is network data: every field is validated here and the page renders it with textContent only.
 * The 1H/1D/1W ranges draw from /data/intraday.json instead (lib/stockIntraday.js).
 * Chart specs follow lib/lineChartView.js. Pure functions apart from loadStocks: tested in
 * tests/home-stocks-client.test.mjs and tests/home-stocks-intraday.test.mjs.
 */
import { spreadTicks } from './insightCharts.js';
import { INTRADAY_RANGE_IDS, istClock, istDayLabel } from './stockIntraday.js';

const STOCKS_URL = '/data/stocks.json';
const TEXT_MAX = 80;
const MAX_CHANGE_PCT = 50;
const SYMBOL = /^[A-Za-z0-9&\-]{1,24}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LAKH_CRORE = 1e12;
const CRORE = 1e7;
const X_LABELS = 5;

/** Points shown per range: the range's sessions plus the close it is measured from. */
export const RANGES = Object.freeze({ '1M': 22, '3M': 64, '6M': Infinity });
export const DEFAULT_RANGE = '3M';
/** Range buttons, shortest first. */
export const RANGE_ORDER = Object.freeze([...INTRADAY_RANGE_IDS, ...Object.keys(RANGES)]);
export const isIntradayRange = (range) => INTRADAY_RANGE_IDS.includes(range);
/** Sessions back for each computed return; 1Y needs more history than the file carries, so it is Wickline's. */
const RETURN_SESSIONS = Object.freeze({ w1: 5, m1: 21, m3: 63 });

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const INR_WHOLE = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const GROUPED = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value, max = TEXT_MAX) => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : null);
const isClose = (value) => value === null || num(value) > 0;

export const formatInr = (value) => INR.format(value);
const formatAxis = (value) => (Math.abs(value) >= 100 ? INR_WHOLE.format(value) : INR.format(value));
const formatIndex = (value) => value.toFixed(1);

const NBSP = '\u00a0';

/** "₹18.16 lakh cr" or "₹54,000 cr" for a market cap in rupees; the unit never wraps away from the number. */
export function formatCap(cap) {
  return cap >= LAKH_CRORE ? `₹${(cap / LAKH_CRORE).toFixed(2)}${NBSP}lakh${NBSP}cr` : `₹${GROUPED.format(cap / CRORE)}${NBSP}cr`;
}

/** "4 Dec" (or "4 Dec 2026" with the year) for 'YYYY-MM-DD'. */
export const dayLabel = (iso, withYear = false) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}${withYear ? ` ${iso.slice(0, 4)}` : ''}`;

function toReturns(raw) {
  return { w1: num(raw?.w1), m1: num(raw?.m1), m3: num(raw?.m3), y1: num(raw?.y1) };
}

function toStock(raw, length) {
  const symbol = SYMBOL.test(raw?.symbol) ? raw.symbol : null;
  const name = text(raw?.name);
  const { closes } = raw ?? {};
  if (!symbol || !name || !(num(raw.price) > 0) || !(num(raw.cap) > 0)) return null;
  if (num(raw.change) === null || Math.abs(raw.change) >= MAX_CHANGE_PCT) return null;
  if (!Array.isArray(closes) || closes.length !== length || !closes.every(isClose)) return null;
  return { symbol, name, sector: text(raw.sector, 40), price: raw.price, change: raw.change, cap: raw.cap, returns: toReturns(raw.returns), closes: [...closes] };
}

/** { fetchedAt, historyFetchedAt, dates, stocks } from the raw file, or null when nothing usable is left. */
export function parseStocks(raw) {
  const dates = Array.isArray(raw?.dates) ? raw.dates : [];
  if (dates.length === 0 || !dates.every((d) => ISO_DATE.test(d))) return null;
  const stocks = (Array.isArray(raw.stocks) ? raw.stocks : []).map((s) => toStock(s, dates.length)).filter(Boolean);
  if (stocks.length === 0) return null;
  return { fetchedAt: num(raw.fetchedAt), historyFetchedAt: num(raw.historyFetchedAt), dates: [...dates], stocks };
}

/** The parsed file, or null when it is missing or unusable. */
export async function loadStocks() {
  try {
    const res = await fetch(STOCKS_URL, { cache: 'no-cache' });
    return res.ok ? parseStocks(await res.json()) : null;
  } catch {
    return null;
  }
}

/** The stock a search box value names: exact symbol, exact name, symbol prefix, then name substring. */
export function findStock(stocks, query) {
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!q) return null;
  const tests = [
    (s) => s.symbol.toLowerCase() === q,
    (s) => s.name.toLowerCase() === q,
    (s) => s.symbol.toLowerCase().startsWith(q),
    (s) => s.name.toLowerCase().includes(q),
  ];
  for (const matches of tests) {
    const found = stocks.find(matches);
    if (found) return found;
  }
  return null;
}

/** { start, dates } for a range: the index the window starts at in the full date axis, and its dates. */
export function rangeWindow(dates, range) {
  const size = RANGES[range] ?? RANGES[DEFAULT_RANGE];
  const start = Math.max(0, dates.length - size);
  return { start, dates: dates.slice(start) };
}

/** Last valid close and its index, or null. */
function lastClose(closes) {
  for (let i = closes.length - 1; i >= 0; i -= 1) if (closes[i] !== null) return { i, value: closes[i] };
  return null;
}

function trailingReturn(closes, sessions) {
  const last = lastClose(closes);
  const base = last ? closes[last.i - sessions] : null;
  return num(base) > 0 ? (last.value / base - 1) * 100 : null;
}

/**
 * What a range draws: `closesOf(stock)` gives the prices on its axis (null where missing), `at(x)` names
 * a point for hover text, `ticks` label the x axis and `unit` names the prices in the chart's description.
 */
function dailyWindow(dates, range) {
  const { start, dates: shown } = rangeWindow(dates, range);
  return {
    closesOf: (stock) => stock.closes.slice(start),
    at: (x) => dayLabel(shown[x], true),
    since: (x) => `on ${dayLabel(shown[x], true)}`,
    priceDetail: (x) => `Close ${dayLabel(shown[x], true)}`,
    ticks: spreadTicks(shown.map((d) => dayLabel(d)), X_LABELS),
    unit: 'daily closes',
  };
}

/** One tick at the first point of each IST day. */
const dayTicks = (times) => times.map((t, x) => ({ x, label: istDayLabel(t) })).filter((tick, x, all) => x === 0 || tick.label !== all[x - 1].label);

function intradayWindow(intraday, range) {
  const times = intraday?.ranges?.[range]?.times ?? [];
  const spansDays = range === '1W';
  const at = (x) => (spansDays ? `${istDayLabel(times[x])}, ${istClock(times[x])} IST` : `${istClock(times[x])} IST`);
  return {
    closesOf: (stock) => intraday?.series.get(stock.symbol)?.[range] ?? [],
    at,
    since: (x) => `at ${at(x)}`,
    priceDetail: at,
    ticks: spansDays ? dayTicks(times) : spreadTicks(times.map(istClock), X_LABELS),
    unit: 'prices',
  };
}

const chartWindow = ({ dates, range, intraday = null }) => (isIntradayRange(range) ? intradayWindow(intraday, range) : dailyWindow(dates, range));

/**
 * { returns: { w1, m1, m3, y1 } (%), low, high, rangeChange (%) } for a stock over a range. Returns are
 * measured from the daily closes when they reach back far enough, otherwise taken from the snapshot; low,
 * high and change cover the prices the range draws (intraday ones for 1H/1D/1W).
 */
export function statsFor(stock, dates, range, intraday = null) {
  const returns = Object.fromEntries(Object.entries(RETURN_SESSIONS).map(([key, sessions]) => [key, trailingReturn(stock.closes, sessions) ?? stock.returns[key]]));
  const shown = chartWindow({ dates, range, intraday }).closesOf(stock).filter((c) => c !== null);
  const first = shown[0];
  return {
    returns: { ...returns, y1: stock.returns.y1 },
    low: shown.length ? Math.min(...shown) : null,
    high: shown.length ? Math.max(...shown) : null,
    rangeChange: shown.length > 1 ? (shown.at(-1) / first - 1) * 100 : null,
  };
}

/** [[x, price]] along the window's axis, skipping missing prices. */
const toPoints = (closes) => closes.map((c, x) => [x, c]).filter(([, c]) => c !== null);

function priceSpec(stock, window) {
  const points = toPoints(window.closesOf(stock));
  return {
    series: [{ cls: 'lc-accent', points, end: true }],
    yFormat: formatAxis,
    hover: points.map(([x, close]) => ({ x, y: close, series: stock.symbol, xLabel: window.at(x), value: formatInr(close), title: formatInr(close), detail: window.priceDetail(x) })),
    meta: { title: `${stock.name} (${stock.symbol}) ${window.unit}`, units: 'INR', source: 'Wickline (Yahoo Finance prices), NSE', xHeader: 'time' },
    label: points.length
      ? `${stock.name}: ${points.length} ${window.unit} from ${window.at(points[0][0])}, last ${formatInr(points.at(-1)[1])}.`
      : `${stock.name}: no prices for this range yet.`,
  };
}

/** Both stocks rebased to 100 from the first point in the window where both have a price, or null if none. */
function compareSpec(stock, other, window) {
  const a = window.closesOf(stock);
  const b = window.closesOf(other);
  const from = a.findIndex((c, i) => c !== null && b[i] !== null && b[i] !== undefined);
  if (from < 0) return null;
  const rebased = (closes) => closes.map((c, i) => [i, c === null || i < from ? null : (c / closes[from]) * 100]).filter(([, v]) => v !== null);
  const pa = rebased(a);
  const pb = rebased(b);
  const atB = new Map(pb);
  const since = window.since(from);
  return {
    series: [{ cls: 'lc-accent', points: pa, end: true }, { cls: 'lc-compare', points: pb, end: true }],
    yFormat: formatIndex,
    hover: pa.map(([x, v]) => ({
      x, y: v,
      title: `${stock.symbol} ${formatIndex(v)} · ${other.symbol} ${atB.has(x) ? formatIndex(atB.get(x)) : '—'}`,
      detail: `${window.at(x)}, both rebased to 100 ${since}`,
      xLabel: window.at(x), value: formatIndex(v),
    })),
    meta: { title: `${stock.symbol} against ${other.symbol}, rebased to 100`, units: 'index, 100 at the start of the window (main stock shown)', source: 'Wickline (Yahoo Finance prices), NSE', xHeader: 'time' },
    label: `${stock.name} against ${other.name}, both rebased to 100 ${since}: `
      + `${stock.symbol} ends at ${formatIndex(pa.at(-1)[1])}, ${other.symbol} at ${formatIndex(pb.at(-1)[1])}.`,
  };
}

/**
 * The chart spec for one stock's prices, or two stocks rebased to 100 when `compare` trades in the range too.
 * Intraday ranges need the parsed intraday file; without it the spec has no points (see hasHistory).
 */
export function explorerSpec({ stock, compare = null, dates, range, intraday = null }) {
  const window = chartWindow({ dates, range, intraday });
  const spec = (compare && compare.symbol !== stock.symbol && compareSpec(stock, compare, window)) || priceSpec(stock, window);
  return { ...spec, xTicks: window.ticks };
}

/** True when the main series has at least two prices to draw (a stock whose chart fetch failed has none). */
export const hasHistory = (spec) => spec.series[0].points.length > 1;
