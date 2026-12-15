/**
 * Forecast scorecard tests: forecasts are recorded once per issue date, resolved against closes that arrive
 * later (k-th later session for daily, named period for macro), never rewritten once resolved, and graded
 * against a "no change" baseline, interval coverage and direction.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  recordForecasts, resolveActuals, summarize, updateScorecard, MIN_GRADED_POINTS, RETENTION_MS,
} from '../scripts/lib/home-forecasts/scorecard.js';
import { publishHomeForecasts } from '../scripts/publish-home-forecasts.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-01T01:30:00Z');

/** A forecasts.json document with one daily series (issued after `lastClose`) and one monthly macro series. */
function doc({ closes, steps, macroHistory = [['2026-09', 5], ['2026-10', 6]], macroForecast = [] }) {
  return {
    generatedAt: NOW,
    confidence: 0.8,
    daily: { horizon: steps.length, engine: 'bigquery', series: [{ id: 'NSE:NIFTY', history: closes, forecast: steps }] },
    macro: { horizon: macroForecast.length, engine: 'bigquery', series: [{ key: 'cpi', label: 'CPI', frequency: 'monthly', history: macroHistory, forecast: macroForecast }] },
  };
}
const step = (n, value, lower, upper) => ({ step: n, value, lower, upper });
const issuedDoc = () => doc({
  closes: [['2026-11-27', 100]],
  steps: [step(1, 101, 99, 103), step(2, 102, 99, 105), step(3, 103, 99, 107)],
  macroForecast: [{ period: '2026-11', value: 6.5, lower: 5.5, upper: 7.5 }],
});

test('recordForecasts stores one entry per series and issue date, anchored on the last close', () => {
  const entries = recordForecasts([], issuedDoc(), NOW);
  assert.equal(entries.length, 2);
  const daily = entries.find((e) => e.kind === 'daily');
  assert.deepEqual({ id: daily.id, issued: daily.issued, base: daily.base, engine: daily.engine }, { id: 'NSE:NIFTY', issued: '2026-11-27', base: 100, engine: 'bigquery' });
  assert.deepEqual(daily.steps.map((s) => [s.step, s.actual]), [[1, null], [2, null], [3, null]]);
  const macro = entries.find((e) => e.kind === 'macro');
  assert.deepEqual({ id: macro.id, issued: macro.issued, base: macro.base }, { id: 'cpi', issued: '2026-10', base: 6 });
  assert.equal(macro.steps[0].target, '2026-11');
  assert.equal(macro.label, 'CPI', 'macro series keep their display label');
  assert.equal(daily.label, null);
});

test('recordForecasts does not duplicate a forecast re-published with the same last close, and does not mutate', () => {
  const first = recordForecasts([], issuedDoc(), NOW);
  const frozen = JSON.stringify(first);
  const again = recordForecasts(first, issuedDoc(), NOW + DAY);
  assert.equal(again.length, 2);
  assert.equal(JSON.stringify(first), frozen, 'input entries are untouched');
  const next = recordForecasts(first, doc({ closes: [['2026-11-30', 104]], steps: [step(1, 105, 103, 107)] }), NOW + DAY);
  assert.equal(next.filter((e) => e.kind === 'daily').length, 2, 'a new last close is a new forecast');
});

test('recordForecasts skips series without history and malformed steps', () => {
  const broken = doc({ closes: [], steps: [step(1, 101, 99, 103)] });
  assert.equal(recordForecasts([], broken, NOW).filter((e) => e.kind === 'daily').length, 0);
  const bad = doc({ closes: [['2026-11-27', 100]], steps: [step(1, 101, 99, 103), { step: 2, value: 'x' }] });
  assert.equal(recordForecasts([], bad, NOW).find((e) => e.kind === 'daily').steps.length, 1);
});

