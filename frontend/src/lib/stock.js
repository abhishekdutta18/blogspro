/**
 * Logic of the stock chart page (pages/stock.astro) that needs no DOM: the URL, the chart theme,
 * the workspace shell's options, the history route, and what to say when there is nothing to draw.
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

const NAMESPACE = 'nse';
const SHELL_TIMEFRAMES = Object.freeze(['5', '30', 'D', 'W']);
const RANGE_OF_TIMEFRAME = Object.freeze({ 5: '1D', 30: '1M', D: '1Y', W: '5Y' });
/**
 * Options for Vela's workspace shell. The alerts bell is left out because nothing raises an alert
 * here. The bottom bar stays on because Vela's phone toolbar comes with it; the page hides the
 * desktop one, whose range chips ask for timeframes the site does not serve.
 */
export function workspaceOptions({ query, provider, storage, theme }) {
  return {
    symbol: `${NAMESPACE}:${query.symbol}`,
    timeframe: TIMEFRAMES[query.range],
    providers: { [NAMESPACE]: () => provider },
    timeframes: [...SHELL_TIMEFRAMES],
    layout: '1',
    live: true, // Vela asks a provider for updates only then; ours polls every 60 s
    bottombar: true,
    sidebar: true,
    topbar: {
      left: ['symbol', 'compare', 'timeframes', 'style', 'layout', 'indicators', 'undo-redo'],
      right: ['panels', 'screenshot', 'fullscreen'],
    },
    persist: 'blogspro-chart',
    storage,
    theme,
    timezone: 'Asia/Kolkata',
    drawings: { clearOnSymbolChange: true },
  };
}

/** The range to mark for a chart's timeframe: `current` when it uses it, else the usual one. */
export function rangeFor(timeframe, current) {
  const plain = timeframe.replace(/^1(?=[DW]$)/, '');
  if (TIMEFRAMES[current] === plain) return current;
  return RANGE_OF_TIMEFRAME[plain] ?? current;
}

/** Vela's name for the part of a range's candles to show; 1D and 5Y show everything loaded. */
export function rangePreset(range) {
  return ['1M', '6M', '1Y'].includes(range) ? range : 'ALL';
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

/**
 * @param {{status?: number, candles?: unknown[]}} outcome candles after a good reply, else the status
 * @returns {string|null} what to show in place of the chart, or null to draw it
 */
export function stateMessage({ status, candles }) {
  if (candles) return candles.length ? null : 'No candles for this range';
  return status === 400 ? 'Symbol not found' : 'Chart unavailable';
}
