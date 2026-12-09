/**
 * Reads NSE "Trading holidays for the calendar year" circulars and saves their weekday closures to
 * data/nse-holidays.json, which market-holidays.js merges into the daily report's trading-day check and calendar.
 * Usage:
 *   node scripts/publish-home-nse-holidays.js            (watch: blogspro-data@nse-holidays.timer, every 30 min)
 *     Works out which years are missing (the current one, and next year from October). With none missing it makes
 *     no request. Otherwise it reads NSE's circulars RSS feed once and loads any holiday circular listed for a
 *     missing year. The feed only holds the latest ~20 circulars, so it is polled while a year is missing.
 *   node scripts/publish-home-nse-holidays.js --circular https://nsearchives.nseindia.com/content/circulars/FAOP71777.pdf
 *   node scripts/publish-home-nse-holidays.js --file ./FAOP71777.pdf [--circular <its link>]   (a PDF downloaded by hand)
 *   [--out <path>]   (default: data/nse-holidays.json under the cwd)
 * Wrapped by `run-data.sh nse-holidays [<url>]` and the "NSE holiday circular" GitHub Actions workflow (the manual
 * path, for a circular that left the feed before the watch saw it). Only NSE's archive host is contacted
 * (www.nseindia.com's live APIs refuse the VPS). The text comes from `pdftotext -layout` (poppler-utils). Each row's weekday is checked against its date, and
 * nothing is written unless the whole table reads cleanly. Other years in the file are kept.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseNseHolidayCircular, findHolidayCirculars, isArchiveCircularUrl } from './lib/market-edition/calendar-sources.js';
import { NSE_HOLIDAYS } from './lib/market-edition/market-holidays.js';
import { ARCHIVE_REQUEST } from './lib/market-edition/nse-internals.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

export { isArchiveCircularUrl };
const ARCHIVE_HOST = 'nsearchives.nseindia.com';
export const CIRCULARS_FEED = `https://${ARCHIVE_HOST}/content/RSS/Circulars.xml`;
const MAX_FEED_BYTES = 1024 * 1024;
/** NSE issues next year's circular in December; looking from October leaves room for an early one. */
const NEXT_YEAR_FROM_MONTH = 10;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const PDF_MAGIC = '%PDF';
/** Recorded as the source when a hand-downloaded PDF is given without its link. */
const HOLIDAYS_PAGE = 'https://www.nseindia.com/resources/exchange-communication-holidays';
const IST_YEAR = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric' });
const IST_MONTH = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', month: 'numeric' });

