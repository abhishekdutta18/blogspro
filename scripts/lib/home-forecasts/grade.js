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
 *   daily step k  the k-th close after the call's last observation (the model forecasts trading sessions,
 *                 so no exchange calendar is needed)
 *   macro step    the value for the period the forecast named
 *   stance        the Nifty 50 close of the next session: base is the latest close already known when the
 *                 briefing was published (15:30 IST of its trading day), target is the first close after it
 */
import { NIFTY } from './ledger.js';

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

/** { base: [date, close], target: [date, close] } for a stance published at `madeAt`, or null while unknown. */
export function stanceWindow(madeAt, history) {
  const base = history.filter(([date]) => Date.parse(`${date}T00:00:00Z`) + NSE_CLOSE_UTC_MS <= madeAt).at(-1);
  if (!base) return null;
  const target = history.find(([date]) => date > base[0]);
  return target ? { base, target } : null;
}

function outcome(call, histories) {
  if (call.kind === 'stance') {
    const window = stanceWindow(call.madeAt, histories.get(`daily:${NIFTY}`) ?? []);
    return window && { target: window.target[0], actual: window.target[1], base: window.base[1] };
  }
  const history = histories.get(`${call.series}:${call.instrument}`) ?? [];
  const hit = call.series === 'macro'
    ? history.find(([period]) => period === call.target)
    : history.filter(([date]) => date > call.issued)[call.step - 1];
  return hit && { target: hit[0], actual: hit[1], base: call.base };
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
