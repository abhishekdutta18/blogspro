/**
 * Publishes the homepage's Wickline data to data/wickline.json, served as https://blogspro.in/data/wickline.json:
 *   { generatedAt,
 *     heatmap:  { fetchedAt, source, market, name, currency, updated, breadth: { advancers, decliners, unchanged },
 *                 sectors: [{ name, cap, change, count, stocks: [{ symbol, name, price, change, cap }] }] },
 *     calendar: { fetchedAt, source, events: [{ time, country, name, period, tier, actual, forecast, prior, isTimeConfirmed }] } }
 * Usage: node scripts/publish-home-wickline.js [--out <path>]   (default: data/wickline.json under the cwd)
 * Needs WICKLINE_URL (and WICKLINE_TOKEN unless the URL bypasses the sign-in proxy); see lib/home-wickline/client.js.
 * Each section keeps its last good copy when its endpoint fails. Exits 1 when nothing answered.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shapeHeatmap } from './lib/home-wickline/heatmap.js';
import { shapeCalendar } from './lib/home-wickline/calendar.js';
import { wicklineConfig, wicklineGet } from './lib/home-wickline/client.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

export const ENDPOINTS = Object.freeze({ heatmap: '/api/heatmap?market=IN', calendar: '/api/calendar' });
const SOURCE = 'https://wickline.blogspro.in/';

/** Runs `task`, logging and returning null on failure, so one endpoint never stops the other. */
async function attempt(name, task) {
  try {
    return await task();
  } catch (error) {
    console.warn(`⚠️ [Wickline] ${name} unavailable: ${error.message}`);
    return null;
  }
}

function fetchHeatmap(config, fetchImpl, now) {
  return attempt('heatmap', async () => {
    const heatmap = shapeHeatmap(await wicklineGet(config, ENDPOINTS.heatmap, fetchImpl));
    if (!heatmap) throw new Error('no usable rows');
    return { fetchedAt: now, source: SOURCE, ...heatmap };
  });
}

function fetchCalendar(config, fetchImpl, now) {
  return attempt('calendar', async () => {
    const json = await wicklineGet(config, ENDPOINTS.calendar, fetchImpl);
    if (!Array.isArray(json?.econ)) throw new Error('unexpected calendar format');
    return { fetchedAt: now, source: SOURCE, events: shapeCalendar(json, { now }) };
  });
}

/** Fetches both endpoints, merges with the previous file and writes it. Returns { written, fresh: [names], out }. */
export async function publishHomeWickline({ out, config = wicklineConfig(), fetchImpl = fetch, now = Date.now() }) {
  if (!config) throw new Error('WICKLINE_URL is not set');
  const previous = readJsonFile(out);
  const [heatmap, calendar] = await Promise.all([fetchHeatmap(config, fetchImpl, now), fetchCalendar(config, fetchImpl, now)]);
  const fresh = [heatmap && 'heatmap', calendar && 'calendar'].filter(Boolean);
  if (fresh.length === 0) return { written: false, fresh, out };
  writeJsonAtomically(out, {
    generatedAt: now,
    heatmap: heatmap ?? previous?.heatmap ?? null,
    calendar: calendar ?? previous?.calendar ?? null,
  });
  return { written: true, fresh, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeWickline({ out: outPath(process.argv, 'data/wickline.json') });
  if (!result.written) {
    console.error(`❌ [Wickline] No endpoint answered; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Wickline] Fresh: ${result.fresh.join(', ')} -> ${result.out}`);
}
