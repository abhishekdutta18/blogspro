/**
 * Reads one NSE "Trading holidays for the calendar year" circular and saves its weekday closures to
 * data/nse-holidays.json, which market-holidays.js merges into the daily report's trading-day check and calendar.
 * Usage (run on demand when NSE publishes the circular, usually in December):
 *   node scripts/publish-home-nse-holidays.js --circular https://nsearchives.nseindia.com/content/circulars/FAOP71777.pdf
 *   node scripts/publish-home-nse-holidays.js --file ./FAOP71777.pdf [--circular <its link>]   (a PDF downloaded by hand)
 *   [--out <path>]   (default: data/nse-holidays.json under the cwd)
 * Wrapped by `run-data.sh nse-holidays <url>` and the "NSE holiday circular" GitHub Actions workflow.
 * Only PDFs on NSE's archive host are fetched (www.nseindia.com's live APIs refuse the VPS), with one request per
 * run. The text comes from `pdftotext -layout` (poppler-utils). Each row's weekday is checked against its date, and
 * nothing is written unless the whole table reads cleanly. Other years in the file are kept.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseNseHolidayCircular } from './lib/market-edition/calendar-sources.js';
import { ARCHIVE_REQUEST } from './lib/market-edition/nse-internals.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

const ARCHIVE_HOST = 'nsearchives.nseindia.com';
const CIRCULAR_PATH = /^\/content\/circulars\/[A-Za-z]{2,10}\d{2,8}\.pdf$/;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const PDF_MAGIC = '%PDF';
/** Recorded as the source when a hand-downloaded PDF is given without its link. */
const HOLIDAYS_PAGE = 'https://www.nseindia.com/resources/exchange-communication-holidays';
const IST_YEAR = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric' });

/** Whether `url` is an https PDF in NSE's circular archive, written plainly (no query, credentials or dot segments). */
export function isArchiveCircularUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.href === url && parsed.protocol === 'https:' && parsed.hostname === ARCHIVE_HOST && !parsed.port
    && !parsed.username && !parsed.password && !parsed.search && !parsed.hash && CIRCULAR_PATH.test(parsed.pathname);
}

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

const argValue = (argv, flag) => {
  const at = argv.indexOf(flag);
  return at > -1 ? argv[at + 1] ?? null : null;
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const result = await publishNseHolidays({
      out: outPath(process.argv, 'data/nse-holidays.json'),
      circularUrl: argValue(process.argv, '--circular'),
      pdfFile: argValue(process.argv, '--file'),
    });
    console.log(`✅ [NSE holidays] ${result.year}: ${result.count} weekday closures from ${result.circular ?? 'the circular'} -> ${result.out}`);
  } catch (error) {
    console.error(`❌ [NSE holidays] ${error.message}; nothing written.`);
    process.exit(1);
  }
}
