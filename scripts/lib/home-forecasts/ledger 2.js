/**
 * The forecast ledger: every call the site publishes, recorded once and never changed.
 *
 * A call is one thing the site said would happen:
 *   numeric  a TimesFM forecast of one series, one step ahead (data/forecasts.json)
 *   stance   a briefing's market stance, read as a call on the Nifty 50 for the next session
 * Calls (and, in grades.jsonl, their outcomes) are kept in JSON Lines files that only ever grow. Each record
 * carries the hash of the record before it, so editing, deleting or reordering a past record breaks every
 * hash after it; verifyChain finds the first break. A call already recorded (same id) is never recorded
 * again, so the first version of a call is the one that counts.
 *
 * Stance rule (assumption, flagged in the PR): the edition board is asked for its stance "on Indian equities
 * for the next session", so a stance is a call on NSE:NIFTY. bullish and constructive call up, cautious and
 * bearish call down (the same split the edition pages use for their pos/neg tone); neutral makes no
 * directional call and is reported separately instead of being graded.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MONTHS_PER_STEP } from './timesfm.js';

export const GENESIS = '0'.repeat(64);
export const NIFTY = 'NSE:NIFTY';
export const STANCE_MODEL = 'Briefing house view (AI view board)';
export const STANCE_CALL = Object.freeze({ bullish: 'up', constructive: 'up', neutral: 'none', cautious: 'down', bearish: 'down' });

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const lastPoint = (history, label) => (Array.isArray(history) ? history : []).filter((p) => Array.isArray(p) && label.test(p[0]) && isNum(p[1])).at(-1) ?? null;
const validStep = (f) => [f?.value, f?.lower, f?.upper].every(isNum);

function numericCall({ series, instrument, madeAt, issued, base, step, amount, unit, forecast, target, model, engine }) {
  return {
    id: `forecast:${series}:${instrument}:${issued}:${step}`,
    kind: 'numeric', series, instrument, madeAt, issued, base,
    horizon: { unit, amount }, step,
    value: forecast.value, lower: forecast.lower, upper: forecast.upper,
    target, model, engine,
  };
}

function dailyCalls(section, madeAt) {
  return (section?.series ?? []).flatMap((s) => {
    const last = lastPoint(s?.history, DAY);
    if (!last || typeof s?.id !== 'string') return [];
    return (Array.isArray(s.forecast) ? s.forecast : [])
      .filter((f) => validStep(f) && Number.isInteger(f.step) && f.step >= 1)
      .map((f) => numericCall({ series: 'daily', instrument: s.id, madeAt, issued: last[0], base: last[1], step: f.step, amount: f.step, unit: 'session', forecast: f, target: null, model: section.model ?? null, engine: section.engine ?? null }));
  });
}

function macroCalls(section, madeAt) {
  return (section?.series ?? []).flatMap((s) => {
    const last = lastPoint(s?.history, PERIOD);
    const months = MONTHS_PER_STEP[s?.frequency];
    if (!last || !months || typeof s?.key !== 'string') return [];
    return (Array.isArray(s.forecast) ? s.forecast : []).filter(validStep).map((f, i) => numericCall({
      series: 'macro', instrument: s.key, madeAt, issued: last[0], base: last[1], step: i + 1, amount: (i + 1) * months, unit: 'month',
      forecast: f, target: PERIOD.test(f.period) ? f.period : null, model: section.model ?? null, engine: section.engine ?? null,
    }));
  });
}

/** The numeric calls in a forecasts.json document (or any { generatedAt, daily, macro } with those sections). */
export function callsFromForecasts(forecasts) {
  const madeAt = forecasts?.generatedAt;
  if (!isNum(madeAt)) return [];
  return [...dailyCalls(forecasts.daily, madeAt), ...macroCalls(forecasts.macro, madeAt)];
}

/** The stance calls in briefings/hourly/index.json: market editions with a known stance and a timestamp. */
export function callsFromBriefings(index) {
  return (Array.isArray(index) ? index : [])
    .filter((e) => typeof e?.fileName === 'string' && typeof e?.edition === 'string' && isNum(e?.timestamp) && Object.hasOwn(STANCE_CALL, e?.stance))
    .map((e) => ({
      id: `briefing:${e.fileName}`,
      kind: 'stance', instrument: NIFTY, madeAt: e.timestamp, edition: e.edition,
      horizon: { unit: 'session', amount: 1 },
      stance: e.stance, call: STANCE_CALL[e.stance], model: STANCE_MODEL,
    }));
}

const sortKeys = (v) => {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
};
const chainHash = (prev, body) => crypto.createHash('sha256').update(`${prev}\n${JSON.stringify(sortKeys(body))}`).digest('hex');

/** { ok: true } when every record's hash follows from the one before; otherwise { ok: false, brokenAt: index }. */
export function verifyChain(records) {
  let prev = GENESIS;
  for (let i = 0; i < records.length; i += 1) {
    const { prev: claimed, hash, ...body } = records[i];
    if (claimed !== prev || hash !== chainHash(prev, body)) return { ok: false, brokenAt: i };
    prev = hash;
  }
  return { ok: true };
}

/** Every record of a chain file with the hash of the last one; throws if the file is damaged or edited. */
export function readChain(file) {
  const name = path.basename(file);
  if (!fs.existsSync(file)) return { records: [], head: GENESIS };
  const text = fs.readFileSync(file, 'utf8');
  if (text && !text.endsWith('\n')) throw new Error(`${name} ends mid-line; it needs repair before more records can be added`);
  const records = text.split('\n').filter(Boolean).map((line, i) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(`${name} line ${i + 1} is not JSON`);
    }
  });
  const check = verifyChain(records);
  if (!check.ok) throw new Error(`${name} fails verification at record ${check.brokenAt + 1}`);
  return { records, head: records.at(-1)?.hash ?? GENESIS };
}

/**
 * Appends the bodies whose id is not in the file yet, each chained to the one before. Existing lines are
 * never touched. Returns { appended, total, head }; throws (changing nothing) if the file fails verification.
 */
export function appendNew(file, bodies) {
  const { records, head } = readChain(file);
  const known = new Set(records.map((r) => r.id));
  const fresh = bodies.filter((b) => !known.has(b.id) && known.add(b.id));
  let prev = head;
  const lines = fresh.map((body) => {
    const hash = chainHash(prev, body);
    const line = JSON.stringify({ ...body, prev, hash });
    prev = hash;
    return line;
  });
  if (lines.length > 0) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${lines.join('\n')}\n`);
  }
  return { appended: fresh.length, total: records.length + fresh.length, head: prev };
}
