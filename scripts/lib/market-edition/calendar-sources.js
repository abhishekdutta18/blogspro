/**
 * Parsers for the official schedules the daily brief's calendar is refreshed from:
 *   - the Federal Reserve's FOMC calendar page (HTML),
 *   - the BLS release schedule (iCalendar), for the jobs report and CPI,
 *   - an NSE "Trading holidays for the calendar year" circular, as text extracted with `pdftotext -layout`,
 *     found in NSE's circulars RSS feed (nsearchives.nseindia.com/content/RSS/Circulars.xml).
 * Each returns plain dates (YYYY-MM-DD, in the publisher's own time zone) or throws when the document does not look
 * like the schedule it should be, so a redesigned page fails loudly instead of emptying the calendar.
 */

const MONTHS = Object.freeze(['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december']);
const MONTH_PREFIX = Object.freeze(MONTHS.map((m) => m.slice(0, 3)));
const WEEKDAYS = Object.freeze(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
/** The Fed holds eight scheduled meetings a year; fewer than this for a listed year means the page was misread. */
const MIN_FOMC_MEETINGS = 6;
/** NSE lists 10 to 20 weekday closures a year. */
const NSE_HOLIDAY_RANGE = Object.freeze({ min: 5, max: 30 });
const NAME_MAX = 80;

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (year, monthIndex, day) => `${year}-${pad(monthIndex + 1)}-${pad(day)}`;

/** The YYYY-MM-DD for a calendar date, or null when the day does not exist (e.g. 31 April). */
function realDate(year, monthIndex, day) {
  const d = new Date(Date.UTC(year, monthIndex, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === monthIndex && d.getUTCDate() === day ? isoDate(year, monthIndex, day) : null;
}

const monthIndex = (name) => MONTH_PREFIX.indexOf(String(name).trim().slice(0, 3).toLowerCase());

/** The statement (last) day of one FOMC meeting row, e.g. ('Apr/May', '30-1', 2024) -> '2024-05-01'; null if not a meeting. */
function statementDay(monthLabel, dayLabel, year) {
  const days = /^(\d{1,2})-(\d{1,2})\*?$/.exec(dayLabel.trim());
  if (!days) return null; // a notation vote, an unscheduled call or a note, not a scheduled two-day meeting
  const months = monthLabel.split('/');
  const month = monthIndex(months.at(-1));
  return month < 0 ? null : realDate(year, month, Number(days[2]));
}

/**
 * FOMC statement days from https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm:
 * `{ dates, meetingsByYear, coveredThrough }`. Each meeting belongs to the nearest "YYYY FOMC Meetings" heading above it.
 */
export function parseFomcCalendar(html) {
  const text = String(html ?? '');
  const headings = [...text.matchAll(/(\d{4}) FOMC Meetings/g)].map((m) => ({ at: m.index, year: Number(m[1]) }));
  const rows = text.matchAll(/fomc-meeting__month[^>]*>\s*<strong>([^<]+)<\/strong>.*?fomc-meeting__date[^>]*>([^<]+)</gs);
  const dates = new Set();
  const meetingsByYear = {};
  for (const row of rows) {
    const heading = headings.filter((h) => h.at < row.index).at(-1);
    const date = heading && statementDay(row[1], row[2], heading.year);
    if (!date) continue;
    dates.add(date);
    meetingsByYear[heading.year] = (meetingsByYear[heading.year] ?? 0) + 1;
  }
  if (dates.size === 0) throw new Error('no FOMC meetings found on the Fed calendar page');
  const lastYear = Math.max(...Object.keys(meetingsByYear).map(Number));
  return { dates: [...dates].sort(), meetingsByYear, coveredThrough: `${lastYear}-12-31` };
}

/** Throws unless `year` (normally the current one) has a full schedule, guarding against a half-parsed page. */
export function assertFomcYearComplete(fomc, year) {
  const count = fomc.meetingsByYear[year] ?? 0;
  if (count < MIN_FOMC_MEETINGS) throw new Error(`FOMC calendar looks incomplete for ${year}: ${count} meetings`);
}

/** iCalendar events as `{ summary, start }` (start = 'YYYYMMDD'), with folded lines joined. */
function icsEvents(ics) {
  const lines = String(ics ?? '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let current = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') current = {};
    else if (line === 'END:VEVENT' && current) { events.push(current); current = null; }
    else if (current && line.startsWith('SUMMARY')) current.summary = line.slice(line.indexOf(':') + 1).trim();
    else if (current && line.startsWith('DTSTART')) current.start = line.slice(line.indexOf(':') + 1, line.indexOf(':') + 9);
  }
  return events.filter((e) => /^\d{8}$/.test(e.start ?? ''));
}

const icsDate = (start) => `${start.slice(0, 4)}-${start.slice(4, 6)}-${start.slice(6, 8)}`;

/**
 * Jobs report and CPI release days from https://www.bls.gov/schedule/news_release/bls.ics:
 * `{ jobs, cpi, coveredThrough }`, where coveredThrough is the last release of any kind the feed lists.
 */
export function parseBlsSchedule(ics) {
  const events = icsEvents(ics);
  const datesOf = (title) => [...new Set(events.filter((e) => e.summary === title).map((e) => icsDate(e.start)))].sort();
  const jobs = datesOf('Employment Situation');
  const cpi = datesOf('Consumer Price Index');
  if (jobs.length === 0 || cpi.length === 0) throw new Error('no BLS releases for the jobs report or CPI in the schedule feed');
  const coveredThrough = events.map((e) => icsDate(e.start)).sort().at(-1);
  return { jobs, cpi, coveredThrough };
}

/** One weekday closure row of the circular, checked against its own weekday column. */
function holidayRow(match, year) {
  const [, monthName, day, rowYear, weekday, description] = match;
  const month = monthIndex(monthName);
  const date = month < 0 ? null : realDate(Number(rowYear), month, Number(day));
  if (!date || Number(rowYear) !== year) throw new Error(`unexpected holiday date "${match[0].trim()}" in the ${year} circular`);
  const actual = WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
  if (actual !== weekday) throw new Error(`${monthName} ${day}, ${rowYear} is a ${actual}, but the circular says ${weekday}`);
  if (actual === 'Saturday' || actual === 'Sunday') throw new Error(`${date} falls on a weekend in the weekday table`);
  const name = description.trim().replace(/\s+/g, ' ');
  if (!name || name.length > NAME_MAX) throw new Error(`holiday on ${date} has no usable name`);
  return { date, name };
}

/**
 * Weekday trading holidays from an NSE circular's text (`pdftotext -layout`): `{ year, circular, holidays }`.
 * Only the first table counts; the later "falling on Saturday / Sunday" table is not a closure of a trading day.
 */
export function parseNseHolidayCircular(text) {
  const body = String(text ?? '');
  const title = /Trading holidays for the calendar year (\d{4})/i.exec(body);
  if (!title) throw new Error('not an NSE trading-holiday circular (no "Trading holidays for the calendar year" title)');
  const year = Number(title[1]);
  const weekdayTable = body.slice(title.index).split(/falling on Saturday\s*\/\s*Sunday/i)[0];
  const row = /^\s*\d{1,2}\s+([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+(.+?)\s*$/gm;
  const holidays = [...weekdayTable.matchAll(row)].map((m) => holidayRow(m, year));
  const unique = new Set(holidays.map((h) => h.date));
  if (unique.size !== holidays.length) throw new Error(`duplicate dates in the ${year} holiday table`);
  if (holidays.length < NSE_HOLIDAY_RANGE.min || holidays.length > NSE_HOLIDAY_RANGE.max) {
    throw new Error(`${holidays.length} weekday holidays read from the ${year} circular; expected ${NSE_HOLIDAY_RANGE.min}-${NSE_HOLIDAY_RANGE.max}`);
  }
  const circular = /Download Ref No:\s*(NSE\/[A-Z]+\/\d+)/.exec(body)?.[1] ?? null;
  return { year, circular, holidays: holidays.sort((a, b) => a.date.localeCompare(b.date)) };
}

const ARCHIVE_HOST = 'nsearchives.nseindia.com';
const CIRCULAR_PATH = /^\/content\/circulars\/[A-Za-z]{2,10}\d{2,8}\.pdf$/;
const HOLIDAY_TITLE = /^Trading holidays for the calendar year (\d{4})$/i;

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

const tagText = (xml, tag) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1].replace(/\s+/g, ' ').trim() ?? '';

/**
 * Trading-holiday circulars listed in NSE's circulars RSS feed: `[{ year, url }]`, newest first as the feed lists them.
 * Only items titled exactly "Trading holidays for the calendar year YYYY" whose link is an archive circular PDF count.
 */
export function findHolidayCirculars(rssXml) {
  const items = [...String(rssXml ?? '').matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  return items.flatMap((item) => {
    const title = HOLIDAY_TITLE.exec(tagText(item, 'title'));
    const url = tagText(item, 'link');
    return title && isArchiveCircularUrl(url) ? [{ year: Number(title[1]), url }] : [];
  });
}
