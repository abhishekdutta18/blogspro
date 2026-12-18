/**
 * Intraday prices for the stock explorer's 1H/1D/1W ranges. Reads /data/intraday.json, which
 * scripts/publish-home-intraday.js builds on the server every 15 minutes while NSE trades:
 *   { fetchedAt, session, ranges: { '1H': { stepS, times: [epochMs] }, '1D': ..., '1W': ... },
 *     stocks: [{ symbol, series: { '1H': [close | null], ... } }] }   (each series lines up with its range's times)
 * The file is network data: every field is validated here. Fetched only when a reader first picks an
 * intraday range, since most visits never do. Pure functions apart from loadIntraday: tested in
 * tests/home-stocks-intraday.test.mjs.
 */
const INTRADAY_URL = '/data/intraday.json';
export const INTRADAY_RANGE_IDS = Object.freeze(['1H', '1D', '1W']);
const SYMBOL = /^[A-Za-z0-9&\-]{1,24}$/;
const MAX_POINTS = 2000;
const IST_OFFSET_MS = 330 * 60_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const isClose = (value) => value === null || num(value) > 0;
const ist = (ms) => new Date(ms + IST_OFFSET_MS);

/** "09:15" in IST for an epoch ms. */
export function istClock(ms) {
  const d = ist(ms);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** "7 Dec": the IST calendar day of an epoch ms. */
export function istDayLabel(ms) {
  const d = ist(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Times that are finite and strictly increasing, or null. */
function toTimes(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_POINTS) return null;
  return raw.every((t, i) => num(t) > 0 && (i === 0 || t > raw[i - 1])) ? [...raw] : null;
}

function toRanges(raw) {
  const ranges = {};
  for (const id of INTRADAY_RANGE_IDS) {
    const times = toTimes(raw?.[id]?.times);
    if (times) ranges[id] = { times };
  }
  return ranges;
}

/** A stock's series for the ranges that exist, or null when any present range is malformed. */
function toSeries(raw, ranges) {
  const series = {};
  for (const [id, { times }] of Object.entries(ranges)) {
    const closes = raw?.[id];
    if (!Array.isArray(closes) || closes.length !== times.length || !closes.every(isClose)) return null;
    series[id] = [...closes];
  }
  return series;
}

/** { fetchedAt, session, ranges: { id: { times } }, series: Map(symbol -> { id: closes }) }, or null. */
export function parseIntraday(raw) {
  const ranges = toRanges(raw?.ranges);
  if (Object.keys(ranges).length === 0) return null;
  const series = new Map();
  for (const stock of Array.isArray(raw.stocks) ? raw.stocks : []) {
    const parsed = SYMBOL.test(stock?.symbol) ? toSeries(stock.series, ranges) : null;
    if (parsed && !series.has(stock.symbol)) series.set(stock.symbol, parsed);
  }
  if (series.size === 0) return null;
  return { fetchedAt: num(raw.fetchedAt), session: typeof raw.session === 'string' ? raw.session : null, ranges, series };
}

/** The parsed file, or null when it is missing or unusable. */
export async function loadIntraday() {
  try {
    const res = await fetch(INTRADAY_URL, { cache: 'no-cache' });
    return res.ok ? parseIntraday(await res.json()) : null;
  } catch {
    return null;
  }
}