test('resolveActuals fills step k with the k-th close after the issue date and leaves unreached steps open', () => {
  const entries = recordForecasts([], issuedDoc(), NOW);
  const later = doc({
    closes: [['2026-11-26', 99], ['2026-11-27', 100], ['2026-11-30', 102], ['2026-12-01', 98]],
    steps: [step(1, 1, 0, 2)],
    macroHistory: [['2026-10', 6], ['2026-11', 6.4]],
  });
  const resolved = resolveActuals(entries, later);
  const daily = resolved.find((e) => e.kind === 'daily');
  assert.deepEqual(daily.steps.map((s) => [s.target, s.actual]), [['2026-11-30', 102], ['2026-12-01', 98], [undefined, null]].map(([t, a]) => [t ?? null, a]));
  assert.equal(resolved.find((e) => e.kind === 'macro').steps[0].actual, 6.4);
  assert.equal(entries.find((e) => e.kind === 'daily').steps[0].actual, null, 'input entries are untouched');
});

test('a resolved step is never rewritten by later (revised) history', () => {
  const resolved = resolveActuals(recordForecasts([], issuedDoc(), NOW), doc({ closes: [['2026-11-27', 100], ['2026-11-30', 102]], steps: [step(1, 1, 0, 2)] }));
  const revised = resolveActuals(resolved, doc({ closes: [['2026-11-27', 100], ['2026-11-30', 555]], steps: [step(1, 1, 0, 2)] }));
  assert.equal(revised.find((e) => e.kind === 'daily').steps[0].actual, 102);
});

/** Scored entries for one series: every step already resolved. */
const scored = (id, issued, base, rows) => ({
  kind: 'daily', id, issued, base, engine: 'local', issuedAt: NOW,
  steps: rows.map(([n, value, lower, upper, actual], i) => ({ step: n ?? i + 1, value, lower, upper, target: `t${i}`, actual })),
});

test('summarize grades accuracy against the no-change baseline, coverage and direction', () => {
  // Model: 110 vs actual 110 (exact, up), 90 vs 90 (exact, down). Baseline 100 is off by 10 both times.
  const good = Array.from({ length: MIN_GRADED_POINTS }, (_, i) => scored('GOOD', `d${i}`, 100, [[1, i % 2 ? 90 : 110, 85, 115, i % 2 ? 90 : 110]]));
  // Model sits on the baseline and the actual moves: no skill, interval too narrow to hold the move.
  const flat = Array.from({ length: MIN_GRADED_POINTS }, (_, i) => scored('FLAT', `d${i}`, 100, [[1, 100, 99, 101, i % 2 ? 90 : 110]]));
  const summary = summarize([...good, ...flat], 0.8);
  const byId = Object.fromEntries(summary.series.map((s) => [s.id, s]));
  assert.equal(byId.GOOD.n, MIN_GRADED_POINTS);
  assert.equal(byId.GOOD.mae, 0);
  assert.equal(byId.GOOD.naiveMae, 10);
  assert.equal(byId.GOOD.skill, 1);
  assert.equal(byId.GOOD.hitRate, 1);
  assert.equal(byId.GOOD.coverage, 1);
  assert.equal(byId.GOOD.accuracy, 'beats-naive');
  assert.equal(byId.GOOD.calibration, 'too-wide');
  assert.equal(byId.FLAT.skill, 0);
  assert.equal(byId.FLAT.coverage, 0);
  assert.equal(byId.FLAT.accuracy, 'trails-naive', 'matching the baseline is not beating it');
  assert.equal(byId.FLAT.calibration, 'too-narrow');
  assert.equal(summary.minPoints, MIN_GRADED_POINTS, 'the page needs the threshold to explain a pending grade');
  assert.equal(summary.overall.beatsNaive, 1);
  assert.equal(summary.overall.graded, 2);
});

test('summarize carries the display label of a series', () => {
  const entry = { ...scored('cpi', 'p0', 5, [[1, 5, 4, 6, 5.5]]), kind: 'macro', label: 'CPI inflation' };
  assert.equal(summarize([entry], 0.8).series[0].label, 'CPI inflation');
  assert.equal(summarize([scored('X', 'd0', 1, [[1, 1, 0, 2, 1]])], 0.8).series[0].label, null);
});

