/**
 * Publishes the Indian government bond yield curve from CCIL to data/bonds.json
 * (https://blogspro.in/data/bonds.json):
 *   { generatedAt, sources: { tenorwise, zcyc },
 *     tenors:  { asOn, gsec: [{ bucket, years, security, yield }], sgs: [...] } | null,
 *     zcyc:    { latest: { date, params, curve: [[years, yield]] }, previous: {...} | null } | null,
 *     history: [{ date, params, y10 }] }   (oldest first, at most HISTORY_DAYS entries)
 * CCIL only shows the latest two curve fits without a sign-in, so `history` is built up here, one fitted
 * curve per business day, and feeds the 10-year yield forecast once it is long enough.
 * Usage: node scripts/publish-home-bonds.js [--out <path>]   (default: data/bonds.json under the cwd)
 * Each part keeps its last good copy when CCIL fails. Network errors, timeouts, 429 and 5xx are retried
 * (3 tries); the log names the real cause (TLS, DNS, timeout, HTTP status, or the title of a page with no table).
 * Exits 1 when neither page could be read.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CCIL_SOURCES, parseTenorwise, parseZcyc, nssYield, zcycCurve } from './lib/home-bonds/ccil.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

const REQUEST_TIMEOUT_MS = 30_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; BlogsProBonds/1.0; +https://blogspro.in/)';
// Liferay (CCIL's portal) and the firewalls in front of it can turn away requests that do not say what they accept.
const REQUEST_HEADERS = Object.freeze({
  'User-Agent': USER_AGENT,
  Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-IN,en;q=0.9',
});
const MAX_TRIES = 3;
const RETRY_DELAY_MS = 5_000;
export const HISTORY_DAYS = 400;
const BENCHMARK_YEARS = 10;

class HttpError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

/**
 * Why a request failed, in words a log reader can act on. Node's fetch reports every network and TLS problem as
 * "fetch failed" and keeps the real reason (ENOTFOUND, ECONNRESET, UND_ERR_CONNECT_TIMEOUT,
 * UNABLE_TO_VERIFY_LEAF_SIGNATURE, ...) on error.cause, so the cause is what gets logged.
 */
export function failureReason(error) {
  const cause = error?.cause;
  const code = cause?.code ?? error?.code;
  const message = cause?.message ?? error?.message ?? String(error);
  return code && !message.includes(code) ? `${code}: ${message}` : message;
}

// A refusal (4xx other than 429) will not change a few seconds later; network errors, timeouts and 5xx may.
const retryable = (error) => !(error instanceof HttpError) || error.status === 429 || error.status >= 500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The page's HTML, trying up to MAX_TRIES times on transient failures. */
async function fetchPage(url, fetchImpl, retryDelayMs) {
  for (let tryNo = 1; ; tryNo += 1) {
    try {
      const res = await fetchImpl(url, { headers: REQUEST_HEADERS, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!res.ok) throw new HttpError(res.status);
      return await res.text();
    } catch (error) {
      if (tryNo >= MAX_TRIES || !retryable(error)) {
        throw new Error(`${failureReason(error)} (after ${tryNo} ${tryNo === 1 ? 'try' : 'tries'})`, { cause: error });
      }
      await sleep(retryDelayMs * tryNo);
    }
  }
}

// The <title> of a page that held no table, so a maintenance or block page shows up in the log as what it is.
const pageTitle = (html) => {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim();
  return title ? ` (page title: "${title.slice(0, 80)}")` : '';
};

/** Fetches one CCIL page and parses it; logs why and returns null when that fails. */
async function readTable(name, url, parse, { fetchImpl, retryDelayMs }) {
  try {
    const html = await fetchPage(url, fetchImpl, retryDelayMs);
    const data = parse(html);
    if (!data) throw new Error(`no data on the page${pageTitle(html)}`);
    return data;
  } catch (error) {
    console.warn(`⚠️ [Bonds] ${name} unavailable: ${error.message}`);
    return null;
  }
}

const fit = (row) => (row ? { date: row.date, params: row.params, curve: zcycCurve(row.params) } : null);
const round4 = (n) => Math.round(n * 10_000) / 10_000;

/** Previous history plus the newly seen fits, one per date (newest copy wins), oldest first, capped. */
export function mergeHistory(previous = [], fits = []) {
  const byDate = new Map(previous.map((h) => [h.date, h]));
  fits.forEach((f) => byDate.set(f.date, { date: f.date, params: f.params, y10: round4(nssYield(f.params, BENCHMARK_YEARS)) }));
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-HISTORY_DAYS);
}

/** Fetches both CCIL pages, merges with the previous file and writes it. Returns { written, fresh, out }. */
export async function publishHomeBonds({ out, fetchImpl = fetch, now = Date.now(), retryDelayMs = RETRY_DELAY_MS }) {
  const previous = readJsonFile(out);
  const options = { fetchImpl, retryDelayMs };
  const [tenors, fits] = await Promise.all([
    readTable('CCIL tenorwise yields', CCIL_SOURCES.tenorwise, parseTenorwise, options),
    readTable('CCIL ZCYC parameters', CCIL_SOURCES.zcyc, (html) => {
      const rows = parseZcyc(html);
      return rows.length ? rows : null;
    }, options),
  ]);
  const fresh = [tenors && 'tenors', fits && 'zcyc'].filter(Boolean);
  if (fresh.length === 0) return { written: false, fresh, out };
  writeJsonAtomically(out, {
    generatedAt: now,
    sources: CCIL_SOURCES,
    tenors: tenors ?? previous?.tenors ?? null,
    zcyc: fits ? { latest: fit(fits[0]), previous: fit(fits[1]) } : previous?.zcyc ?? null,
    history: mergeHistory(previous?.history, fits ?? []),
  });
  return { written: true, fresh, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeBonds({ out: outPath(process.argv, 'data/bonds.json') });
  if (!result.written) {
    console.error(`❌ [Bonds] CCIL did not answer; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Bonds] refreshed ${result.fresh.join(' + ')} -> ${result.out}`);
}
