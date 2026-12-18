/**
 * The files the calendar refresh jobs write, and how they extend the hand-copied lists in market-events.js and
 * market-holidays.js:
 *   data/market-calendar.json  { generatedAt, fomc, blsJobs, blsCpi }   each { dates: [YYYY-MM-DD], coveredThrough, source }
 *                              written weekly by scripts/publish-home-calendar.js (Fed page, BLS feed)
 *   data/nse-holidays.json     { generatedAt, years: { YYYY: { source, circular, fetchedAt, holidays: [{ date, name }] } } }
 *                              written on demand by scripts/publish-home-nse-holidays.js (one NSE circular per run)
 * Fetched dates are only ever added: a list never loses a hand-copied date, and its coverage never shrinks.
 * The paths are resolved from this file, not the cwd, because systemd runs nse-trading-day.mjs from `/`.
 * A missing or damaged file, or a list in it that fails validation, is ignored (with a warning) and the
 * hand-copied lists apply unchanged.
 */
import { fileURLToPath } from 'node:url';
import { readJsonFile } from '../json-file.js';

const DATA_DIR = new URL('../../../data/', import.meta.url);
export const CALENDAR_FILE = fileURLToPath(new URL('market-calendar.json', DATA_DIR));
export const HOLIDAYS_FILE = fileURLToPath(new URL('nse-holidays.json', DATA_DIR));
export const EVENT_LISTS = Object.freeze(['fomc', 'blsJobs', 'blsCpi']);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const NAME_MAX = 80;
const MAX_DATES = 400;

function isRealDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value);
}
const isHttpsUrl = (value) => typeof value === 'string' && /^https:\/\/[^\s]+$/.test(value);

/** `{ dates, coveredThrough, source? }` from untrusted JSON, or null if any part is unusable. */
function validEventList(raw) {
  if (!raw || !Array.isArray(raw.dates) || raw.dates.length > MAX_DATES) return null;
  if (!raw.dates.every(isRealDate) || !isRealDate(raw.coveredThrough)) return null;
  return { dates: [...raw.dates], coveredThrough: raw.coveredThrough, ...(isHttpsUrl(raw.source) ? { source: raw.source } : {}) };
}

/** `{ source, holidays }` for one year from untrusted JSON, or null if any holiday is malformed or in another year. */
function validHolidayYear(year, raw) {
  if (!/^\d{4}$/.test(year) || !raw || !isHttpsUrl(raw.source) || !Array.isArray(raw.holidays) || raw.holidays.length === 0) return null;
  const ok = raw.holidays.every((h) => isRealDate(h?.date) && h.date.startsWith(`${year}-`)
    && typeof h.name === 'string' && h.name.trim() && h.name.length <= NAME_MAX);
  return ok ? { source: raw.source, holidays: raw.holidays.map(({ date, name }) => ({ date, name: name.trim() })) } : null;
}

const warn = (file, what) => console.warn(`⚠️ [Calendar] Ignoring ${what} in ${file}: failed validation.`);

/** The usable lists in data/market-calendar.json, keyed fomc / blsJobs / blsCpi; {} when the file is missing. */
export function readFetchedEvents(file = CALENDAR_FILE) {
  const json = readJsonFile(file);
  if (!json) return {};
  return Object.fromEntries(EVENT_LISTS.flatMap((key) => {
    if (json[key] === undefined) return [];
    const list = validEventList(json[key]);
    if (!list) warn(file, key);
    return list ? [[key, list]] : [];
  }));
}

/** The usable years in data/nse-holidays.json as { YYYY: { source, holidays } }; {} when the file is missing. */
export function readFetchedHolidays(file = HOLIDAYS_FILE) {
  const years = readJsonFile(file)?.years;
  if (!years || typeof years !== 'object') return {};
  return Object.fromEntries(Object.entries(years).flatMap(([year, raw]) => {
    const valid = validHolidayYear(year, raw);
    if (!valid) warn(file, `year ${year}`);
    return valid ? [[year, valid]] : [];
  }));
}

/** `base` with the fetched dates added (deduplicated, sorted) and the later coveredThrough; frozen. */
export function mergeEventList(base, fetched) {
  if (!fetched) return base;
  const dates = [...new Set([...base.dates, ...fetched.dates])].sort();
  const coveredThrough = fetched.coveredThrough > base.coveredThrough ? fetched.coveredThrough : base.coveredThrough;
  return Object.freeze({ ...base, coveredThrough, dates: Object.freeze(dates) });
}

/**
 * Hand-copied holiday years plus fetched ones: `{ holidays: { YYYY: [...] }, sources: { YYYY: url } }`, frozen.
 * A fetched year replaces a hand-copied one, since NSE re-issues the circular when it amends a holiday.
 */
export function mergeHolidayYears(baseYears, baseSource, fetchedYears) {
  const holidays = { ...baseYears };
  const sources = Object.fromEntries(Object.keys(baseYears).map((year) => [year, baseSource]));
  for (const [year, { source, holidays: list }] of Object.entries(fetchedYears)) {
    holidays[year] = Object.freeze(list.map((h) => Object.freeze({ ...h })));
    sources[year] = source;
  }
  return { holidays: Object.freeze(holidays), sources: Object.freeze(sources) };
}
