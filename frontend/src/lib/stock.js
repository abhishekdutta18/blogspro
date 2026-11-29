/**
 * Logic of the stock chart page (pages/stock.astro) that needs no DOM: the URL, the chart theme,
 * the two site routes it reads, and what to say when there is nothing to draw.
 */

import { staleLabel } from '../../../js/market-api.js';

export const RANGES = Object.freeze(['1D', '1M', '6M', '1Y', '5Y']);

/** Vela's spelling of each range's candle size: minutes, day, week. */
export const TIMEFRAMES = Object.freeze({ '1D': '5', '1M': '30', '6M': 'D', '1Y': 'D', '5Y': 'W' });

const DEFAULT_SYMBOL = 'RELIANCE';
const DEFAULT_RANGE = '6M';
const SYMBOL_SHAPE = /^[A-Z0-9&_.-]{1,30}$/;

/** @returns {{symbol: string|null, range: string}} symbol is null when it cannot be a real one */
export function parseQuery(search) {
  const params = new URLSearchParams(search);
  const asked = (params.get('symbol') || DEFAULT_SYMBOL).trim().toUpperCase();
  const range = params.get('range');
  return {
    symbol: SYMBOL_SHAPE.test(asked) ? asked : null,
    range: RANGES.includes(range) ? range : DEFAULT_RANGE,
  };
}

/** @param {{symbol: string, range: string}} query */
export function toQuery({ symbol, range }) {
  return `?${new URLSearchParams({ symbol, range })}`;
}

/**
 * A Vela theme from the site's CSS tokens.
 * @param {{paper: string, ink: string, rule: string, accent: string, up: string, down: string, font: string}} tokens
 */
export function chartTheme(tokens) {
  const { paper, ink, rule, accent, up, down, font } = Object.fromEntries(
    Object.entries(tokens).map(([name, value]) => [name, value.trim()]),
  );
  return {
    background: paper, textColor: ink, gridColor: rule, borderColor: rule,
    upColor: up, downColor: down, fontFamily: font, ui: { accent },
  };
}

const IST_OFFSET_MS = 5.5 * 60 * 60_000;
const DATED = new Set(['D', 'W']);

/**
 * API candles as Vela bars. Vela reads a daily or weekly bar as a date at 00:00 UTC, while Upstox
 * stamps it at midnight IST (the evening before in UTC), so those move to their IST date.
 */
export function toBars(candles, range) {
  const dated = DATED.has(TIMEFRAMES[range]);
  return candles.map(({ volume, time, ...prices }) => ({
    ...prices,
    time: dated ? Date.parse(`${new Date(time + IST_OFFSET_MS).toISOString().slice(0, 10)}T00:00:00Z`) : time,
    ...(Number.isFinite(volume) ? { volume } : {}),
  }));
}

/** Renderer settings: exchange time, and no countdown because these candles are not live. */
export const CHART_SETTINGS = Object.freeze({ timezone: 'Asia/Kolkata', countdown: false });

/** Vela's constructor options. The page shows candles only, so the drawing toolbar is off. */
export function chartOptions(candles, range, theme) {
  return { data: toBars(candles, range), timeframe: TIMEFRAMES[range], theme, drawings: false };
}

const CANDLE_FIELDS = ['time', 'open', 'high', 'low', 'close', 'volume'];

/** @returns {boolean} true when a refresh brought nothing new, so the chart can be left alone */
export function sameCandles(before, after) {
  return Boolean(before) && before.length === after.length
    && before.every((candle, i) => CANDLE_FIELDS.every((field) => candle[field] === after[i][field]));
}

/**
 * The range to show after new candles arrive: a view that reaches the newest candle moves on with
 * it at the same zoom, with one candle of room on its right; a view scrolled into history stays put.
 * @param {{from: number, to: number}|null} view @param {number} oldLast @param {number} newLast
 * @param {number} [room] the time one candle takes
 */
export function followView(view, oldLast, newLast, room = 0) {
  if (!view) return undefined;
  if (view.to < oldLast) return view;
  return { from: view.from + (newLast - oldLast), to: newLast + room };
}

/** @param {{failed?: boolean, meta?: {asOf: string, stale: boolean}}} outcome of the price request */
export function priceNote({ failed, meta }) {
  return `Price: ${failed ? 'Stale · the last refresh failed' : staleLabel(meta)}`;
}

/** Wraps promises so that only the newest one ever settles; replies to older requests are ignored. */
export function createLatest() {
  let newest = 0;
  return (promise) => {
    const mine = ++newest;
    return new Promise((resolve, reject) => {
      promise.then(
        (value) => { if (mine === newest) resolve(value); },
        (error) => { if (mine === newest) reject(error); },
      );
    });
  };
}

async function read(path, fetchImpl) {
  const response = await fetchImpl(`/api/market/${path}`);
  const body = await response.json();
  if (!body.success) throw Object.assign(new Error(body.error || 'Request failed'), { status: response.status });
  return body;
}

const browserFetch = (...args) => fetch(...args);

export function fetchHistory(symbol, range, fetchImpl = browserFetch) {
  return read(`history?${new URLSearchParams({ symbol, range })}`, fetchImpl);
}

export async function searchSymbols(q, fetchImpl = browserFetch) {
  return (await read(`search?${new URLSearchParams({ q })}`, fetchImpl)).data.results;
}

/**
 * @param {{status?: number, candles?: unknown[]}} outcome candles after a good reply, else the status
 * @returns {string|null} what to show in place of the chart, or null to draw it
 */
export function stateMessage({ status, candles }) {
  if (candles) return candles.length ? null : 'No candles for this range';
  return status === 400 ? 'Symbol not found' : 'Chart unavailable';
}
