/**
 * Live homepage market figures — reads /data/markets.json (published every few minutes on the server by
 * scripts/publish-home-markets.js) and swaps the figures into the market strip and Markets table, which
 * render a dated snapshot at build time. The file is fetched over the network, so every field is
 * validated and written with textContent only. If the file is missing or malformed, the built snapshot
 * stays on screen with its own date label, so nothing ever claims to be fresher than it is.
 */

const MARKETS_URL = '/data/markets.json';
const SYMBOL_PATTERN = /^[A-Z0-9:]{2,16}$/;
const TEXT_MAX = 40;
// Older than this, the label says "Last updated" so a stalled publisher is visible to readers.
const STALE_AFTER_MS = 6 * 60 * 60 * 1000;
const IST_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
});

// Each row's own last-trade time: "Fri 15:30" in the table, "Fri 20 Nov, 15:30 IST" in its tooltip.
const IST_SHORT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const IST_LONG = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
});
const DIRECTIONS = new Set(['up', 'down', 'flat']);

const text = (value) => (typeof value === 'string' && value.length > 0 && value.length <= TEXT_MAX ? value : null);
const finiteOrNull = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// Chart data: the styles the publisher emits, and a cap well above its 120 points per instrument.
const CHART_LOCALES = new Set(['en-IN', 'en-US']);
const CHART_AFFIXES = new Set(['', '$', '%']);
const MAX_DIGITS = 6;
const MAX_POINTS = 300;

function toFormat(raw) {
  if (!raw || !CHART_LOCALES.has(raw.locale)) return null;
  if (!Number.isInteger(raw.digits) || raw.digits < 0 || raw.digits > MAX_DIGITS) return null;
  const prefix = raw.prefix ?? '';
  const suffix = raw.suffix ?? '';
  if (!CHART_AFFIXES.has(prefix) || !CHART_AFFIXES.has(suffix)) return null;
  return { locale: raw.locale, digits: raw.digits, prefix, suffix };
}

// [unixSeconds, value] pairs with strictly increasing times; anything else is dropped.
function toPoints(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-MAX_POINTS).reduce((kept, p) => {
    const ok = Array.isArray(p) && finiteOrNull(p[0]) !== null && finiteOrNull(p[1]) !== null;
    return ok && (kept.length === 0 || p[0] > kept.at(-1)[0]) ? [...kept, [p[0], p[1]]] : kept;
  }, []);
}

function toItem(raw) {
  if (!raw || typeof raw !== 'object' || !SYMBOL_PATTERN.test(String(raw.symbol))) return null;
  const price = text(raw.price);
  if (!price) return null;
  return {
    symbol: raw.symbol,
    price,
    change: text(raw.change) || '—',
    // Files written before `direction` existed only say whether the move was negative.
    direction: DIRECTIONS.has(raw.direction) ? raw.direction : (raw.isPositive === false ? 'down' : 'up'),
    asOf: finiteOrNull(raw.asOf) !== null && raw.asOf > 0 ? raw.asOf : null,
    range: text(raw.range),
    open: text(raw.open),
    // Yield rows only (data/markets/rates.json): changes over a month and a year, and the date or month shown.
    month: text(raw.month),
    year: text(raw.year),
    period: text(raw.period),
    live: raw.live === true,
    last: finiteOrNull(raw.last),
    prevClose: finiteOrNull(raw.prevClose),
    fmt: toFormat(raw.fmt),
    points: toPoints(raw.points),
  };
}

/** { updatedAt, items: Map<symbol, item> } from the published file, or null when it is unusable. */
export function parseMarkets(json) {
  const updatedAt = Number(json?.generatedAt);
  if (!Number.isFinite(updatedAt) || updatedAt <= 0 || !Array.isArray(json.items)) return null;
  const items = new Map(json.items.map(toItem).filter(Boolean).map((item) => [item.symbol, item]));
  return items.size > 0 ? { updatedAt, items } : null;
}

