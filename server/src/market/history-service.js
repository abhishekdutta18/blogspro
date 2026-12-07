/**
 * history-service.js — candle history, cached per symbol and range. History costs one upstream
 * call per entry, so every call is counted against a shared budget.
 */
import { createCache } from './cache.js';
import { loadCandles } from './history.js';
import { log } from '../http.js';

const LIVE_TTL_MS = 60_000;
const PAST_TTL_MS = 60 * 60_000;
const RETRY_MS = 60_000;
const IST_OFFSET_MS = 5.5 * 60 * 60_000;

/**
 * @param {{client: ReturnType<import('./upstox.js').createUpstoxClient>,
 *   budget: ReturnType<import('./budget.js').createBudget>, now?: () => number, maxEntries?: number}} options
 */
export function createHistoryService({ client, budget, now = () => Date.now(), maxEntries = 500 }) {
  const entries = new Map(); // "symbol|range" -> cache, least recently used first

  function cacheFor(id, range) {
    const cache = entries.get(id)
      ?? createCache({ ttlMs: range === '1D' ? LIVE_TTL_MS : PAST_TTL_MS, retryMs: RETRY_MS, now });
    entries.delete(id);
    entries.set(id, cache);
    if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    return cache;
  }

  async function load(instrument, range, isPriority) {
    let refused = false;
    const take = () => {
      if (budget.take(isPriority)) return;
      refused = true;
      throw new Error('The upstream call budget is spent');
    };
    const today = new Date(now() + IST_OFFSET_MS).toISOString().slice(0, 10);
    try {
      return await loadCandles({ client, take, key: instrument.key, range, today });
    } catch (error) {
      if (error.retryAfterMs) budget.pause(error.retryAfterMs);
      if (!refused) log('error', 'Market history refresh failed', { detail: error.message });
      throw error;
    }
  }

  return {
    /**
     * @param {{symbol: string, key: string, name: string, kind: string}} instrument
     * @param {string} range one of RANGES
     * @param {boolean} isPriority may use the reserved part of the budget
     */
    async history(instrument, range, isPriority) {
      const cache = cacheFor(`${instrument.symbol}|${range}`, range);
      const { value, asOf, stale } = await cache.get(() => load(instrument, range, isPriority));
      const { symbol, name, kind } = instrument;
      return { data: { symbol, name, kind, range, candles: value }, asOf, stale };
    }
  };
}
