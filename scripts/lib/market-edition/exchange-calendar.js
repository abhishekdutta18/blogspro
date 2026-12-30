/**
 * Exchange trading calendar for the editions: session hours (with lunch breaks), holidays and early closes for
 * each exchange whose quotes the editions show. Quote freshness alone cannot tell a holiday from a trading day
 * (Yahoo can stamp a fresh time on an unchanged price), so the editions ask this calendar whether a market
 * traded, and every prompt carries the result so the writer never describes a closed market as moving.
 *
 * Holidays are per calendar year. NSE's come from market-holidays.js (the circular's list, plus any year the
 * nse-holidays job loads into data/nse-holidays.json), the same list the daily report's run gate uses. Every other
 * exchange's list is in exchange-holidays.js. A year missing from an exchange's `years` is reported
 * (`calendarKnown: false`) and weekday hours are used: add the next year's lists when the exchanges publish them.
 */
import {
  ASX_EARLY_CLOSES, ASX_HOLIDAYS, CALENDAR_YEARS, CBOE_RATES_EARLY_CLOSES, HKEX_EARLY_CLOSES, HKEX_HOLIDAYS, JPX_HOLIDAYS,
  KRX_HOLIDAYS, LSE_EARLY_CLOSES, LSE_HOLIDAYS, NYSE_EARLY_CLOSES, NYSE_HOLIDAYS, SSE_HOLIDAYS, TWSE_HOLIDAYS,
} from './exchange-holidays.js';
import { NSE_HOLIDAYS } from './market-holidays.js';

/** market-holidays.js's { YYYY: [{ date, name }] } as the calendar's { date: name }; frozen. */
export const nseHolidayMap = (byYear) =>
  Object.freeze(Object.fromEntries(Object.values(byYear).flat().map((h) => [h.date, h.name])));

const exchange = (e) => Object.freeze({ earlyCloses: {}, years: CALENDAR_YEARS, ...e });

/** Exchanges by id. `sessions` are local [open, close] pairs (two pairs = lunch break); times are 'HH:MM'. */
export const EXCHANGES = Object.freeze({
  NSE: exchange({
    id: 'NSE', name: 'NSE/BSE (India)', timeZone: 'Asia/Kolkata', city: 'Mumbai', sessions: [['09:15', '15:30']],
    holidays: nseHolidayMap(NSE_HOLIDAYS),
    years: Object.freeze(Object.keys(NSE_HOLIDAYS).map(Number)),
  }),
  NYSE: exchange({
    id: 'NYSE', name: 'NYSE/Nasdaq (US)', timeZone: 'America/New_York', city: 'New York', sessions: [['09:30', '16:00']],
    holidays: NYSE_HOLIDAYS, earlyCloses: NYSE_EARLY_CLOSES,
  }),
  // Yahoo's ^TNX is a Cboe index: NYSE holidays, Chicago hours.
  CBOE_RATES: exchange({
    id: 'CBOE_RATES', name: 'US Treasury yield indices (Cboe)', timeZone: 'America/Chicago', city: 'Chicago',
    sessions: [['07:20', '14:00']], holidays: NYSE_HOLIDAYS, earlyCloses: CBOE_RATES_EARLY_CLOSES,
  }),
  LSE: exchange({
    id: 'LSE', name: 'London Stock Exchange', timeZone: 'Europe/London', city: 'London', sessions: [['08:00', '16:30']],
    holidays: LSE_HOLIDAYS, earlyCloses: LSE_EARLY_CLOSES,
  }),
  JPX: exchange({
    id: 'JPX', name: 'Japan Exchange (Tokyo)', timeZone: 'Asia/Tokyo', city: 'Tokyo', sessions: [['09:00', '11:30'], ['12:30', '15:30']],
    holidays: JPX_HOLIDAYS,
  }),
  HKEX: exchange({
    id: 'HKEX', name: 'Hong Kong Exchanges', timeZone: 'Asia/Hong_Kong', city: 'Hong Kong', sessions: [['09:30', '12:00'], ['13:00', '16:10']],
    holidays: HKEX_HOLIDAYS, earlyCloses: HKEX_EARLY_CLOSES,
  }),
  KRX: exchange({
    id: 'KRX', name: 'Korea Exchange', timeZone: 'Asia/Seoul', city: 'Seoul', sessions: [['09:00', '15:30']],
    holidays: KRX_HOLIDAYS,
  }),
  SSE: exchange({
    id: 'SSE', name: 'Shanghai Stock Exchange', timeZone: 'Asia/Shanghai', city: 'Shanghai', sessions: [['09:30', '11:30'], ['13:00', '15:00']],
    holidays: SSE_HOLIDAYS,
  }),
  TWSE: exchange({
    id: 'TWSE', name: 'Taiwan Stock Exchange', timeZone: 'Asia/Taipei', city: 'Taipei', sessions: [['09:00', '13:30']],
    holidays: TWSE_HOLIDAYS,
  }),
  ASX: exchange({
    id: 'ASX', name: 'Australian Securities Exchange', timeZone: 'Australia/Sydney', city: 'Sydney', sessions: [['10:00', '16:00']],
    holidays: ASX_HOLIDAYS, earlyCloses: ASX_EARLY_CLOSES,
  }),
});