/** "Updated 23 Nov, 13:05 IST", or "Last updated …" once the file is more than six hours old. */
export function marketsLabel(updatedAt, now = Date.now()) {
  const when = `${IST_FORMAT.format(new Date(updatedAt)).replace(' at ', ', ')} IST`;
  return now - updatedAt > STALE_AFTER_MS ? `Last updated ${when}` : `Updated ${when}`;
}

/**
 * A row's own quote time: `short` for the table ("Live", "Fri 15:30"), `long` for its tooltip. The file's
 * "Updated" label is when the publisher last ran; this is when the instrument last traded.
 * @param {{ live: boolean, asOf: number | null }} item
 * @returns {{ short: string, long: string }}
 */
export function quoteTime(item) {
  const state = item.live ? 'Market open' : 'Market closed';
  if (item.asOf === null || !Number.isFinite(item.asOf)) return { short: '—', long: `${state} · last trade time unknown` };
  const when = new Date(item.asOf);
  const short = IST_SHORT.format(when).replace(',', '');
  const long = `${IST_LONG.format(when).replace(' at ', ', ')} IST`.replace(/^(\w{3}), /, '$1 ');
  return { short: item.live ? 'Live' : short, long: `${state} · last trade ${long}` };
}

function setField(row, field, value) {
  const cell = row.querySelector(`[data-field="${field}"]`);
  if (cell) cell.textContent = value ?? '—';
}

/** Writes the figures into every [data-market-symbol] row and the [data-markets-label] captions. */
export function applyMarkets(root, data, now = Date.now()) {
  root.querySelectorAll('[data-market-symbol]').forEach((row) => {
    const item = data.items.get(row.dataset.marketSymbol);
    if (!item) return;
    setField(row, 'price', item.price);
    setField(row, 'range', item.range);
    setField(row, 'open', item.open);
    const change = row.querySelector('[data-field="change"]');
    if (change) {
      change.textContent = item.change;
      change.classList.toggle('text-up', item.direction === 'up');
      change.classList.toggle('text-down', item.direction === 'down');
    }
    // Only yield rows carry these; for the rest the 1M and 1Y cells are filled from changes.json (marketChanges.js).
    if (item.month) setField(row, 'month', item.month);
    if (item.year) setField(row, 'year', item.year);
    // A yield is a daily, monthly or aggregator reading, not a trade: its own date replaces the trade time.
    const time = item.period ? { short: item.period, long: `Yield for ${item.period}; not a live quote` } : quoteTime(item);
    setField(row, 'asof', time.short);
    row.title = time.long;
  });
  const label = marketsLabel(data.updatedAt, now);
  root.querySelectorAll('[data-markets-label]').forEach((el) => { el.textContent = label; });
}

// The server republishes every 5 minutes; checking every 2 keeps the page at most ~7 minutes behind.
const REFRESH_MS = 2 * 60 * 1000;
const listeners = new Set();
let pending = null;
let latest = null;

function fetchMarkets() {
  return fetch(MARKETS_URL, { cache: 'no-cache' })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
    .then(parseMarkets)
    .catch((error) => {
      console.warn('[markets] live figures unavailable, keeping what is on screen:', error);
      return null;
    });
}

// Applies a newer file to the page and hands it to the charts; an unchanged or older file is ignored.
function publish(root, data) {
  if (!data || (latest && data.updatedAt <= latest.updatedAt)) return;
  latest = data;
  applyMarkets(root, data);
  listeners.forEach((listener) => listener(data));
}

/** Calls `listener` with each new file, starting with the current one if it has loaded. Returns an unsubscribe. */
export function onMarkets(listener) {
  listeners.add(listener);
  if (latest) listener(latest);
  return () => listeners.delete(listener);
}

/**
 * Loads the file once per page (both components call this), applies it, and re-checks every two minutes
 * while the tab is visible. Resolves with the first load's data, or null when it failed (the built
 * snapshot then stays on screen).
 */
export function loadLiveMarkets(root = document) {
  if (!pending) {
    pending = fetchMarkets().then((data) => {
      publish(root, data);
      return data;
    });
    setInterval(() => {
      if (document.visibilityState === 'visible') fetchMarkets().then((data) => publish(root, data));
    }, REFRESH_MS);
  }
  return pending;
}
