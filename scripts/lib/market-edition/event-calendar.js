/**
 * The daily brief's fixed calendar: F&O expiries (computed from the Tuesday rule for the Nifty, the Thursday rule for the
 * Sensex and the NSE holiday list), NSE closures and the RBI, FOMC and BLS dates in market-events.js, all expressed in IST. Also reports which dated lists
 * are about to run out, so they are refreshed from their sources before the calendar goes quiet.
 */
import { NSE_HOLIDAYS, NSE_HOLIDAYS_SOURCE, NSE_HOLIDAY_SOURCES, istDate } from './market-holidays.js';
import { CALENDAR_YEARS } from './exchange-holidays.js';
import { RBI_MPC, FOMC, BLS_JOBS, BLS_CPI, NSE_EXPIRY } from './market-events.js';

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 7;
const STALE_WARN_DAYS = 31;
const TUESDAY = 2;
const THURSDAY = 4;

const IST_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const IST_LABEL = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
const NY_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Noon UTC on a calendar day, a safe anchor for weekday and day arithmetic. */
const dayAnchor = (date) => new Date(`${date}T12:00:00Z`);
const addDays = (date, n) => new Date(dayAnchor(date).getTime() + n * DAY_MS).toISOString().slice(0, 10);
const istAt = (date, time) => new Date(`${date}T${time}:00+05:30`);

/** The UTC instant of a US Eastern wall-clock time, with daylight saving taken from the tz database. */
export function easternToUtc(date, time) {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let guess = wanted + 5 * 3_600_000; // EST; corrected below when EDT applies
  for (let i = 0; i < 2; i += 1) {
    const p = Object.fromEntries(NY_PARTS.formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
    const shown = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
    guess += wanted - shown;
  }
  return new Date(guess);
}

const isTradingDay = (date) => {
  const weekday = dayAnchor(date).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !(NSE_HOLIDAYS[date.slice(0, 4)] || []).some((h) => h.date === date);
};

/** The expiry for a weekday: that day, or the nearest earlier trading day when the exchange is shut (BSE keeps NSE's holidays). */
function expiryDay(scheduled) {
  let date = scheduled;
  while (!isTradingDay(date)) date = addDays(date, -1);
  return date;
}

/** F&O expiries in a month: one per `weekday` (Tuesday for the Nifty), the last being the monthly expiry. */
export function foExpiries(year, month, weekday = TUESDAY) {
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const offset = (weekday - dayAnchor(first).getUTCDay() + 7) % 7;
  const days = [];
  for (let date = addDays(first, offset); date.slice(0, 7) === first.slice(0, 7); date = addDays(date, 7)) days.push(date);
  return days.map((day, i) => ({ date: expiryDay(day), monthly: i === days.length - 1 }));
}

function expiryEvents(fromDate, toDate) {
  const months = new Set([fromDate.slice(0, 7), toDate.slice(0, 7)]);
  const expiries = (weekday) => [...months].flatMap((ym) => foExpiries(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), weekday));
  return [
    ...expiries(TUESDAY).map((e) => ({ ...e, id: `expiry-${e.date}`, event: e.monthly ? 'Nifty and Bank Nifty monthly F&O expiry' : 'Nifty weekly F&O expiry' })),
    // Weekly Sensex contracts lapse every Thursday; only the monthly expiry is large enough to list.
    ...expiries(THURSDAY).filter((e) => e.monthly).map((e) => ({ ...e, id: `expiry-bse-${e.date}`, event: 'Sensex and Bankex monthly F&O expiry (BSE)' })),
  ].map(({ monthly, date, ...e }) => ({
    ...e,
    kind: 'expiry',
    at: istAt(date, NSE_EXPIRY.time),
    timed: true,
    source: NSE_EXPIRY.source,
  }));
}

