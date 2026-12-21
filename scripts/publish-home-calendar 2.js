/**
 * Refreshes the dated lists behind the daily brief's calendar from the publishers' own schedules, into
 * data/market-calendar.json (read by lib/market-edition/market-events.js through calendar-store.js):
 *   fomc            Federal Reserve FOMC calendar page (statement day of each meeting)
 *   blsJobs/blsCpi  BLS release schedule feed (Employment Situation, Consumer Price Index)
 * Usage: node scripts/publish-home-calendar.js [--out <path>]   (default: data/market-calendar.json under the cwd)
 * Runs weekly (blogspro-data@calendar.timer). Dates are merged with the previous file, so a page that drops past
 * years never shortens a list. Each source keeps its last good copy when it fails; exits 1 when both fail.
 * NSE holidays are not here: NSE publishes them as a circular, fetched on demand by publish-home-nse-holidays.js.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFomcCalendar, parseBlsSchedule, assertFomcYearComplete } from './lib/market-edition/calendar-sources.js';
import { EVENT_LISTS } from './lib/market-edition/calendar-store.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

export const SOURCES = Object.freeze({
  fomc: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
  bls: 'https://www.bls.gov/schedule/news_release/bls.ics',
});
const USER_AGENT = 'Mozilla/5.0 (compatible; BlogsProCalendar/1.0; +https://blogspro.in/)';
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_BYTES = 5 * 1024 * 1024;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

async function getText(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error(`response larger than ${MAX_BYTES} bytes`);
  return text;
}

/** Runs `task`, logging and returning null on failure, so one source never stops the other. */
async function attempt(name, task) {
  try {
    return await task();
  } catch (error) {
    console.warn(`⚠️ [Calendar] ${name} unavailable: ${error.message}`);
    return null;
  }
}

const fetchFomc = (fetchImpl, now) => attempt('Fed FOMC calendar', async () => {
  const fomc = parseFomcCalendar(await getText(SOURCES.fomc, fetchImpl));
  assertFomcYearComplete(fomc, new Date(now).getUTCFullYear());
  return { fomc: { dates: fomc.dates, coveredThrough: fomc.coveredThrough } };
});

const fetchBls = (fetchImpl) => attempt('BLS release schedule', async () => {
  const bls = parseBlsSchedule(await getText(SOURCES.bls, fetchImpl));
  return { blsJobs: { dates: bls.jobs, coveredThrough: bls.coveredThrough }, blsCpi: { dates: bls.cpi, coveredThrough: bls.coveredThrough } };
});

/** The previous list with the fresh one's dates added and the later coverage; the previous one alone if nothing is fresh. */
function combine(previous, fresh, source, now) {
  if (!fresh) return previous ?? null;
  const kept = Array.isArray(previous?.dates) ? previous.dates.filter((d) => ISO_DATE.test(d)) : [];
  const dates = [...new Set([...kept, ...fresh.dates])].sort();
  const coveredThrough = previous?.coveredThrough > fresh.coveredThrough ? previous.coveredThrough : fresh.coveredThrough;
  return { dates, coveredThrough, source, fetchedAt: now };
}

/** Fetches both schedules, merges them with the previous file and writes it. Returns { written, fresh: [names], out }. */
export async function publishHomeCalendar({ out, fetchImpl = fetch, now = Date.now() }) {
  const previous = readJsonFile(out) ?? {};
  const [fomc, bls] = await Promise.all([fetchFomc(fetchImpl, now), fetchBls(fetchImpl)]);
  const fresh = [fomc && 'fomc', bls && 'bls'].filter(Boolean);
  if (fresh.length === 0) return { written: false, fresh, out };
  const latest = { ...fomc, ...bls };
  const listSource = { fomc: SOURCES.fomc, blsJobs: SOURCES.bls, blsCpi: SOURCES.bls };
  const lists = Object.fromEntries(EVENT_LISTS.map((key) => [key, combine(previous[key], latest[key], listSource[key], now)]));
  writeJsonAtomically(out, { generatedAt: now, ...lists });
  return { written: true, fresh, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeCalendar({ out: outPath(process.argv, 'data/market-calendar.json') });
  if (!result.written) {
    console.error(`❌ [Calendar] Neither the Fed nor the BLS schedule could be read; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Calendar] Fresh: ${result.fresh.join(', ')} -> ${result.out}`);
}
