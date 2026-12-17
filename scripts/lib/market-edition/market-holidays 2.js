/**
 * NSE equity trading holidays, so the daily strategy report does not run when the Indian market is shut.
 * Source: NSE circular NSE/FAOP/71777, "Trading holidays for the calendar year 2026" (12 Dec 2025), equity
 * derivatives; cash market holidays are the same. Only weekday closures are listed (weekends are skipped anyway).
 * Not the currency-derivatives list (NSE/CD/71962): it adds closures such as Annual Bank Closing that equities trade through.
 *
 * Next year's list comes from NSE's circular without anyone copying it: blogspro-data@nse-holidays.timer watches NSE's
 * circulars feed every 30 minutes while a year is missing, and loads "Trading holidays for the calendar year" (usually
 * issued in December) into data/nse-holidays.json, whose years are merged in below and replace a hand-copied year.
 * If the circular left the feed unseen, run the nse-holidays job with its PDF link (GitHub Actions > "NSE holiday
 * circular", or `run-data.sh nse-holidays <url>` on the VPS). A year with no list fails open: the report runs.
 */
import { readFetchedHolidays, mergeHolidayYears } from './calendar-store.js';

/** Where the hand-copied list below was copied from. */
const LISTED_SOURCE = 'https://nsearchives.nseindia.com/content/circulars/FAOP71777.pdf';

const NSE_HOLIDAYS_LISTED = Object.freeze({
  2026: Object.freeze([
    { date: '2026-01-26', name: 'Republic Day' },
    { date: '2026-03-03', name: 'Holi' },
    { date: '2026-03-26', name: 'Shri Ram Navami' },
    { date: '2026-03-31', name: 'Shri Mahavir Jayanti' },
    { date: '2026-04-03', name: 'Good Friday' },
    { date: '2026-04-14', name: 'Dr. Baba Saheb Ambedkar Jayanti' },
    { date: '2026-05-01', name: 'Maharashtra Day' },
    { date: '2026-05-28', name: 'Bakri Id' },
    { date: '2026-06-26', name: 'Muharram' },
    { date: '2026-09-14', name: 'Ganesh Chaturthi' },
    { date: '2026-10-02', name: 'Mahatma Gandhi Jayanti' },
    { date: '2026-10-20', name: 'Dussehra' },
    { date: '2026-11-10', name: 'Diwali-Balipratipada' },
    { date: '2026-11-24', name: 'Prakash Gurpurb Sri Guru Nanak Dev' },
    { date: '2026-12-25', name: 'Christmas' },
  ].map(Object.freeze)),
});

const MERGED = mergeHolidayYears(NSE_HOLIDAYS_LISTED, LISTED_SOURCE, readFetchedHolidays());
/** Weekday NSE closures by year: { YYYY: [{ date, name }] }. */
export const NSE_HOLIDAYS = MERGED.holidays;
/** The circular each year's list came from: { YYYY: url }. */
export const NSE_HOLIDAY_SOURCES = MERGED.sources;
/** The circular for the latest year listed (the one the stale-list alert points at). */
export const NSE_HOLIDAYS_SOURCE = NSE_HOLIDAY_SOURCES[Math.max(...Object.keys(NSE_HOLIDAYS).map(Number))];

const IST_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const IST_WEEKDAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short' });

/** The Indian calendar day of `now` as YYYY-MM-DD. */
export const istDate = (now) => IST_DAY.format(now);

/**
 * Whether the NSE trades on the Indian day of `now`: `{ trading, date, reason }`. Weekends and listed holidays are
 * off; a year without a list counts as trading, with a reason that says the list is missing.
 */
export function tradingDay(now = new Date()) {
  const date = istDate(now);
  if (['Sat', 'Sun'].includes(IST_WEEKDAY.format(now))) return { trading: false, date, reason: 'weekend' };
  const list = NSE_HOLIDAYS[date.slice(0, 4)];
  if (!list) return { trading: true, date, reason: `no NSE holiday list for ${date.slice(0, 4)} in market-holidays.js; running` };
  const holiday = list.find((h) => h.date === date);
  return holiday ? { trading: false, date, reason: `NSE holiday: ${holiday.name}` } : { trading: true, date, reason: 'trading day' };
}
