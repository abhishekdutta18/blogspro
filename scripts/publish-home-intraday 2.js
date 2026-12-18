/**
 * Publishes the stock explorer's intraday data to data/intraday.json, served as https://blogspro.in/data/intraday.json:
 *   { generatedAt, fetchedAt, session: 'YYYY-MM-DD', source,
 *     ranges: { '1H': { stepS, times: [epochMs] }, '1D': {...}, '1W': {...} },
 *     stocks: [{ symbol, series: { '1H': [close | null], '1D': [...], '1W': [...] } }] }
 * Each stock's series line up with that range's `times`. One Wickline request per stock (tf=1m, minute bars
 * for the last ~7 sessions) feeds all three ranges; see lib/home-wickline/intraday.js.
 * Runs only while NSE trades, apart from the first run when there is no file yet.
 * Usage: node scripts/publish-home-intraday.js [--out <path>]   (default: data/intraday.json under the cwd)
 * Needs WICKLINE_URL (and WICKLINE_TOKEN unless the URL bypasses the sign-in proxy); see lib/home-wickline/client.js.
 * A stock whose bars fail is left out. Exits 1 when the universe or every stock failed.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickUniverse, alignCloses, DEFAULT_UNIVERSE_SIZE } from './lib/home-wickline/stocks.js';
import { intradayFromBars, INTRADAY_RANGES } from './lib/home-wickline/intraday.js';
import { wicklineConfig, wicklineGet } from './lib/home-wickline/client.js';
import { ENDPOINTS } from './publish-home-wickline.js';
import { isTrading } from './publish-home-movers.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

const SOURCE = 'https://wickline.blogspro.in/';
/** Minute-bar responses are ~350 KB; a few at a time keeps Wickline (and its Yahoo access) responsive. */
const CHART_CONCURRENCY = 3;

export const minuteBarsPath = (symbol) => `/api/yahoo/chart?symbol=${encodeURIComponent(`${symbol}.NS`)}&tf=1m`;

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
    console.warn(`⚠️ [Intraday] heatmap unavailable: ${error.message}`);
    return null;
  }
}

/** [symbol, { session, 1H, 1D, 1W }] for each stock whose minute bars answered. */
async function fetchIntraday(symbols, { config, fetchImpl }) {
  const results = await mapWithLimit(symbols, CHART_CONCURRENCY, async (symbol) => {
    try {
      const intraday = intradayFromBars((await wicklineGet(config, minuteBarsPath(symbol), fetchImpl))?.bars);
      if (!intraday) throw new Error('no minute bars');
      return [symbol, intraday];
    } catch (error) {
      console.warn(`⚠️ [Intraday] ${symbol} unavailable: ${error.message}`);
      return null;
    }
  });
  return results.filter(Boolean);
}

/**
 * Only stocks on the latest session count: one still showing yesterday (no trades yet, or a halt) would
 * otherwise put two days on one axis. The 1W range is kept for them, as it spans sessions anyway.
 */
function buildFile(fetched, now) {
  const session = fetched.map(([, d]) => d.session).sort().at(-1);
  const ranges = {};
  const series = new Map(fetched.map(([symbol]) => [symbol, {}]));
  for (const [range, { lastMinutes }] of Object.entries(INTRADAY_RANGES)) {
    const intraday = fetched.filter(([, d]) => range === '1W' || d.session === session);
    const { dates, closes } = alignCloses(new Map(intraday.map(([symbol, d]) => [symbol, d[range]])), lastMinutes ?? Infinity);
    ranges[range] = { stepS: INTRADAY_RANGES[range].stepS, times: dates };
    for (const [symbol] of fetched) series.get(symbol)[range] = closes.get(symbol) ?? dates.map(() => null);
  }
  return {
    generatedAt: now, fetchedAt: now, session, source: SOURCE, ranges,
    stocks: fetched.map(([symbol]) => ({ symbol, series: series.get(symbol) })),
  };
}

/** Fetches minute bars for the universe and writes the file. Returns { written, reason?, out }. */
export async function publishHomeIntraday({ out, config = wicklineConfig(), fetchImpl = fetch, now = Date.now(), size = DEFAULT_UNIVERSE_SIZE }) {
  if (!config) throw new Error('WICKLINE_URL is not set');
  if (!isTrading('IN', now) && readJsonFile(out)) return { written: false, reason: 'market shut', out };
  const universe = await fetchUniverse(config, fetchImpl, size);
  if (!universe) return { written: false, reason: 'no universe', out };
  const fetched = await fetchIntraday(universe.map((s) => s.symbol), { config, fetchImpl });
  if (fetched.length === 0) return { written: false, reason: 'no minute bars', out };
  writeJsonAtomically(out, buildFile(fetched, now));
  return { written: true, stocks: fetched.length, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeIntraday({ out: outPath(process.argv, 'data/intraday.json') });
  if (result.reason === 'market shut') {
    console.log(`💤 [Intraday] NSE is shut; ${result.out} kept.`);
  } else if (!result.written) {
    console.error(`❌ [Intraday] ${result.reason}; ${result.out} left as it was.`);
    process.exit(1);
  } else {
    console.log(`✅ [Intraday] ${result.stocks} stocks -> ${result.out}`);
  }
}
