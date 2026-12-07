/**
 * A Vela data provider over the site's own routes: candles from /api/market/history, the symbol
 * list from /symbols.json, and a shared 60 s poll in place of a live stream.
 */

import { fetchHistory, toBars } from './stock.js';

export const POLL_MS = 60_000;

/** Vela's timeframe spellings, each with the site range that serves it. */
const RANGE_OF = Object.freeze({ 5: '1D', 30: '1M', D: '1Y', '1D': '1Y', W: '5Y', '1W': '5Y' });
const TIMEFRAME_INFO = Object.freeze({ finest: '5', default: 'D', list: Object.freeze(['5', '30', 'D', 'W']) });

const every = (fn, ms) => {
  const timer = setInterval(fn, ms);
  return () => clearInterval(timer);
};

/**
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   UnavailableError: new (details: {reason: string, finest: string, default: string}) => Error,
 *   onStatus?: (status: {symbol: string, timeframe: string, meta?: object, failed?: true, status?: number}) => void,
 *   isHidden?: () => boolean,
 *   schedule?: (fn: () => void, ms: number) => () => void,
 * }} options `onStatus` hears the outcome of every history request.
 */
export function createProvider({
  fetchImpl = (...args) => fetch(...args), UnavailableError, onStatus = () => {}, isHidden = () => false, schedule = every,
}) {
  const polls = new Map(); // "ticker|timeframe" -> its listeners, timer and last delivered time
  const newest = new Map(); // "ticker|timeframe" -> newest bar time a load has returned
  const unloaded = new Set(); // keys whose latest load failed, leaving that chart empty
  let list = null;

  async function load(symbol, timeframe) {
    if (!Object.hasOwn(RANGE_OF, timeframe)) {
      throw new UnavailableError({ reason: 'timeframe', finest: TIMEFRAME_INFO.finest, default: TIMEFRAME_INFO.default });
    }
    const range = RANGE_OF[timeframe];
    try {
      const body = await fetchHistory(symbol, range, fetchImpl);
      onStatus({ symbol, timeframe, meta: body.meta });
      return toBars(body.data.candles, range);
    } catch (error) {
      onStatus({ symbol, timeframe, failed: true, status: error.status });
      throw error;
    }
  }

  async function readList() {
    const response = await fetchImpl('/symbols.json');
    if (!response.ok) throw new Error(`Symbol list failed: ${response.status}`);
    return (await response.json()).map(({ symbol, name, kind }) => ({ ticker: symbol, description: name, type: kind }));
  }

  function listSymbols() {
    list ??= readList().catch((error) => { list = null; throw error; });
    return list;
  }

  const find = async (symbol) => (await listSymbols()).find(({ ticker }) => ticker === symbol);

  async function tick(key) {
    const poll = polls.get(key);
    if (!poll || poll.busy || isHidden()) return;
    poll.busy = true;
    let bars;
    try {
      bars = await load(poll.symbol, poll.timeframe);
    } catch {
      return; // onStatus has reported it; the next tick tries again
    } finally {
      poll.busy = false;
    }
    if (polls.get(key) !== poll || !bars.length) return;
    const fresh = poll.last === null ? bars.slice(-1) : bars.filter((bar) => bar.time >= poll.last);
    poll.last = bars.at(-1).time;
    poll.listeners.forEach((listener) => {
      // An empty chart needs the whole series, or it would draw only the newest candle.
      (poll.empty.delete(listener) ? bars : fresh).forEach(listener);
    });
  }

  return {
    listSymbols,
    find,

    async getSymbolInfo(ticker) {
      const entry = await find(ticker);
      return { ticker, timezone: 'Asia/Kolkata', timeframes: TIMEFRAME_INFO, volume: entry?.type !== 'index' };
    },

    async getBars(ticker, timeframe, { from = -Infinity, to = Infinity, limit } = {}) {
      const key = `${ticker}|${timeframe}`;
      const bars = await load(ticker, timeframe).catch((error) => {
        unloaded.add(key);
        throw error;
      });
      unloaded.delete(key);
      if (bars.length) newest.set(key, bars.at(-1).time);
      const window = bars.filter((bar) => bar.time >= from && bar.time <= to);
      return limit ? window.slice(-limit) : window;
    },

    subscribe(ticker, timeframe, onBar) {
      const key = `${ticker}|${timeframe}`;
      let poll = polls.get(key);
      if (!poll) {
        poll = {
          symbol: ticker, timeframe, listeners: new Set(), empty: new Set(), last: newest.get(key) ?? null, busy: false,
        };
        poll.cancel = schedule(() => tick(key), POLL_MS);
        polls.set(key, poll);
      }
      // A wrapper, so the same callback subscribed twice is two listeners.
      const listener = (bar) => onBar(bar);
      poll.listeners.add(listener);
      if (unloaded.has(key)) poll.empty.add(listener);
      return () => {
        poll.listeners.delete(listener);
        poll.empty.delete(listener);
        if (poll.listeners.size || polls.get(key) !== poll) return;
        poll.cancel();
        polls.delete(key);
      };
    },

    /** Polls every subscription now, for a tab that has just become visible. */
    refresh() {
      polls.forEach((_, key) => tick(key));
    },
  };
}
