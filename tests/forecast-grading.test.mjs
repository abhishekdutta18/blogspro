/**
 * Grading and scorecard: calls are graded once the outcome exists (the k-th later close for daily steps, the
 * named period for macro, the next Nifty close after the last known one for stances), grades are never
 * redone, and the scorecard reports hit rate, error against a no-change baseline and interval coverage
 * per model and per horizon, each with its sample size and a too-early flag under 30 graded calls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeCalls, historiesOf, stanceWindow } from '../scripts/lib/home-forecasts/grade.js';
import { summarize, MIN_GRADED_CALLS } from '../scripts/lib/home-forecasts/scorecard.js';
import { callsFromForecasts, callsFromBriefings, NIFTY } from '../scripts/lib/home-forecasts/ledger.js';

const NOW = Date.parse('2026-12-10T01:30:00Z');
const niftyHistory = [['2026-11-26', 99], ['2026-11-27', 100], ['2026-11-30', 102], ['2026-12-01', 98]];
const doc = (over = {}) => ({
  generatedAt: NOW,
  daily: { series: [{ id: NIFTY, history: niftyHistory, forecast: [] }] },
  macro: { series: [{ key: 'cpi', frequency: 'monthly', history: [['2026-09', 5], ['2026-10', 6], ['2026-11', 6.4]], forecast: [] }] },
  ...over,
});

const numericCalls = () => callsFromForecasts({
  generatedAt: Date.parse('2026-11-28T01:30:00Z'),
  daily: { model: 'M', engine: 'e', series: [{ id: NIFTY, history: [['2026-11-27', 100]], forecast: [1, 2, 3].map((n) => ({ step: n, value: 100 + n, lower: 99, upper: 110 })) }] },
  macro: { model: 'M', engine: 'e', series: [{ key: 'cpi', frequency: 'monthly', history: [['2026-10', 6]], forecast: [{ period: '2026-11', value: 6.5, lower: 5.5, upper: 7.5 }, { period: '2026-12', value: 6.6, lower: 5.5, upper: 7.7 }] }] },
});

test('gradeCalls grades the k-th later close and the named period, and leaves unreached steps open', () => {
  const grades = gradeCalls({ calls: numericCalls(), gradedIds: new Set(), histories: historiesOf(doc()), now: NOW });
  const byId = Object.fromEntries(grades.map((g) => [g.id, g]));
  assert.deepEqual(Object.keys(byId).sort(), [
    'forecast:daily:NSE:NIFTY:2026-11-27:1', 'forecast:daily:NSE:NIFTY:2026-11-27:2', 'forecast:macro:cpi:2026-10:1',
  ].sort(), 'step 3 and the December period have no outcome yet');
  assert.deepEqual(byId['forecast:daily:NSE:NIFTY:2026-11-27:1'], { id: 'forecast:daily:NSE:NIFTY:2026-11-27:1', gradedAt: NOW, target: '2026-11-30', actual: 102, base: 100 });
  assert.equal(byId['forecast:daily:NSE:NIFTY:2026-11-27:2'].actual, 98);
  assert.deepEqual([byId['forecast:macro:cpi:2026-10:1'].target, byId['forecast:macro:cpi:2026-10:1'].actual], ['2026-11', 6.4]);
});

test('gradeCalls never regrades a call and ignores series it has no history for', () => {
  const calls = numericCalls();
  const first = gradeCalls({ calls, gradedIds: new Set(), histories: historiesOf(doc()), now: NOW });
  const done = new Set(first.map((g) => g.id));
  assert.deepEqual(gradeCalls({ calls, gradedIds: done, histories: historiesOf(doc()), now: NOW }), []);
  assert.deepEqual(gradeCalls({ calls, gradedIds: new Set(), histories: new Map(), now: NOW }), []);
});

test('stanceWindow takes the latest close known at publish time and the next close after it', () => {
  const at = (iso) => Date.parse(iso);
  // 15:30 IST is 10:00 UTC. A morning brief (09:30 IST) knows Thursday's close and is judged on Friday's.
  assert.deepEqual(stanceWindow(at('2026-11-27T04:00:00Z'), niftyHistory), { base: ['2026-11-26', 99], target: ['2026-11-27', 100] });
  // An evening brief (22:00 IST) on Friday knows Friday's close; the next session is Monday.
  assert.deepEqual(stanceWindow(at('2026-11-27T16:30:00Z'), niftyHistory), { base: ['2026-11-27', 100], target: ['2026-11-30', 102] });
  assert.equal(stanceWindow(at('2026-12-01T16:30:00Z'), niftyHistory), null, 'no later close yet');
  assert.equal(stanceWindow(at('2026-11-01T04:00:00Z'), niftyHistory), null, 'no close before it was made');
});

const briefing = (fileName, stance, iso) => ({ type: 'briefing', fileName, edition: 'morning', stance, timestamp: Date.parse(iso) });

test('gradeCalls grades stances against Nifty closes and records the window it used', () => {
  const calls = callsFromBriefings([
    briefing('a.html', 'cautious', '2026-11-27T04:00:00Z'),
    briefing('b.html', 'bullish', '2026-11-27T16:30:00Z'),
    briefing('c.html', 'bullish', '2026-12-01T16:30:00Z'),
  ]);
  const grades = gradeCalls({ calls, gradedIds: new Set(), histories: historiesOf(doc()), now: NOW });
  assert.deepEqual(grades.map((g) => [g.id, g.base, g.target, g.actual]), [
    ['briefing:a.html', 99, '2026-11-27', 100],
    ['briefing:b.html', 100, '2026-11-30', 102],
  ]);
});

/** A numeric call with its grade, for summarize. */
let seq = 0;
function numeric({ model = 'M', amount = 1, unit = 'session', base = 100, value, actual, spread = 2.5 }) {
  seq += 1;
  const call = { id: `n${seq}`, kind: 'numeric', series: unit === 'month' ? 'macro' : 'daily', instrument: 'X', madeAt: NOW, issued: 'd', base, horizon: { unit, amount }, value, lower: value - spread, upper: value + spread, model };
  return { call, grade: { id: call.id, gradedAt: NOW, target: 't', actual, base } };
}
function stance({ call: direction, stance: name, base = 100, actual, model = 'House' }) {
  seq += 1;
  const call = { id: `s${seq}`, kind: 'stance', instrument: NIFTY, madeAt: NOW, horizon: { unit: 'session', amount: 1 }, stance: name, call: direction, model };
  return { call, grade: { id: call.id, gradedAt: NOW, target: 't', actual, base } };
}
const run = (pairs, extra = {}) => summarize({ calls: pairs.map((p) => p.call), grades: pairs.map((p) => p.grade), confidence: 0.8, now: NOW, ledger: { head: 'h', total: pairs.length }, ...extra });

