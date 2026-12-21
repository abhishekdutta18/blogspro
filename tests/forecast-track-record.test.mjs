/**
 * The daily job end to end: forecasts and briefing stances go into the append-only ledger once, whatever has
 * an outcome is graded once, the public scorecard is rewritten from them, and none of it can block the forecast.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishHomeForecasts } from '../scripts/publish-home-forecasts.js';
import { readChain } from '../scripts/lib/home-forecasts/ledger.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-23T12:00:00Z');
const stamps = Array.from({ length: 40 }, (_, i) => (NOW - (40 - i) * DAY) / 1000); // 2026-10-14 .. 2026-11-22
const chart = { chart: { result: [{ timestamp: stamps, indicators: { quote: [{ close: stamps.map((_, i) => 100 + i) }] } }] } };
const briefing = (n, stance, iso) => ({ type: 'briefing', frequency: 'hourly', fileName: `swarm-hourly-${n}.html`, edition: 'morning', stance, timestamp: Date.parse(iso) });
const index = [
  briefing(1, 'bullish', '2026-11-10T04:00:00Z'), // base 9 Nov close, next session 10 Nov: graded (the market rose)
  briefing(2, 'cautious', '2026-11-12T04:00:00Z'), // graded: cautious into a rising market, a miss
  briefing(3, 'neutral', '2026-11-13T04:00:00Z'), // graded, but neutral has no direction
  briefing(4, 'bullish', '2026-11-23T04:00:00Z'), // 22 Nov close is the last one: no next session yet
  { type: 'briefing', fileName: 'old.html', timestamp: NOW }, // pre-edition entry without a stance
];
const fields = ['id', 'forecast_value', 'prediction_interval_lower_bound', 'prediction_interval_upper_bound'].map((name) => ({ name }));
const query = async (body) => {
  const ids = [...new Set(body.queryParameters[0].parameterValue.arrayValues.map((r) => r.structValues.id.value))];
  return { jobComplete: true, schema: { fields }, rows: ids.flatMap((id) => [1, 2, 3, 4, 5].map((k) => ({ f: [id, 140 + k, 130, 150].map((v) => ({ v })) }))) };
};
const fetchWith = (briefings) => async (url) => {
  if (String(url).includes('/briefings/hourly/')) return briefings();
  return { ok: true, status: 200, json: async () => chart };
};
const okBriefings = (list = index) => () => ({ ok: true, status: 200, json: async () => list });
const run = (dir, over = {}) => publishHomeForecasts({ out: path.join(dir, 'forecasts.json'), fetchImpl: fetchWith(okBriefings()), query, now: NOW, ...over });
const lines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'track-record-'));

test('a run records forecasts and stances, grades what has an outcome and writes the scorecard', async () => {
  const dir = tmp();
  assert.equal((await run(dir)).written, true);
  const calls = lines(path.join(dir, 'forecast-ledger.jsonl'));
  const stances = calls.filter((c) => c.kind === 'stance');
  assert.deepEqual(stances.map((c) => [c.id, c.call]), [['briefing:swarm-hourly-1.html', 'up'], ['briefing:swarm-hourly-2.html', 'down'], ['briefing:swarm-hourly-3.html', 'none'], ['briefing:swarm-hourly-4.html', 'up']]);
  assert.ok(calls.filter((c) => c.kind === 'numeric').length >= 5, 'five steps of each forecast series');
  const grades = lines(path.join(dir, 'forecast-grades.jsonl'));
  assert.deepEqual(grades.map((g) => g.id).sort(), ['briefing:swarm-hourly-1.html', 'briefing:swarm-hourly-2.html', 'briefing:swarm-hourly-3.html']);
  const scorecard = JSON.parse(fs.readFileSync(path.join(dir, 'forecast-scorecard.json'), 'utf8'));
  const house = scorecard.models.find((m) => m.kind === 'stance');
  assert.equal(house.n, 3);
  assert.deepEqual([house.direction.n, house.direction.hits, house.stance.neutral], [2, 1, 1]);
  assert.equal(house.tooEarly, true);
  assert.equal(scorecard.ledger.calls, calls.length);
  assert.equal(scorecard.ledger.head, readChain(path.join(dir, 'forecast-ledger.jsonl')).head);
});

test('running again records nothing twice and leaves earlier lines untouched', async () => {
  const dir = tmp();
  await run(dir);
  const ledger = path.join(dir, 'forecast-ledger.jsonl');
  const grades = path.join(dir, 'forecast-grades.jsonl');
  const [ledgerBefore, gradesBefore] = [fs.readFileSync(ledger, 'utf8'), fs.readFileSync(grades, 'utf8')];
  await run(dir, { now: NOW + DAY });
  assert.equal(fs.readFileSync(ledger, 'utf8'), ledgerBefore);
  assert.equal(fs.readFileSync(grades, 'utf8'), gradesBefore);
  const more = [...index, briefing(5, 'cautious', '2026-11-16T04:00:00Z')];
  await run(dir, { now: NOW + 2 * DAY, fetchImpl: fetchWith(okBriefings(more)) });
  assert.ok(fs.readFileSync(ledger, 'utf8').startsWith(ledgerBefore));
  assert.ok(fs.readFileSync(grades, 'utf8').startsWith(gradesBefore));
  assert.equal(lines(ledger).filter((c) => c.id === 'briefing:swarm-hourly-5.html').length, 1);
  assert.ok(lines(grades).some((g) => g.id === 'briefing:swarm-hourly-5.html'), 'a late-arriving briefing is recorded and graded');
});

test('an unreachable briefing feed does not stop the forecast or its own calls being recorded', async () => {
  const dir = tmp();
  const down = () => { throw new Error('feed down'); };
  const result = await run(dir, { fetchImpl: fetchWith(down) });
  assert.equal(result.written, true);
  const calls = lines(path.join(dir, 'forecast-ledger.jsonl'));
  assert.ok(calls.length > 0 && calls.every((c) => c.kind === 'numeric'));
});

test('a tampered ledger blocks recording and grading but never the forecast itself', async () => {
  const dir = tmp();
  await run(dir);
  const ledger = path.join(dir, 'forecast-ledger.jsonl');
  const damaged = fs.readFileSync(ledger, 'utf8').replace('"value":141', '"value":999');
  assert.notEqual(damaged, fs.readFileSync(ledger, 'utf8'));
  fs.writeFileSync(ledger, damaged);
  const scorecardBefore = fs.readFileSync(path.join(dir, 'forecast-scorecard.json'), 'utf8');
  const result = await run(dir, { now: NOW + DAY, fetchImpl: fetchWith(okBriefings([...index, briefing(9, 'bullish', '2026-11-11T04:00:00Z')])) });
  assert.equal(result.written, true);
  assert.equal(fs.readFileSync(ledger, 'utf8'), damaged, 'the file is left exactly as found');
  assert.equal(fs.readFileSync(path.join(dir, 'forecast-scorecard.json'), 'utf8'), scorecardBefore, 'the public scorecard is not refreshed from a failed ledger');
});