/** Exchanges every edition's calendar lists; the others are listed only when the edition quotes them. */
const CORE_EXCHANGES = Object.freeze(['NSE', 'NYSE', 'CBOE_RATES', 'LSE', 'JPX', 'HKEX']);

const PARTS = new Map();
function partsFormatter(timeZone) {
  if (!PARTS.has(timeZone)) {
    PARTS.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
    }));
  }
  return PARTS.get(timeZone);
}

/** Local date ('YYYY-MM-DD'), minutes since midnight and weekday (0 = Sunday) of an instant in a timezone. */
function localParts(ms, timeZone) {
  const p = Object.fromEntries(partsFormatter(timeZone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday };
}

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The UTC instant (ms) of a wall-clock time on a local date in a timezone, daylight saving included. */
export function zonedTimeToUtc(date, hhmm, timeZone) {
  const [y, m, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, Math.floor(toMinutes(hhmm) / 60), toMinutes(hhmm) % 60);
  const offsetAt = (ms) => {
    const p = localParts(ms, timeZone);
    const [py, pm, pd] = p.date.split('-').map(Number);
    return Date.UTC(py, pm - 1, pd, Math.floor(p.minutes / 60), p.minutes % 60) - Math.floor(ms / 60000) * 60000;
  };
  const guess = wall - offsetAt(wall);
  return wall - offsetAt(guess);
}

function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const isWeekend = (date) => [0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());
const isTradingDay = (ex, date) => !isWeekend(date) && !ex.holidays[date];

function stepTradingDay(ex, date, step) {
  let day = addDays(date, step);
  for (let i = 0; i < 14 && !isTradingDay(ex, day); i += 1) day = addDays(day, step);
  return day;
}

/** Local [open, close] pairs for a date, with an early close cutting the day short. */
function sessionsOn(ex, date) {
  const early = ex.earlyCloses[date];
  if (!early) return ex.sessions;
  return ex.sessions.filter(([open]) => open < early).map(([open, close]) => [open, close < early ? close : early]);
}

/**
 * State of an exchange at an instant: 'open' | 'lunch' | 'pre-open' | 'after-close' | 'holiday' | 'weekend',
 * with the holiday name, today's close and early close, the last completed session and the next session
 * (local dates), and whether that year's holiday list is loaded.
 * @param {keyof typeof EXCHANGES} id
 * @param {number} ms
 */
export function exchangeStatus(id, ms) {
  const ex = EXCHANGES[id];
  if (!ex) throw new Error(`Unknown exchange "${id}"`);
  const { date, minutes } = localParts(ms, ex.timeZone);
  const base = {
    id, name: ex.name, date, calendarKnown: ex.years.includes(Number(date.slice(0, 4))),
    lastSession: stepTradingDay(ex, date, -1), nextSession: stepTradingDay(ex, date, 1),
  };
  if (isWeekend(date)) return { ...base, state: 'weekend' };
  if (ex.holidays[date]) return { ...base, state: 'holiday', holiday: ex.holidays[date] };
  const sessions = sessionsOn(ex, date);
  const today = { ...base, closesAt: sessions.at(-1)[1], earlyClose: ex.earlyCloses[date] || null };
  if (minutes < toMinutes(sessions[0][0])) return { ...today, state: 'pre-open', nextSession: date };
  if (minutes >= toMinutes(sessions.at(-1)[1])) return { ...today, state: 'after-close', lastSession: date };
  const inSession = sessions.some(([open, close]) => minutes >= toMinutes(open) && minutes < toMinutes(close));
  return { ...today, state: inSession ? 'open' : 'lunch', nextSession: date };
}

const IST = 'Asia/Kolkata';
const HHMM_IST = new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const STAMP_IST = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** "Mon 23 Nov" for a local date. */
export function dayLabel(date) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(`${date}T12:00:00Z`)).replace(',', '');
}