test('summarize computes direction, error against no-change, and coverage with a sample size for each', () => {
  const summary = run([
    numeric({ value: 102, actual: 104 }),
    numeric({ value: 98, actual: 96 }),
    numeric({ value: 101, actual: 100 }),
    numeric({ value: 100, actual: 103 }),
  ]);
  const row = summary.horizons[0];
  assert.equal(row.n, 4);
  assert.deepEqual(row.direction, { n: 3, hits: 2, rate: 0.6667, tooEarly: true }, 'a flat outcome has no direction; a call of no move misses a move');
  assert.deepEqual(row.error, { n: 4, pct: 0.02, baselinePct: 0.0275, skill: 0.2727, tooEarly: true });
  assert.deepEqual(row.coverage, { n: 4, hits: 3, rate: 0.75, tooEarly: true });
  assert.equal(row.stance, null);
  assert.deepEqual(summary.models[0].horizon, null);
  assert.equal(summary.models[0].label, 'All horizons');
});

test('rows are too early to judge under 30 graded calls and judged at 30', () => {
  const batch = (count) => Array.from({ length: count }, () => numeric({ value: 102, actual: 104 }));
  assert.equal(MIN_GRADED_CALLS, 30);
  assert.equal(run(batch(29)).horizons[0].tooEarly, true);
  const thirty = run(batch(30)).horizons[0];
  assert.equal(thirty.tooEarly, false);
  assert.equal(thirty.direction.tooEarly, false);
  assert.equal(run(batch(30)).minCalls, 30);
});

test('summarize groups by model and by horizon, keeping every group visible', () => {
  const summary = run([
    numeric({ model: 'A', amount: 1, value: 101, actual: 102 }),
    numeric({ model: 'A', amount: 2, value: 101, actual: 99 }),
    numeric({ model: 'A', amount: 3, unit: 'month', value: 6, base: 5, actual: 6.2 }),
    numeric({ model: 'B', amount: 1, value: 101, actual: 102 }),
  ]);
  assert.deepEqual(summary.horizons.map((r) => [r.model, r.label, r.n]), [['A', '1 session', 1], ['A', '2 sessions', 1], ['A', '3 months', 1], ['B', '1 session', 1]]);
  assert.deepEqual(summary.models.map((r) => [r.model, r.n]), [['A', 3], ['B', 1]]);
});

test('stance rows grade up and down calls, report neutrals apart, and show an always-up baseline', () => {
  const summary = run([
    stance({ call: 'up', stance: 'bullish', actual: 105 }),
    stance({ call: 'up', stance: 'constructive', actual: 95 }),
    stance({ call: 'down', stance: 'cautious', actual: 95 }),
    stance({ call: 'down', stance: 'cautious', actual: 100 }),
    stance({ call: 'none', stance: 'neutral', actual: 101 }),
  ]);
  const row = summary.horizons[0];
  assert.equal(row.kind, 'stance');
  assert.equal(row.n, 5);
  assert.deepEqual(row.direction, { n: 3, hits: 2, rate: 0.6667, tooEarly: true });
  assert.deepEqual(row.stance, { neutral: 1, alwaysUp: { n: 3, hits: 1, rate: 0.3333 } });
  assert.equal(row.error, null);
  assert.equal(row.coverage, null);
});

