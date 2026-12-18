/**
 * Per-call details for the public scorecard (pages/scorecard.astro): every recorded call from
 * /data/forecast-ledger.jsonl joined with its outcome in /data/forecast-grades.jsonl, one row per call.
 * Both files are network data, so a line that is not a JSON object and a record that is not a well-formed call
 * are dropped. Pure functions build the text; the page writes it with textContent only.
 *
 * Status of a row:
 *   hit / miss  a graded call that called the direction right / wrong
 *   flat        graded, but the price ended where it started: no direction to judge
 *   neutral     a neutral briefing stance: never scored for direction
 *   late        graded, but published after its target day had closed: kept, not counted
 *   waiting     its target date has not arrived (or its close is not in yet)
 */
import { shortModel } from './scorecard.js';

export const STATUS = Object.freeze({
  hit: 'hit', miss: 'miss', flat: 'flat', neutral: 'neutral', late: 'late', waiting: 'waiting',
});

/** The kinds of recorded call: a daily price forecast, a monthly macro forecast, or a briefing's stance. */
export const CALL_TYPE = Object.freeze({ daily: 'daily', macro: 'macro', stance: 'stance' });

const SYMBOL = /^[A-Za-z0-9:^.\-]{1,24}$/;
const ID_MAX = 120;
const PERCENT = 100;
const BIG = 1000;
const MID = 10;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const SERIES_NAMES = Object.freeze({
  'NSE:NIFTY': 'Nifty 50', 'NSE:BANKNIFTY': 'Bank Nifty', 'BSE:SENSEX': 'Sensex', SPX: 'S&P 500', IXIC: 'Nasdaq',
  NI225: 'Nikkei 225', USDINR: 'USD/INR', GBPINR: 'GBP/INR', EURINR: 'EUR/INR', EURUSD: 'EUR/USD', DXY: 'Dollar index',
  USOIL: 'Oil', COPPER: 'Copper', US10Y: 'US 10-year yield', BTCUSDT: 'Bitcoin', GOLD: 'Gold', ETHUSDT: 'Ether',
  cpi: 'CPI inflation', cpiFood: 'Food inflation', wpi: 'WPI inflation', iip: 'Industrial output growth',
  unemployment: 'Unemployment rate', gdp: 'Real GDP growth',
});
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** The JSON objects among the lines of a .jsonl text; anything else on a line is skipped. */
export function parseJsonl(text) {
  if (typeof text !== 'string') return [];
  return text.split('\n').flatMap((line) => {
    try {
      const value = JSON.parse(line);
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? [value] : [];
    } catch {
      return [];
    }
  });
}

