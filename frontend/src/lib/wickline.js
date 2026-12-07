/**
 * Homepage Wickline data: reads /data/wickline.json, which scripts/publish-home-wickline.js builds on the server
 * every 15 minutes from Wickline (wickline.blogspro.in, behind a sign-in, so never called from the browser):
 *   heatmap   NSE stocks grouped into sectors (components/SectorHeatmap.astro)
 *   calendar  India and key global releases with actual prints (components/PolicyCalendar.astro)
 * The file is network data: every field is validated here and the page renders it with textContent only.
 */

const WICKLINE_URL = '/data/wickline.json';
const TEXT_MAX = 80;
const MAX_CHANGE_PCT = 50;
const SYMBOL = /^[A-Za-z0-9&.\-]{1,24}$/;
const COUNTRY = /^[A-Z]{2}$/;
/** An older Wickline calendar is not trusted over Forex Factory's (the job runs every 15 minutes). */
export const WICKLINE_CALENDAR_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const KEY_TIER = 3;
const DASH = '—';
const VALUE_FORMAT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

const text = (value, max = TEXT_MAX) => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : null);
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const arr = (value) => (Array.isArray(value) ? value : []);
const time = (value) => (num(value) > 0 ? value : null);
const isChange = (value) => num(value) !== null && Math.abs(value) < MAX_CHANGE_PCT;

function toStock(raw) {
  const symbol = SYMBOL.test(raw?.symbol) ? raw.symbol : null;
  const name = text(raw?.name);
  return symbol && name && isChange(raw?.change) && num(raw?.cap) > 0
    ? { symbol, name, price: num(raw?.price), change: raw.change, cap: raw.cap }
    : null;
}

function toSector(raw) {
  const name = text(raw?.name, 40);
  if (!name || !(num(raw?.cap) > 0) || !isChange(raw?.change)) return null;
  return { name, cap: raw.cap, change: raw.change, count: Number.isInteger(raw?.count) ? raw.count : null, stocks: arr(raw?.stocks).map(toStock).filter(Boolean) };
}

function toBreadth(raw) {
  const counts = [raw?.advancers, raw?.decliners, raw?.unchanged];
  return counts.every((c) => Number.isInteger(c) && c >= 0) ? { advancers: counts[0], decliners: counts[1], unchanged: counts[2] } : null;
}

function parseHeatmap(raw) {
  const sectors = arr(raw?.sectors).map(toSector).filter(Boolean);
  if (sectors.length === 0 || !time(raw?.fetchedAt)) return null;
  return {
    fetchedAt: raw.fetchedAt,
    updated: time(raw.updated),
    name: text(raw.name, 40) ?? 'India · NSE',
    currency: /^[A-Z]{3}$/.test(raw.currency) ? raw.currency : 'INR',
    breadth: toBreadth(raw.breadth),
    sectors,
  };
}

function toRelease(raw) {
  const name = text(raw?.name);
  if (!name || !time(raw?.time) || !COUNTRY.test(raw?.country) || ![1, 2, 3].includes(raw?.tier)) return null;
  return {
    time: raw.time, country: raw.country, name, period: text(raw.period, 16) ?? '', tier: raw.tier,
    actual: num(raw.actual), forecast: num(raw.forecast), prior: num(raw.prior), isTimeConfirmed: raw.isTimeConfirmed !== false,
  };
}

function parseCalendar(raw) {
  if (!time(raw?.fetchedAt) || !Array.isArray(raw?.events)) return null;
  return { fetchedAt: raw.fetchedAt, events: raw.events.map(toRelease).filter(Boolean).sort((a, b) => a.time - b.time) };
}

/** { heatmap, calendar } (either may be null), or null when neither is usable. */
export function parseWickline(json) {
  const heatmap = parseHeatmap(json?.heatmap);
  const calendar = parseCalendar(json?.calendar);
  return heatmap || (calendar && calendar.events.length) ? { heatmap, calendar } : null;
}

/** Colour bucket for a % change: 'flat', or 'up-1'..'up-3' / 'down-1'..'down-3' by size (<1%, <2%, larger). */
export function toneOf(change) {
  const size = Math.abs(change);
  if (size < 0.1) return 'flat';
  const step = size < 1 ? 1 : size < 2 ? 2 : 3;
  return `${change > 0 ? 'up' : 'down'}-${step}`;
}

/** "49.47", "1,50,000", or a dash for a release value not yet known. */
export const formatReleaseValue = (value) => (num(value) === null ? DASH : VALUE_FORMAT.format(value));

const fromWickline = (e) => ({
  time: e.time, country: e.country, title: e.name, period: e.period, isKey: e.tier === KEY_TIER, isTimeConfirmed: e.isTimeConfirmed,
  actual: formatReleaseValue(e.actual), forecast: formatReleaseValue(e.forecast), previous: formatReleaseValue(e.prior),
});

const fromForexFactory = (e) => ({
  time: e.time, country: e.country, title: e.title, period: '', isKey: true, isTimeConfirmed: true,
  actual: DASH, forecast: e.forecast, previous: e.previous,
});

/**
 * The calendar to show as { source: 'wickline' | 'forexfactory', fetchedAt, rows: [{ time, country, title, period,
 * isKey, isTimeConfirmed, actual, forecast, previous }] }: Wickline's when it is fresh and has releases (it carries
 * actual prints and India's own releases), else Forex Factory's from policy.json, else null.
 */
export function pickCalendar({ wickline, forexFactory, now }) {
  const isWicklineUsable = wickline?.events?.length > 0 && now - wickline.fetchedAt <= WICKLINE_CALENDAR_MAX_AGE_MS;
  if (isWicklineUsable) return { source: 'wickline', fetchedAt: wickline.fetchedAt, rows: wickline.events.map(fromWickline) };
  if (forexFactory) return { source: 'forexfactory', fetchedAt: forexFactory.fetchedAt, rows: forexFactory.events.map(fromForexFactory) };
  return null;
}

let pending = null;

/** The parsed file, fetched once per page; null when it cannot be loaded. */
export function loadWickline() {
  pending ??= fetch(WICKLINE_URL, { cache: 'no-cache' })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
    .then(parseWickline)
    .catch((error) => {
      console.warn('[wickline] wickline data unavailable:', error);
      return null;
    });
  return pending;
}