test('summarize reports the ledger, counts only graded calls, and copes with nothing', () => {
  const graded = numeric({ value: 102, actual: 104 });
  const open = numeric({ value: 102, actual: 104 }).call;
  const summary = summarize({ calls: [graded.call, open], grades: [graded.grade, { id: 'unknown', gradedAt: NOW, target: 't', actual: 1, base: 1 }], confidence: 0.8, now: NOW, ledger: { head: 'abc', total: 2 } });
  assert.deepEqual(summary.ledger, { calls: 2, graded: 1, late: 0, head: 'abc', firstMadeAt: NOW });
  assert.equal(summary.generatedAt, NOW);
  assert.equal(summary.confidence, 0.8);
  const empty = summarize({ calls: [], grades: [], confidence: 0.8, now: NOW, ledger: { head: 'h', total: 0 } });
  assert.deepEqual([empty.models, empty.horizons, empty.ledger.firstMadeAt], [[], [], null]);
});

const oneCall = (instrument, issued, step, madeAt = `${issued}T16:00:00Z`) => ({
  id: `${instrument}:${issued}:${step}`, kind: 'numeric', series: 'daily', instrument, issued, step, base: 100, madeAt: Date.parse(madeAt),
});
const gradeOn = (call, history) => gradeCalls({ calls: [call], gradedIds: new Set(), histories: new Map([[`daily:${call.instrument}`, history]]), now: NOW });

test('a session missing from the history holds the grade back instead of shifting it to the next day', () => {
  // Monday 30 Nov is missing while Tuesday is there: Yahoo has not filled it in yet.
  const gap = [['2026-11-27', 100], ['2026-12-01', 98]];
  assert.deepEqual(gradeOn(oneCall(NIFTY, '2026-11-27', 1), gap), []);
  const stances = callsFromBriefings([briefing('g.html', 'bullish', '2026-11-27T16:30:00Z')]);
  assert.deepEqual(gradeCalls({ calls: stances, gradedIds: new Set(), histories: new Map([[`daily:${NIFTY}`, gap]]), now: NOW }), []);
  // Once it arrives the call is graded on the day it named.
  assert.equal(gradeOn(oneCall(NIFTY, '2026-11-27', 1), [['2026-11-27', 100], ['2026-11-30', 102], ['2026-12-01', 98]])[0].target, '2026-11-30');
});

test('exchange holidays and weekends are not sessions; round-the-clock markets count every day', () => {
  // 24 Nov 2026 is an NSE holiday.
  const around = [['2026-11-23', 100], ['2026-11-25', 103]];
  assert.equal(gradeOn(oneCall(NIFTY, '2026-11-23', 1), around)[0].target, '2026-11-25');
  const weekend = [['2026-11-27', 100], ['2026-11-28', 101], ['2026-11-30', 102]];
  assert.equal(gradeOn(oneCall('BTCUSDT', '2026-11-27', 1), weekend)[0].target, '2026-11-28');
  assert.equal(gradeOn(oneCall('USDINR', '2026-11-27', 1), weekend)[0].target, '2026-11-30');
});

test('a weekday still missing a week later was not a session at all', () => {
  const history = [['2026-11-25', 100], ['2026-11-27', 101], ['2026-12-04', 105]]; // 26 Nov never appears
  assert.equal(gradeOn(oneCall('SPX', '2026-11-25', 1), history)[0].target, '2026-11-27');
});

test('a forecast published after its target day is flagged late and not counted', () => {
  const history = [['2026-11-27', 100], ['2026-11-30', 102], ['2026-12-01', 98]];
  const late = oneCall(NIFTY, '2026-11-27', 1, '2026-12-01T01:30:00Z'); // 30 Nov had already closed
  const [grade] = gradeOn(late, history);
  assert.equal(grade.late, true);
  assert.equal(gradeOn(oneCall(NIFTY, '2026-11-27', 2, '2026-12-01T01:30:00Z'), history)[0].late, undefined, 'the 1 Dec session had not opened');
  const call = { ...late, model: 'M', horizon: { unit: 'session', amount: 1 }, value: 101, lower: 90, upper: 110 };
  const summary = summarize({ calls: [call], grades: [grade], confidence: 0.8, now: NOW, ledger: { head: 'h', total: 1 } });
  assert.deepEqual([summary.ledger.graded, summary.ledger.late, summary.horizons], [0, 1, []]);
});
