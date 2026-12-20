/**
 * Forecast ledger: every published call is recorded once (deduped by id) in an append-only, hash-chained
 * JSON Lines file, so a past call cannot be edited, dropped or reordered without the chain breaking.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  callsFromForecasts, callsFromBriefings, appendNew, readChain, verifyChain, GENESIS, STANCE_CALL, NIFTY,
} from '../scripts/lib/home-forecasts/ledger.js';
import { STANCES } from '../scripts/lib/market-edition/view-board.js';

const MADE_AT = Date.parse('2026-12-01T01:30:00Z');
const step = (n, value, lower, upper) => ({ step: n, value, lower, upper });
const forecasts = () => ({
  generatedAt: MADE_AT,
  daily: {
    engine: 'bigquery', model: 'TimesFM 2.0 (Google, via BigQuery AI.FORECAST)',
    series: [{ id: 'NSE:NIFTY', history: [['2026-11-26', 99], ['2026-11-27', 100]], forecast: [step(1, 101, 99, 103), step(2, 102, 99, 105)] }],
  },
  macro: {
    engine: 'local', model: 'TimesFM 2.0 (local)',
    series: [{ key: 'cpi', label: 'CPI', frequency: 'quarterly', history: [['2026-04', 4.5], ['2026-07', 5], ['2026-10', 6]],
      forecast: [{ period: '2027-01', value: 6.5, lower: 5.5, upper: 7.5 }, { period: '2027-04', value: 6.8, lower: 5.5, upper: 8 }] }],
  },
});
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'forecast-ledger-'));

test('callsFromForecasts makes one call per series and step, anchored on the last observation', () => {
  const calls = callsFromForecasts(forecasts());
  assert.equal(calls.length, 4);
  const first = calls[0];
  assert.deepEqual(
    { id: first.id, kind: first.kind, instrument: first.instrument, madeAt: first.madeAt, issued: first.issued, base: first.base, horizon: first.horizon, value: first.value, model: first.model },
    { id: 'forecast:daily:NSE:NIFTY:2026-11-27:1', kind: 'numeric', instrument: 'NSE:NIFTY', madeAt: MADE_AT, issued: '2026-11-27', base: 100, horizon: { unit: 'session', amount: 1 }, value: 101, model: 'TimesFM 2.0 (Google, via BigQuery AI.FORECAST)' },
  );
  assert.equal(calls[1].horizon.amount, 2);
  const macro = calls.filter((c) => c.series === 'macro');
  assert.deepEqual(macro.map((c) => [c.id, c.horizon, c.target]), [
    ['forecast:macro:cpi:2026-10:1', { unit: 'month', amount: 3 }, '2027-01'],
    ['forecast:macro:cpi:2026-10:2', { unit: 'month', amount: 6 }, '2027-04'],
  ], 'a quarterly series looks three months per step');
  assert.equal(macro[0].engine, 'local');
});

test('callsFromForecasts skips series without history, malformed steps and unknown frequencies', () => {
  const doc = forecasts();
  doc.daily.series.push({ id: 'EMPTY', history: [], forecast: [step(1, 1, 0, 2)] });
  doc.daily.series[0].forecast.push({ step: 3, value: 'x', lower: 1, upper: 2 });
  doc.macro.series.push({ key: 'odd', frequency: 'weekly', history: [['2026-10', 1]], forecast: [{ period: '2026-11', value: 1, lower: 0, upper: 2 }] });
  assert.equal(callsFromForecasts(doc).length, 4);
  assert.deepEqual(callsFromForecasts({ daily: forecasts().daily }), [], 'a file with no timestamp records nothing');
  assert.deepEqual(callsFromForecasts(null), []);
});

test('callsFromBriefings records stances of market editions and ignores the rest', () => {
  const entry = (over) => ({ type: 'briefing', frequency: 'hourly', fileName: 'swarm-hourly-1.html', timestamp: MADE_AT, edition: 'morning', stance: 'cautious', ...over });
  const calls = callsFromBriefings([
    entry({}),
    entry({ fileName: 'swarm-hourly-2.html', stance: 'bullish', edition: 'close' }),
    entry({ fileName: 'swarm-hourly-3.html', stance: 'sideways' }),
    entry({ fileName: 'swarm-hourly-4.html', stance: undefined, edition: undefined }),
    entry({ fileName: 'swarm-hourly-5.html', timestamp: 'x' }),
    { type: 'briefing' },
  ]);
  assert.deepEqual(calls.map((c) => c.id), ['briefing:swarm-hourly-1.html', 'briefing:swarm-hourly-2.html']);
  const [cautious, bullish] = calls;
  assert.deepEqual(
    { kind: cautious.kind, instrument: cautious.instrument, horizon: cautious.horizon, call: cautious.call, stance: cautious.stance, madeAt: cautious.madeAt },
    { kind: 'stance', instrument: NIFTY, horizon: { unit: 'session', amount: 1 }, call: 'down', stance: 'cautious', madeAt: MADE_AT },
  );
  assert.equal(bullish.call, 'up');
  assert.equal(callsFromBriefings(null).length, 0);
});

test('every stance the view board can give has a directional call', () => {
  assert.deepEqual(Object.keys(STANCE_CALL).sort(), [...STANCES].sort());
  assert.deepEqual(STANCES.map((s) => STANCE_CALL[s]), ['down', 'down', 'none', 'up', 'up']);
});

test('appendNew writes a hash chain, dedupes by id and never rewrites earlier bytes', () => {
  const file = path.join(tmp(), 'data', 'ledger.jsonl');
  const calls = callsFromForecasts(forecasts());
  const first = appendNew(file, calls);
  assert.equal(first.appended, 4);
  const before = fs.readFileSync(file, 'utf8');
  assert.equal(before.split('\n').filter(Boolean).length, 4);
  assert.equal(readChain(file).records[0].prev, GENESIS);
  assert.equal(verifyChain(readChain(file).records).ok, true);

  const extra = { ...calls[0], id: 'forecast:daily:NSE:NIFTY:2026-11-28:1', issued: '2026-11-28' };
  const again = appendNew(file, [...calls, extra]);
  assert.equal(again.appended, 1, 'calls already in the ledger are not recorded twice');
  const after = fs.readFileSync(file, 'utf8');
  assert.ok(after.startsWith(before), 'earlier lines are byte-for-byte unchanged');
  assert.equal(appendNew(file, calls).appended, 0);
  assert.equal(appendNew(file, calls).head, again.head);
});

test('appendNew keeps the first call when the same id is offered again with different content', () => {
  const file = path.join(tmp(), 'ledger.jsonl');
  const [call] = callsFromForecasts(forecasts());
  appendNew(file, [call]);
  appendNew(file, [{ ...call, value: 999 }]);
  assert.equal(readChain(file).records.find((r) => r.id === call.id).value, call.value);
});

test('verifyChain catches an edited, deleted or reordered record', () => {
  const file = path.join(tmp(), 'ledger.jsonl');
  appendNew(file, callsFromForecasts(forecasts()));
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const check = (list) => verifyChain(list.map((l) => (typeof l === 'string' ? JSON.parse(l) : l)));
  assert.equal(check(lines).ok, true);
  const edited = [...lines];
  edited[1] = edited[1].replace('"value":102', '"value":150');
  assert.deepEqual(check(edited), { ok: false, brokenAt: 1 });
  assert.deepEqual(check([lines[0], lines[2], lines[3]]), { ok: false, brokenAt: 1 }, 'a deleted call breaks the chain');
  assert.equal(check([lines[1], lines[0], lines[2]]).ok, false, 'reordering breaks the chain');
  assert.equal(verifyChain([]).ok, true);
});

test('appendNew refuses to extend a tampered or truncated ledger', () => {
  const dir = tmp();
  const file = path.join(dir, 'ledger.jsonl');
  const calls = callsFromForecasts(forecasts());
  appendNew(file, calls.slice(0, 2));
  const original = fs.readFileSync(file, 'utf8');

  fs.writeFileSync(file, original.replace('"value":101', '"value":777'));
  assert.throws(() => appendNew(file, calls.slice(2)), /fails verification at record 1/);

  fs.writeFileSync(file, original.slice(0, -10));
  assert.throws(() => appendNew(file, calls.slice(2)), /ends mid-line/);

  fs.writeFileSync(file, `${original}not json\n`);
  assert.throws(() => appendNew(file, calls.slice(2)), /line 3 is not JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), `${original}not json\n`, 'a refused append leaves the file alone');
});
