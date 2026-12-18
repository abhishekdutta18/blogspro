/**
 * Publishes the country 10-year yields to data/markets/rates.json (https://blogspro.in/data/markets/rates.json),
 * same row shape as data/markets.json plus month, year and period (see lib/market-edition/home-rates.js).
 * Sources: official daily feeds (Germany, UK, Japan, Canada), OECD monthly averages (Australia, France, Italy,
 * South Korea, Mexico, South Africa) and worldgovernmentbonds.com through headless Chrome (India, China, Brazil,
 * Indonesia, Turkey). Usage: node scripts/publish-home-rates.js [--out <path>]   (default: data/markets/rates.json)
 * Runs hourly. A country whose source fails keeps its last row; exits 1 when nothing could be read.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchGovernmentYields } from './lib/market-edition/government-yields.js';
import { fetchMonthlyYields } from './lib/market-edition/monthly-yields.js';
import { fetchAggregatorYields } from './lib/market-edition/aggregator-yields.js';
import { buildRatesFile } from './lib/market-edition/home-rates.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

const warn = (what) => (error) => console.warn(`⚠️ [Rates] ${what}: ${error.message}`);

/** Reads the sources, merges with the previous file and writes it. Returns { written, fresh, total, out }. */
export async function publishHomeRates({ out, fetchImpl = fetch, render, now = Date.now() }) {
  const histories = await fetchGovernmentYields({ fetchImpl, now: new Date(now), onError: warn('official feed') });
  const monthly = await fetchMonthlyYields({ fetchImpl, onError: warn('monthly feed') });
  // One browser at a time: the pipeline VPS is small.
  const aggregator = await fetchAggregatorYields({ now: new Date(now), ...(render ? { render } : {}), onError: warn('aggregator') });
  const data = buildRatesFile({ histories, monthly, aggregator }, { previous: readJsonFile(out), now });
  if (data.fresh === 0) return { written: false, fresh: 0, total: data.items.length, out };
  writeJsonAtomically(out, data);
  return { written: true, fresh: data.fresh, total: data.items.length, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeRates({ out: outPath(process.argv, 'data/markets/rates.json') });
  if (!result.written) {
    console.error(`❌ [Rates] No yields read; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Rates] ${result.fresh} fresh, ${result.total} rows -> ${result.out}`);
}
