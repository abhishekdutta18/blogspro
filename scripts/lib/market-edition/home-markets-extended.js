/**
 * Building blocks of the 15-minute extended markets job (scripts/publish-home-markets-extended.js):
 * batched Yahoo requests, so some 100 instruments never hit it at once, and the per-group file, which keeps
 * the core file's row shape and adds `fetchedAt` (when Yahoo last answered for that row) so the schedule can
 * tell an idle market from one that has not been fetched for a day.
 */
import { fetchQuotes } from './market-data.js';
import { buildHomeMarkets } from './home-markets.js';

export const DEFAULT_CONCURRENCY = 6;
export const DEFAULT_PAUSE_MS = 400;

const sleep = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

/** fetchQuotes in order, `concurrency` requests at a time with `pauseMs` between batches. */
export async function fetchQuotesInBatches(instruments, { concurrency = DEFAULT_CONCURRENCY, pauseMs = DEFAULT_PAUSE_MS, ...options } = {}) {
  const quotes = [];
  for (let start = 0; start < instruments.length; start += concurrency) {
    if (start > 0) await sleep(pauseMs);
    quotes.push(...await fetchQuotes(instruments.slice(start, start + concurrency), options));
  }
  return quotes;
}

/**
 * A group's file for this run. `quotes[i]` belongs to `instruments[i]`: a quote with ok:true is a fresh row,
 * anything else (failed, or not fetched because its market is shut) keeps the previous row untouched.
 */
export function buildExtendedFile(instruments, quotes, { previous = null, now = Date.now() } = {}) {
  const file = buildHomeMarkets(instruments, instruments.map((_, i) => quotes[i] ?? { ok: false }), { previous, now });
  const fetched = new Set(instruments.filter((_, i) => quotes[i]?.ok).map((i) => i.symbol));
  const before = new Map((Array.isArray(previous?.items) ? previous.items : []).map((item) => [item.symbol, item.fetchedAt]));
  return {
    ...file,
    items: file.items.map((item) => ({ ...item, fetchedAt: fetched.has(item.symbol) ? now : (before.get(item.symbol) ?? null) })),
  };
}
