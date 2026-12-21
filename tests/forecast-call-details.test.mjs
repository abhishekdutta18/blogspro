/**
 * The scorecard's per-call details: forecast-ledger.jsonl (every recorded call) joined with
 * forecast-grades.jsonl (the outcomes) into one row per call, with a status a reader can filter on.
 * Both files are network data, so unreadable lines and malformed records are dropped, never thrown on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonl, callDetails, filterCalls, typeCounts, STATUS, CALL_TYPE } from '../frontend/src/lib/scorecard-calls.js';

const MADE = Date.parse('2026-12-17T01:31:00Z');
const daily = (over = {}) => ({
  id: 'forecast:daily:NSE:NIFTY:2026-12-16:1', kind: 'numeric', series: 'daily', instrument: 'NSE:NIFTY', madeAt: MADE,
  issued: '2026-12-16', base: 25670, horizon: { unit: 'session', amount: 1 }, step: 1, value: 25740, lower: 25430, upper: 26030,
  target: null, model: 'TimesFM 2.0 (Google, via BigQuery AI.FORECAST)', ...over,
});
const macro = (over = {}) => ({
  id: 'forecast:macro:cpi:2026-11:3', kind: 'numeric', series: 'macro', instrument: 'cpi', madeAt: MADE, issued: '2026-11', base: 6.17,
  horizon: { unit: 'month', amount: 3 }, step: 3, value: 5.46, lower: 4.33, upper: 6.55, target: '2027-02',
  model: 'TimesFM 2.0 (Google, via BigQuery AI.FORECAST)', ...over,
});
const stance = (over = {}) => ({
  id: 'briefing:a.html', kind: 'stance', instrument: 'NSE:NIFTY', madeAt: MADE, edition: 'close', horizon: { unit: 'session', amount: 1 },
  stance: 'bullish', call: 'up', model: 'Briefing house view (AI view board)', ...over,
});
const grade = (id, over = {}) => ({ id, gradedAt: MADE + 1, target: '2026-12-17', actual: 25800, base: 25670, ...over });

test('parseJsonl keeps the lines that are JSON objects and drops the rest', () => {
  const text = `${JSON.stringify({ a: 1 })}\n\nnot json\n[1,2]\n${JSON.stringify({ b: 2 })}\n`;
  assert.deepEqual(parseJsonl(text), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(parseJsonl(''), []);
  assert.deepEqual(parseJsonl(null), []);
});

test('a numeric call with no grade is waiting, and says which session it waits for', () => {
  const [row] = callDetails([daily({ step: 3 })], []);
  assert.equal(row.status, STATUS.waiting);
  assert.equal(row.series, 'Nifty 50');
  assert.equal(row.target, '3 sessions after 16 Dec 2026');
  assert.equal(row.call, '25,740 (25,430–26,030)');
  assert.equal(row.outcome, '');
});

test('a macro call names its target month', () => {
  const [row] = callDetails([macro()], []);
  assert.equal(row.series, 'CPI inflation');
  assert.equal(row.target, 'Feb 2027');
  assert.equal(row.status, STATUS.waiting);
});

test('a graded numeric call is a hit when it called the direction, with the error and the range', () => {
  const call = daily();
  const [row] = callDetails([call], [grade(call.id)]);
  assert.equal(row.status, STATUS.hit);
  assert.equal(row.outcome, '25,800 on 17 Dec 2026');
  assert.match(row.detail, /error 0\.2%/);
  assert.match(row.detail, /inside the range/);
});

test('a graded numeric call that went the other way is a miss, and one outside its range says so', () => {
  const call = daily();
  const [row] = callDetails([call], [grade(call.id, { actual: 25200 })]);
  assert.equal(row.status, STATUS.miss);
  assert.match(row.detail, /outside the range/);
});

test('an outcome equal to the base has no direction to call', () => {
  const call = daily();
  const [row] = callDetails([call], [grade(call.id, { actual: 25670 })]);
  assert.equal(row.status, STATUS.flat);
});

test('a graded call published after its target day is late: shown, not counted', () => {
  const call = daily();
  const [row] = callDetails([call], [grade(call.id, { late: true })]);
  assert.equal(row.status, STATUS.late);
  assert.match(row.detail, /not counted/i);
});

test('stances: up is a hit on a rise, a neutral stance is never scored, an ungraded one waits', () => {
  const up = stance({ id: 'briefing:up' });
  const down = stance({ id: 'briefing:down', call: 'down', stance: 'cautious' });
  const none = stance({ id: 'briefing:none', call: 'none', stance: 'neutral' });
  const open = stance({ id: 'briefing:open' });
  const rows = callDetails([up, down, none, open], [grade(up.id), grade(down.id), grade(none.id)]);
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(byId['briefing:up'].status, STATUS.hit);
  assert.equal(byId['briefing:up'].call, 'Bullish (up)');
  assert.equal(byId['briefing:down'].status, STATUS.miss);
  assert.equal(byId['briefing:none'].status, STATUS.neutral);
  assert.equal(byId['briefing:open'].status, STATUS.waiting);
});

test('rows are newest first, waiting calls after graded ones of the same age, and malformed calls are dropped', () => {
  const older = daily({ id: 'old', madeAt: MADE - 86_400_000 });
  const rows = callDetails([older, daily(), { id: 5 }, null, { kind: 'numeric' }], []);
  assert.deepEqual(rows.map((r) => r.id), ['forecast:daily:NSE:NIFTY:2026-12-16:1', 'old']);
});

test('a call whose instrument is not a plain symbol is dropped, not shown', () => {
  assert.deepEqual(callDetails([daily({ instrument: '<img src=x>' })], []), []);
});

test('each row carries the type of its call: daily price forecast, monthly macro forecast or briefing stance', () => {
  const rows = callDetails([daily(), macro(), stance()], []);
  const byId = Object.fromEntries(rows.map((r) => [r.id, r.type]));
  assert.equal(byId['forecast:daily:NSE:NIFTY:2026-12-16:1'], CALL_TYPE.daily);
  assert.equal(byId['forecast:macro:cpi:2026-11:3'], CALL_TYPE.macro);
  assert.equal(byId['briefing:a.html'], CALL_TYPE.stance);
});

test('filterCalls narrows by type and status together, and "all" leaves a dimension open', () => {
  const d = daily({ id: 'd' });
  const m = macro({ id: 'm' });
  const s = stance({ id: 's' });
  const rows = callDetails([d, m, s], [grade('d'), grade('s')]);
  assert.equal(filterCalls(rows, { type: 'all', status: 'all' }).length, 3);
  assert.deepEqual(filterCalls(rows, { type: CALL_TYPE.daily }).map((r) => r.id), ['d']);
  assert.deepEqual(filterCalls(rows, { type: 'all', status: STATUS.waiting }).map((r) => r.id), ['m']);
  assert.deepEqual(filterCalls(rows, { type: CALL_TYPE.macro, status: STATUS.hit }), []);
});

test('typeCounts counts rows per type', () => {
  const rows = callDetails([daily({ id: 'a' }), daily({ id: 'b' }), stance({ id: 'c' })], []);
  assert.deepEqual(typeCounts(rows), { [CALL_TYPE.daily]: 2, [CALL_TYPE.stance]: 1 });
});