function holidayEvents() {
  return Object.entries(NSE_HOLIDAYS).flatMap(([year, list]) => list.map((h) => ({
    id: `holiday-${h.date}`, kind: 'holiday', event: `NSE closed: ${h.name}`, at: istAt(h.date, '00:00'), timed: false,
    source: NSE_HOLIDAY_SOURCES[year],
  })));
}

function listEvents(list, { kind, idPrefix, event, eastern }) {
  return list.dates.map((date) => ({
    id: `${idPrefix}-${date}`,
    kind,
    event,
    at: eastern ? easternToUtc(date, list.time) : istAt(date, list.time),
    timed: true,
    source: list.source,
  }));
}

// The Fed publishes a meeting's minutes three weeks after its decision, at 14:00 US Eastern. A holiday can shift the day.
const FOMC_MINUTES_DAYS = 21;
const fomcMinutes = () => ({ ...FOMC, dates: FOMC.dates.map((date) => addDays(date, FOMC_MINUTES_DAYS)) });

const ALL_LISTED = () => [
  ...holidayEvents(),
  ...listEvents(RBI_MPC, { kind: 'rbi', idPrefix: 'rbi', event: 'RBI monetary policy decision' }),
  ...listEvents(FOMC, { kind: 'fomc', idPrefix: 'fomc', event: 'US Fed (FOMC) rate decision', eastern: true }),
  ...listEvents(fomcMinutes(), { kind: 'fomc', idPrefix: 'fomc-minutes', event: 'US Fed meeting minutes', eastern: true }),
  ...listEvents(BLS_JOBS, { kind: 'bls', idPrefix: 'bls-jobs', event: 'US jobs report (nonfarm payrolls)', eastern: true }),
  ...listEvents(BLS_CPI, { kind: 'bls', idPrefix: 'bls-cpi', event: 'US CPI inflation', eastern: true }),
];

/**
 * Fixed events from the start of today (IST) through the next 7 Indian days, in time order:
 * `{ id, kind, event, date, time, at, source }` with `date` the IST day and `time` 'HH:MM IST' (null for closures).
 */
export function upcomingEvents(now = new Date(), { days = WINDOW_DAYS } = {}) {
  const fromDate = istDate(now);
  const toDate = addDays(fromDate, days);
  return [...ALL_LISTED(), ...expiryEvents(fromDate, toDate)]
    .map(({ timed, ...e }) => ({ ...e, date: istDate(e.at), time: timed ? `${IST_TIME.format(e.at)} IST` : null }))
    .filter((e) => e.date >= fromDate && e.date <= toDate)
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

/** The event's day relative to `now` (Today, Tomorrow or "Fri 4 Dec") plus its IST time when it has one. */
export function eventWhen(event, now = new Date()) {
  const today = istDate(now);
  const day = event.date === today ? 'Today' : event.date === addDays(today, 1) ? 'Tomorrow' : IST_LABEL.format(event.at).replace(',', '');
  if (!event.time) return day;
  return /^(Today|Tomorrow)$/.test(day) ? `${day} ${event.time}` : `${day}, ${event.time}`;
}

/** Dated lists that end within a month of `now` (or already have): `{ name, coveredThrough, source }`. */
export function staleEventLists(now = new Date(), { warnDays = STALE_WARN_DAYS } = {}) {
  const lastHolidayYear = Math.max(...Object.keys(NSE_HOLIDAYS).map(Number));
  const lists = [
    { name: 'NSE trading holidays', coveredThrough: `${lastHolidayYear}-12-31`, source: NSE_HOLIDAYS_SOURCE },
    { name: 'Overseas exchange holidays', coveredThrough: `${Math.max(...CALENDAR_YEARS)}-12-31`, source: 'exchange-holidays.js (each exchange\'s site is listed there)' },
    ...[RBI_MPC, FOMC, BLS_JOBS, BLS_CPI].map(({ name, coveredThrough, source }) => ({ name, coveredThrough, source })),
  ];
  const limit = addDays(istDate(now), warnDays);
  return lists.filter((l) => l.coveredThrough <= limit);
}