const number = (value) => {
  const digits = Math.abs(value) >= BIG ? 0 : Math.abs(value) >= MID ? 2 : 3;
  return value.toLocaleString('en-US', { maximumFractionDigits: digits });
};
const dayText = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthText = (period) => new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const madeText = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const capital = (word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
const signed = (share) => `${share > 0 ? '+' : share < 0 ? '−' : ''}${Math.abs(share * PERCENT).toFixed(1)}%`;

/** A call that has the fields its kind needs, or null. */
function wellFormed(raw) {
  if (!raw || typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > ID_MAX) return null;
  if (typeof raw.instrument !== 'string' || !SYMBOL.test(raw.instrument) || !isNum(raw.madeAt)) return null;
  if (raw.kind === 'stance') return ['up', 'down', 'none'].includes(raw.call) ? raw : null;
  const range = [raw.value, raw.lower, raw.upper].every(isNum);
  const step = Number.isInteger(raw.step) && raw.step > 0;
  return raw.kind === 'numeric' && range && step && (raw.series === 'daily' || raw.series === 'macro') ? raw : null;
}

function statusOf(call, grade) {
  if (!grade) return STATUS.waiting;
  if (grade.late === true) return STATUS.late;
  if (call.kind === 'stance' && call.call === 'none') return STATUS.neutral;
  if (grade.actual === grade.base) return STATUS.flat;
  const rose = grade.actual > grade.base;
  if (call.kind === 'stance') return (call.call === 'up') === rose ? STATUS.hit : STATUS.miss;
  return Math.sign(call.value - grade.base) === Math.sign(grade.actual - grade.base) ? STATUS.hit : STATUS.miss;
}

function callText(call) {
  if (call.kind === 'stance') return `${capital(typeof call.stance === 'string' ? call.stance.slice(0, 24) : call.call)} (${call.call === 'none' ? 'not scored' : call.call})`;
  return `${number(call.value)} (${number(call.lower)}–${number(call.upper)})`;
}

function waitingTarget(call) {
  if (call.kind === 'stance') return 'Next Nifty session';
  if (call.series === 'macro') return PERIOD.test(call.target) ? monthText(call.target) : plural(call.step, 'month');
  return DAY.test(call.issued) ? `${plural(call.step, 'session')} after ${dayText(call.issued)}` : plural(call.step, 'session');
}

function detailText(call, grade, status) {
  if (status === STATUS.late) return 'Published after its target day had closed: kept in the ledger, not counted.';
  if (!grade) return '';
  const moved = grade.base !== 0 ? [`moved ${signed((grade.actual - grade.base) / Math.abs(grade.base))}`] : [];
  if (call.kind === 'stance') return moved.join(' · ');
  const error = grade.base !== 0 ? [`error ${(Math.abs(grade.actual - call.value) / Math.abs(grade.base) * PERCENT).toFixed(1)}%`] : [];
  const inside = grade.actual >= call.lower && grade.actual <= call.upper;
  return [...moved, ...error, inside ? 'inside the range' : 'outside the range'].join(' · ');
}

function outcomeText(grade) {
  if (!grade || !isNum(grade.actual)) return '';
  return DAY.test(grade.target) ? `${number(grade.actual)} on ${dayText(grade.target)}` : `${number(grade.actual)} for ${monthText(grade.target)}`;
}

const typeOf = (call) => (call.kind === 'stance' ? CALL_TYPE.stance : call.series === 'macro' ? CALL_TYPE.macro : CALL_TYPE.daily);

function toRow(call, grade) {
  const status = statusOf(call, grade);
  const gradedTarget = grade && (DAY.test(grade.target) ? dayText(grade.target) : PERIOD.test(grade.target) ? monthText(grade.target) : '');
  return {
    id: call.id,
    type: typeOf(call),
    madeAt: call.madeAt,
    made: madeText(call.madeAt),
    model: shortModel(typeof call.model === 'string' ? call.model.slice(0, 120) : 'unknown'),
    series: SERIES_NAMES[call.instrument] ?? call.instrument,
    call: callText(call),
    target: gradedTarget || waitingTarget(call),
    outcome: outcomeText(grade),
    detail: detailText(call, grade, status),
    status,
  };
}

/** One row per well-formed call, newest first; a graded call before a waiting one made at the same moment. */
export function callDetails(calls, grades) {
  const gradeById = new Map((Array.isArray(grades) ? grades : []).filter((g) => g && typeof g.id === 'string' && isNum(g.actual) && isNum(g.base)).map((g) => [g.id, g]));
  const waitingRank = (row) => (row.status === STATUS.waiting ? 1 : 0);
  return (Array.isArray(calls) ? calls : [])
    .map(wellFormed)
    .filter(Boolean)
    .map((call) => toRow(call, gradeById.get(call.id)))
    .sort((a, b) => b.madeAt - a.madeAt || waitingRank(a) - waitingRank(b));
}

/** { hit, miss, ... } counts of rows by status, for the filter's labels. */
export const statusCounts = (rows) => rows.reduce((acc, row) => ({ ...acc, [row.status]: (acc[row.status] ?? 0) + 1 }), {});

/** { daily, macro, stance } counts of rows by call type, for the type filter's labels. */
export const typeCounts = (rows) => rows.reduce((acc, row) => ({ ...acc, [row.type]: (acc[row.type] ?? 0) + 1 }), {});

/** The rows matching both filters; a missing or 'all' filter leaves that dimension open. */
export function filterCalls(rows, { type = 'all', status = 'all' } = {}) {
  return rows.filter((row) => (type === 'all' || row.type === type) && (status === 'all' || row.status === status));
}

const textOf = (res) => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`)));

/** The rows from the two published files, or null when either cannot be loaded (never a half-graded view). */
export async function loadCallDetails(fetchImpl = fetch) {
  try {
    const [ledger, grades] = await Promise.all(['/data/forecast-ledger.jsonl', '/data/forecast-grades.jsonl']
      .map((url) => fetchImpl(url, { cache: 'no-cache' }).then(textOf)));
    return callDetails(parseJsonl(ledger), parseJsonl(grades));
  } catch {
    return null;
  }
}
