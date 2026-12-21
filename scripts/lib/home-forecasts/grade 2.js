/**
 * Grades recorded calls against the prices that arrived afterwards. A grade is the call's id, the target
 * label, the realized value and the base value it is measured from:
 *   { id, gradedAt, target, actual, base }
 * and is written once (grades.jsonl is append-only, see ledger.js): once graded, a call keeps its grade even
 * after its outcome scrolls out of the 120-session history in forecasts.json, and later revisions of the
 * source data cannot change it.
 *
 * Outcomes come from the daily closes and macro history in forecasts.json (Yahoo daily closes, the same
 * source as the markets feed, which only keeps the latest quote and so cannot give a close at a past date):
 *   daily step k  the close of the k-th session after the call's last observation (NSE calendar for the
 *                 Indian indices, every day for crypto, weekdays otherwise); a missing bar holds the grade
 *   macro step    the value for the period the forecast named
 *   stance        the Nifty 50 close of the next session: base is the latest close already known when the
 *                 briefing was published (15:30 IST of its trading day), target is the first close after it
 */
import { NIFTY } from './ledger.js';
import { tradingDay } from '../market-edition/market-holidays.js';
import { EXTENDED_INSTRUMENTS } from '../market-edition/home-universe.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const NSE_CLOSE_UTC_MS = 10 * 60 * 60 * 1000; // 15:30 IST is 10:00 UTC
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

const cleaned = (raw, label) => (Array.isArray(raw) ? raw : [])
  .filter((p) => Array.isArray(p) && label.test(p[0]) && isNum(p[1]))
  .map(([l, v]) => [l, v])
  .sort((a, b) => a[0].localeCompare(b[0]));

/** Map('daily:<id>' | 'macro:<key>' -> [[label, value]] ascending) of every history in a forecasts.json document. */
export function historiesOf(forecasts) {
  const entries = [
    ...(forecasts?.daily?.series ?? []).filter((s) => typeof s?.id === 'string').map((s) => [`daily:${s.id}`, cleaned(s.history, DAY)]),
    ...(forecasts?.macro?.series ?? []).filter((s) => typeof s?.key === 'string').map((s) => [`macro:${s.key}`, cleaned(s.history, PERIOD)]),
  ];
  return new Map(entries);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SETTLED_DAYS = 7; // a weekday still absent this long after later closes arrived was not a session
const NSE_SERIES = new Set([NIFTY, 'BSE:SENSEX', 'NSE:BANKNIFTY']); // BSE keeps the same holidays
// Bitcoin and Ether (core) plus the wider crypto rows, which the universe marks as trading always.
const ALWAYS_OPEN = new Set(['BTCUSDT', 'ETHUSDT', ...EXTENDED_INSTRUMENTS.filter((i) => i.hours === 'ALWAYS').map((i) => i.symbol)]);

/** Markets that trade every day, all day. */
export const isAlwaysOpen = (instrument) => ALWAYS_OPEN.has(instrument);

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (date) => Date.parse(`${date}T00:00:00Z`);
const shift = (date, days) => isoDay(dayMs(date) + days * DAY_MS);

function isSession(instrument, date) {
  if (isAlwaysOpen(instrument)) return true;
  if (NSE_SERIES.has(instrument)) return tradingDay(new Date(`${date}T06:00:00Z`)).trading;
  const weekday = new Date(dayMs(date)).getUTCDay();
  return weekday !== 0 && weekday !== 6;
}

/**
 * The first session from `date` in direction `step` (+1 or -1) that has a close, as [date, close]. Null while
 * an expected session is still missing (the source fills late bars in), so a call waits for its own day.
 */
function nextSession(instrument, closes, date, step, first, last) {
  for (let day = shift(date, step); day >= first && day <= last; day = shift(day, step)) {
    if (!isSession(instrument, day)) continue;
    if (closes.has(day)) return [day, closes.get(day)];
    if (dayMs(last) - dayMs(day) < SETTLED_DAYS * DAY_MS) return null;
  }
  return null;
}

/** The `count`-th session after `from`. */
function sessionAfter(instrument, history, from, count) {
  if (history.length === 0) return null;
  const closes = new Map(history);
  let hit = [from];
  for (let i = 0; i < count && hit; i += 1) hit = nextSession(instrument, closes, hit[0], 1, history[0][0], history.at(-1)[0]);
  return hit;
}

/** { base: [date, close], target: [date, close] } for a stance published at `madeAt`, or null while unknown. */
export function stanceWindow(madeAt, history) {
  if (history.length === 0) return null;
  const today = isoDay(madeAt);
  const lastKnown = dayMs(today) + NSE_CLOSE_UTC_MS <= madeAt ? today : shift(today, -1);
  const base = nextSession(NIFTY, new Map(history), shift(lastKnown, 1), -1, history[0][0], history.at(-1)[0]);
  const target = base && sessionAfter(NIFTY, history, base[0], 1);
  return target ? { base, target } : null;
}

function outcome(call, histories) {
  if (call.kind === 'stance') {
    const window = stanceWindow(call.madeAt, histories.get(`daily:${NIFTY}`) ?? []);
    return window && { target: window.target[0], actual: window.target[1], base: window.base[1] };
  }
  const history = histories.get(`${call.series}:${call.instrument}`) ?? [];
  if (call.series === 'macro') {
    const hit = history.find(([period]) => period === call.target);
    return hit && { target: hit[0], actual: hit[1], base: call.base };
  }
  const hit = sessionAfter(call.instrument, history, call.issued, call.step);
  // Published after the target day was over: not a forecast of it, so it is recorded but never counted.
  const late = hit && hit[0] < isoDay(call.madeAt) ? { late: true } : {};
  return hit && { target: hit[0], actual: hit[1], base: call.base, ...late };
}

/** Grades for every call in `calls` not in `gradedIds` whose outcome is now in `histories`. */
export function gradeCalls({ calls, gradedIds, histories, now }) {
  return calls
    .filter((call) => !gradedIds.has(call.id))
    .flatMap((call) => {
      const result = outcome(call, histories);
      return result ? [{ id: call.id, gradedAt: now, ...result }] : [];
    });
}
