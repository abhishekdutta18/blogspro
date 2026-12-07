/**
 * Publishes the homepage stock explorer's data to data/stocks.json, served as https://blogspro.in/data/stocks.json:
 *   { generatedAt, fetchedAt, historyFetchedAt, source, dates: ['YYYY-MM-DD'],
 *     stocks: [{ symbol, name, sector, price, change, cap, returns: { w1, m1, m3, y1 }, closes: [close | null] }] }
 * `closes` lines up with `dates`. Quotes refresh every run. Wickline's chart endpoint always returns a stock's
 * full history (~1 MB each), so closes are refetched for everyone only once HISTORY_REFRESH_MS has passed;
 * in between, only stocks new to the universe are fetched.
 * Usage: node scripts/publish-home-stocks.js [--out <path>]   (default: data/stocks.json under the cwd)
 * Needs WICKLINE_URL (and WICKLINE_TOKEN unless the URL bypasses the sign-in proxy); see lib/home-wickline/client.js.
 * A stock whose chart fails keeps its previous closes. Exits 1 when the heatmap (the universe) did not answer.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  pickUniverse, closesFromBars, alignCloses, seriesFromSnapshot, isHistoryFresh, DEFAULT_UNIVERSE_SIZE, DEFAULT_SESSIONS,
} from './lib/home-wickline/stocks.js';
import { wicklineConfig, wicklineGet } from './lib/home-wickline/client.js';
import { ENDPOINTS } from './publish-home-wickline.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

const SOURCE = 'https://wickline.blogspro.in/';
/** Chart responses are large and slow when cold; a few at a time keeps Wickline responsive. */
const CHART_CONCURRENCY = 3;

export const chartPath = (symbol) => `/api/yahoo/chart?symbol=${encodeURIComponent(`${symbol}.NS`)}&interval=1d`;

/** Runs `worker` over `items` with at most `limit` in flight; results keep the input order. */
async function mapWithLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

async function fetchUniverse(config, fetchImpl, size) {
  try {
    const universe = pickUniverse(await wicklineGet(config, ENDPOINTS.heatmap, fetchImpl), size);
    if (universe.length === 0) throw new Error('no usable rows');
    return universe;
  } catch (error) {
    console.warn(`⚠️ [Stocks] heatmap unavailable: ${error.message}`);
    return null;
  }
}

/** [symbol, series] for each symbol whose chart answered; failures are logged and left out. */
async function fetchHistories(symbols, { config, fetchImpl, sessions }) {
  const results = await mapWithLimit(symbols, CHART_CONCURRENCY, async (symbol) => {
    try {
      const json = await wicklineGet(config, chartPath(symbol), fetchImpl);
      if (!Array.isArray(json?.bars)) throw new Error('unexpected chart format');
      const series = closesFromBars(json.bars, sessions);
      if (series.length === 0) throw new Error('no closes');
      return [symbol, series];
    } catch (error) {
      console.warn(`⚠️ [Stocks] ${symbol} history unavailable: ${error.message}`);
      return null;
    }
  });
  return new Map(results.filter(Boolean));
}

/** Fetches quotes and (when due) closes, merges with the previous file and writes it. Returns { written, fetched, out }. */
export async function publishHomeStocks({
  out, config = wicklineConfig(), fetchImpl = fetch, now = Date.now(), size = DEFAULT_UNIVERSE_SIZE, sessions = DEFAULT_SESSIONS,
}) {
  if (!config) throw new Error('WICKLINE_URL is not set');
  const universe = await fetchUniverse(config, fetchImpl, size);
  if (!universe) return { written: false, fetched: 0, out };

  const previous = readJsonFile(out);
  const isFresh = isHistoryFresh(previous, now);
  const kept = seriesFromSnapshot(previous);
  const due = universe.map((s) => s.symbol).filter((symbol) => !isFresh || !kept.has(symbol));
  const fetched = await fetchHistories(due, { config, fetchImpl, sessions });

  const series = new Map(universe.map((s) => [s.symbol, fetched.get(s.symbol) ?? kept.get(s.symbol) ?? []]));
  const { dates, closes } = alignCloses(series, sessions);
  const isFullRefresh = !isFresh && fetched.size > 0;
  writeJsonAtomically(out, {
    generatedAt: now,
    fetchedAt: now,
    historyFetchedAt: isFullRefresh ? now : previous?.historyFetchedAt ?? null,
    source: SOURCE,
    dates,
    stocks: universe.map((stock) => ({ ...stock, closes: closes.get(stock.symbol) })),
  });
  return { written: true, fetched: fetched.size, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeStocks({ out: outPath(process.argv, 'data/stocks.json') });
  if (!result.written) {
    console.error(`❌ [Stocks] Wickline heatmap did not answer; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Stocks] Quotes refreshed, ${result.fetched} histories fetched -> ${result.out}`);
}