const istTime = (ex, date, hhmm) => HHMM_IST.format(new Date(zonedTimeToUtc(date, hhmm, ex.timeZone)));

function hoursIst(ex, date) {
  const sessions = sessionsOn(ex, date);
  return `${istTime(ex, date, sessions[0][0])}–${istTime(ex, date, sessions.at(-1)[1])} IST`;
}

/** One calendar line for an exchange, in IST, for the writer. */
function statusLine(ex, s) {
  const local = (hhmm) => (ex.timeZone === IST ? '' : ` (${hhmm} ${ex.city})`);
  const next = `next session ${dayLabel(s.nextSession)}, ${hoursIst(ex, s.nextSession)}`;
  const last = `Last session ${dayLabel(s.lastSession)}; ${next}.`;
  const early = s.earlyClose ? ` Early close today at ${s.earlyClose} ${ex.city} time.` : '';
  const lines = {
    open: () => `open now, closes ${istTime(ex, s.date, s.closesAt)} IST${local(s.closesAt)}.${early}`,
    lunch: () => `lunch break, trading resumes later today and closes ${istTime(ex, s.date, s.closesAt)} IST.`,
    'pre-open': () => `opens ${istTime(ex, s.date, sessionsOn(ex, s.date)[0][0])} IST${local(sessionsOn(ex, s.date)[0][0])}, closes ${istTime(ex, s.date, s.closesAt)} IST.${early}`,
    'after-close': () => `closed for the day. ${last}`,
    holiday: () => `closed today for ${s.holiday}. ${last}`,
    weekend: () => `closed for the weekend. ${last}`,
  };
  const unknown = s.calendarKnown ? '' : ` (Holiday list for ${s.date.slice(0, 4)} not loaded: weekday hours only.)`;
  return `- ${ex.name}: ${lines[s.state]()}${unknown}`;
}

export const CLOSED_MARKET_RULE =
  'A market that is closed did not trade today: its figures and changes are from its last session, so name that ' +
  'session\'s date and never describe it as moving today. A market on its lunch break has traded this morning: give its ' +
  'move as of the break, never as a close. If the edition focus asks how a closed market finished today, ' +
  'say it was closed and why, and describe its last session instead. Say "next session <day>" rather than "tomorrow" when they differ.';

/** The calendar block that heads every prompt's market data. `quoted`: ids of the exchanges the edition's quotes are from. */
export function tradingCalendarText(ms, quoted = []) {
  const listed = new Set([...CORE_EXCHANGES, ...quoted]);
  const lines = Object.values(EXCHANGES).filter((ex) => listed.has(ex.id)).map((ex) => statusLine(ex, exchangeStatus(ex.id, ms)));
  return [`TRADING CALENDAR (${STAMP_IST.format(new Date(ms)).replace(' at ', ', ')} IST):`, ...lines, CLOSED_MARKET_RULE].join('\n');
}