/** The circular PDF's bytes: one request, no redirects, size-capped and checked to really be a PDF. */
async function downloadCircular(url, fetchImpl) {
  const res = await fetchImpl(url, {
    headers: { ...ARCHIVE_REQUEST.headers, Accept: 'application/pdf,*/*' },
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`NSE archive answered HTTP ${res.status} for ${url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_PDF_BYTES) throw new Error(`circular is larger than ${MAX_PDF_BYTES} bytes`);
  if (bytes.subarray(0, PDF_MAGIC.length).toString('latin1') !== PDF_MAGIC) throw new Error(`${url} did not return a PDF`);
  return bytes;
}

/** Text of a PDF via `pdftotext -layout`, run on a private temp copy. */
export async function pdfToText(bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nse-circular-'));
  const file = path.join(dir, 'circular.pdf');
  try {
    fs.writeFileSync(file, bytes);
    const { stdout } = await promisify(execFile)('pdftotext', ['-layout', file, '-'], { maxBuffer: MAX_PDF_BYTES, timeout: REQUEST_TIMEOUT_MS });
    return stdout;
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('pdftotext is not installed (sudo apt-get install -y poppler-utils)');
    throw error;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Reads the circular at `circularUrl` (or the PDF at `pdfFile`) and stores its year in `out`.
 * Returns { year, count, circular, out }; throws without writing when anything does not check out.
 */
export async function publishNseHolidays({ out, circularUrl = null, pdfFile = null, fetchImpl = fetch, extractText = pdfToText, now = Date.now() }) {
  if ((circularUrl || !pdfFile) && !isArchiveCircularUrl(circularUrl)) {
    throw new Error(`not an NSE archive circular PDF: ${circularUrl} (expected https://${ARCHIVE_HOST}/content/circulars/<ref>.pdf)`);
  }
  const bytes = pdfFile ? fs.readFileSync(pdfFile) : await downloadCircular(circularUrl, fetchImpl);
  const parsed = parseNseHolidayCircular(await extractText(bytes));
  const currentYear = Number(IST_YEAR.format(new Date(now)));
  if (parsed.year < currentYear) throw new Error(`the circular is for ${parsed.year}; ${parsed.year} is in the past`);

  const previous = readJsonFile(out);
  const years = previous?.years && typeof previous.years === 'object' ? previous.years : {};
  const source = circularUrl ?? HOLIDAYS_PAGE;
  const entry = { source, circular: parsed.circular, fetchedAt: now, holidays: parsed.holidays };
  writeJsonAtomically(out, { generatedAt: now, years: { ...years, [parsed.year]: entry } });
  return { year: parsed.year, count: parsed.holidays.length, circular: parsed.circular, out };
}

/** Years still without a holiday list: the current IST year, and from October the next one. */
export function yearsToFind(now, knownYears) {
  const year = Number(IST_YEAR.format(new Date(now)));
  const candidates = Number(IST_MONTH.format(new Date(now))) >= NEXT_YEAR_FROM_MONTH ? [year, year + 1] : [year];
  const known = new Set(knownYears.map(String));
  return candidates.filter((y) => !known.has(String(y)));
}

async function readFeed(fetchImpl) {
  const res = await fetchImpl(CIRCULARS_FEED, { ...ARCHIVE_REQUEST, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`NSE circulars feed answered HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_FEED_BYTES) throw new Error('NSE circulars feed is unexpectedly large');
  return text;
}

/**
 * The watch: loads the holiday circular for any missing year that NSE's feed lists.
 * Returns { status: 'up-to-date' | 'not-yet' | 'loaded', wanted, loaded }. `knownYears` defaults to the years
 * market-holidays.js already has plus those in `out`.
 */
export async function discoverNseHolidays({ out, fetchImpl = fetch, extractText = pdfToText, now = Date.now(), knownYears = null }) {
  const known = knownYears ?? [...Object.keys(NSE_HOLIDAYS), ...Object.keys(readJsonFile(out)?.years ?? {})];
  const wanted = yearsToFind(now, known);
  if (wanted.length === 0) return { status: 'up-to-date', wanted, loaded: [] };
  const listed = findHolidayCirculars(await readFeed(fetchImpl)).filter((c) => wanted.includes(c.year));
  const firstPerYear = [...new Map(listed.map((c) => [c.year, c])).values()];
  const loaded = [];
  for (const circular of firstPerYear) {
    loaded.push(await publishNseHolidays({ out, circularUrl: circular.url, fetchImpl, extractText, now }));
  }
  return { status: loaded.length ? 'loaded' : 'not-yet', wanted, loaded };
}

const argValue = (argv, flag) => {
  const at = argv.indexOf(flag);
  return at > -1 ? argv[at + 1] ?? null : null;
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const report = (r) => console.log(`✅ [NSE holidays] ${r.year}: ${r.count} weekday closures from ${r.circular ?? 'the circular'} -> ${r.out}`);

if (isMain) {
  const out = outPath(process.argv, 'data/nse-holidays.json');
  const circularUrl = argValue(process.argv, '--circular');
  const pdfFile = argValue(process.argv, '--file');
  try {
    if (circularUrl || pdfFile) {
      report(await publishNseHolidays({ out, circularUrl, pdfFile }));
    } else {
      const result = await discoverNseHolidays({ out });
      if (result.status === 'loaded') result.loaded.forEach(report);
      else if (result.status === 'not-yet') console.log(`[NSE holidays] No circular for ${result.wanted.join(', ')} in NSE's feed yet.`);
      else console.log('[NSE holidays] Every year needed is loaded; nothing to fetch.');
    }
  } catch (error) {
    console.error(`❌ [NSE holidays] ${error.message}; nothing written.`);
    process.exit(1);
  }
}