test('summarize holds back a grade until enough points are scored, and ignores unresolved steps', () => {
  const few = [scored('NEW', 'd0', 100, [[1, 101, 99, 103, 102]]), { ...scored('OPEN', 'd1', 100, [[1, 101, 99, 103, null]]) }];
  const summary = summarize(few, 0.8);
  const open = summary.series.find((s) => s.id === 'OPEN');
  assert.equal(open, undefined, 'a series with nothing resolved is not listed');
  const only = summary.series.find((s) => s.id === 'NEW');
  assert.equal(only.n, 1);
  assert.equal(only.accuracy, 'pending');
  assert.equal(only.calibration, 'pending');
  assert.equal(summary.overall.graded, 0);
});

test('summarize handles a flat move (no direction) and a zero actual (no percent error)', () => {
  const entries = Array.from({ length: MIN_GRADED_POINTS }, (_, i) => scored('Z', `d${i}`, 0, [[1, 0.5, -1, 1, 0]]));
  const z = summarize(entries, 0.8).series[0];
  assert.equal(z.hitRate, null);
  assert.equal(z.mape, null);
  assert.equal(z.mae, 0.5);
  assert.equal(z.skill, null, 'a baseline with no error has no skill ratio');
});

test('updateScorecard records, resolves and prunes old entries in one pass', () => {
  const old = { ...scored('OLD', 'd0', 100, [[1, 101, 99, 103, 102]]), issuedAt: NOW - RETENTION_MS - DAY };
  const first = updateScorecard({ ledger: { entries: [old] }, forecasts: issuedDoc(), now: NOW });
  assert.ok(!first.ledger.entries.some((e) => e.id === 'OLD'), 'entries past retention are dropped');
  assert.equal(first.ledger.entries.length, 2);
  assert.equal(first.summary.generatedAt, NOW);
  const next = updateScorecard({
    ledger: first.ledger,
    forecasts: doc({ closes: [['2026-11-27', 100], ['2026-11-30', 102]], steps: [step(1, 1, 0, 2)] }),
    now: NOW + DAY,
  });
  assert.equal(next.summary.series.find((s) => s.id === 'NSE:NIFTY').n, 1);
});

test('updateScorecard tolerates a missing ledger and a forecast file with no sections', () => {
  const { ledger, summary } = updateScorecard({ ledger: null, forecasts: { generatedAt: NOW }, now: NOW });
  assert.deepEqual(ledger.entries, []);
  assert.deepEqual(summary.series, []);
});

test('publishHomeForecasts writes the ledger and scorecard next to forecasts.json, and a scoring failure never blocks the forecast', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-scorecard-'));
  const out = path.join(dir, 'forecasts.json');
  const now = Date.parse('2026-11-23T12:00:00Z');
  const closes = Array.from({ length: 40 }, (_, i) => (now - (40 - i) * DAY) / 1000);
  const chart = { chart: { result: [{ timestamp: closes, indicators: { quote: [{ close: closes.map((_, i) => 100 + i) }] } }] } };
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => chart });
  const fields = ['id', 'forecast_value', 'prediction_interval_lower_bound', 'prediction_interval_upper_bound'].map((name) => ({ name }));
  const query = async (body) => {
    const ids = [...new Set(body.queryParameters[0].parameterValue.arrayValues.map((r) => r.structValues.id.value))];
    return { jobComplete: true, schema: { fields }, rows: ids.flatMap((id) => [1, 2, 3, 4, 5].map((k) => ({ f: [id, 140 + k, 130, 150].map((v) => ({ v })) }))) };
  };
  const result = await publishHomeForecasts({ out, fetchImpl, query, now });
  assert.equal(result.written, true);
  const ledger = JSON.parse(fs.readFileSync(path.join(dir, 'forecast-ledger.json'), 'utf8'));
  const scorecard = JSON.parse(fs.readFileSync(path.join(dir, 'forecast-scorecard.json'), 'utf8'));
  assert.ok(ledger.entries.length > 0);
  assert.equal(scorecard.generatedAt, now);
  assert.deepEqual(scorecard.series, [], 'nothing is scoreable on the first run');

  fs.writeFileSync(path.join(dir, 'forecast-ledger.json'), '{"entries": "not a list"}');
  const second = await publishHomeForecasts({ out, fetchImpl, query, now: now + DAY });
  assert.equal(second.written, true, 'a damaged ledger is rebuilt, not fatal');
});
