/**
 * The morning starter's global roundup: level, 1-day, 1-month and 1-year change per instrument, computed from
 * daily closes in code (never by the model). A change the history does not reach back far enough for is null,
 * and a row with no usable history is left out rather than shown empty.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRoundup, ROUNDUP_INSTRUMENTS } from '../scripts/lib/market-edition/morning-roundup.js';

const DAY = 86_400_000;
const END = Date.parse('2026-12-16T00:00:00Z');
/** A daily series ending at END, `days` long, from `fn(daysAgo)`. */
const series = (days, fn) => Array.from({ length: days }, (_, i) => ({ t: END - (days - 1 - i) * DAY, close: fn(days - 1 - i) }));
const history = (symbol, points) => ({ symbol, points });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
const rowOf = (groups, id) => groups.flatMap((g) => g.rows).find((r) => r.id === id);

test('level, day, month and year changes are measured against the closes that many days back', () => {
  // 100 a year ago, 200 a month ago, 400 yesterday, 440 today.
  const points = series(400, (ago) => (ago === 0 ? 440 : ago === 1 ? 400 : ago <= 20 ? 400 : ago < 360 ? 200 : 100));
  const groups = buildRoundup([history('^DJI', points)]);
  const row = rowOf(groups, 'dow');
  assert.equal(row.level, 440);
  near(row.day, 10);
  near(row.month, 120);
  near(row.year, 340);
});

test('a yield changes in basis points, not percent', () => {
  const points = series(400, (ago) => (ago === 0 ? 4.9 : ago === 1 ? 4.83 : 4.5));
  const row = rowOf(buildRoundup([history('^TNX', points)]), 'us10y');
  assert.equal(row.kind, 'yield');
  assert.equal(Math.round(row.day), 7);
  assert.equal(Math.round(row.month), 40);
});

test('a change the history does not reach back for is null, the rest still show', () => {
  const row = rowOf(buildRoundup([history('^FTSE', series(60, (ago) => 100 - ago))]), 'ftse');
  assert.ok(row.day !== null && row.month !== null);
  assert.equal(row.year, null);
});

test('a row with fewer than two closes is left out, and a group left empty is dropped', () => {
  const groups = buildRoundup([history('^DJI', series(1, () => 100)), history('GC=F', series(40, () => 2000))]);
  assert.equal(rowOf(groups, 'dow'), undefined);
  assert.ok(rowOf(groups, 'gold'));
  assert.deepEqual(groups.map((g) => g.id), ['commodities']);
});

test('a live quote newer than the last daily close becomes the level', () => {
  const points = series(60, () => 100);
  const quotes = new Map([['^DJI', { ok: true, price: 110, asOf: END + DAY }]]);
  const row = rowOf(buildRoundup([history('^DJI', points)], quotes), 'dow');
  assert.equal(row.level, 110);
  near(row.day, 10);
});

test('every instrument has an id, a name and a group, and ids are unique', () => {
  const ids = ROUNDUP_INSTRUMENTS.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ROUNDUP_INSTRUMENTS.every((i) => i.symbol && i.name && i.group && ['pct', 'yield'].includes(i.kind)));
});
