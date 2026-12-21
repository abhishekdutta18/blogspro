/**
 * Data-derived readings for the morning starter: every sentence comes from the roundup numbers, states a usual
 * reading and never a cause, and passes the style check.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReadings, usualSwing, WHY_IT_MATTERS } from '../scripts/lib/market-edition/starter-reading.js';
import { findTells } from '../scripts/lib/market-edition/humanize.js';

const r = (id, day, extra = {}) => ({ id, name: id, kind: 'pct', level: 100, day, month: 1, year: 5, ...extra });
const groups = (equities, others = []) => [
  { id: 'equities', title: 'Equities', rows: equities },
  { id: 'other', title: 'Other', rows: others },
];
const sample = () => groups(
  [r('dow', 0.5), r('sp500', 0.4), r('nasdaq', 0.6), r('nikkei', -0.7), r('hangseng', -0.4), r('nifty', -0.3, { month: -3 }), r('sensex', -0.2)],
  [r('dxy', 0.4), r('us10y', 4, { kind: 'yield' }), r('brent', 1.2), r('usdinr', 0.3), r('gold', -0.5), r('copper', -1)],
);
const find = (readings, heading) => readings.find((x) => x.heading === heading);

test('opposite US and Asian moves are described as a timing gap, not a cause', () => {
  const breadth = find(buildReadings(sample()), 'Breadth and regions');
  assert.match(breadth.observation, /3 of 7 equity benchmarks rose/);
  assert.match(breadth.inference, /trade before Europe and the US/);
});

test('a firmer dollar with higher US yields reads as tighter conditions', () => {
  assert.match(find(buildReadings(sample()), 'Rates and the dollar').inference, /tighter financial conditions/);
});

test('dearer crude with a weaker rupee reads as an import-bill squeeze for India', () => {
  assert.match(find(buildReadings(sample()), 'Oil and the rupee').inference, /work against India together/);
});

test('a reading is skipped when its inputs are missing', () => {
  const readings = buildReadings(groups([r('dow', 0.5)]));
  assert.equal(readings.length, 0);
});

test('usualSwing is the mean absolute daily move, in bp for yields', () => {
  const pct = Array.from({ length: 30 }, (_, i) => 100 * (1 + 0.01 * (i % 2 ? 1 : -1)) ** 0 + i * 0);
  assert.equal(usualSwing(pct, 'pct'), null); // flat series has no swing
  const yields = Array.from({ length: 30 }, (_, i) => 4 + (i % 2) * 0.05);
  assert.ok(Math.abs(usualSwing(yields, 'yield') - 5) < 1e-9);
  assert.equal(usualSwing([1, 2], 'pct'), null);
});

test('no generated sentence or static note carries a style tell', () => {
  const sentences = buildReadings(sample()).flatMap((x) => [x.observation, x.inference]).concat(Object.values(WHY_IT_MATTERS));
  assert.deepEqual(sentences.flatMap((s) => findTells(s)), []);
});

test('the India comparison keeps the country name capitalised', () => {
  const readings = buildReadings(groups([r('nifty', 0, { month: 2 }), r('sp500', 0, { month: -1 })]));
  assert.match(find(readings, 'India against the US').observation, /so India has outperformed by 3\.0 points/);
});

test('a move that rounds to zero reads "was unchanged", never "fell 0.00%"', () => {
  const g = groups(
    [r('dow', 0.5), r('sp500', 0.4), r('nasdaq', 0.6), r('nikkei', -0.7), r('hangseng', -0.4), r('nifty', -0.3), r('sensex', -0.2)],
    [r('dxy', -0.001), r('us10y', 0, { kind: 'yield' }), r('brent', 1.2), r('usdinr', -0.001), r('gold', 0.002), r('copper', -1)],
  );
  const text = buildReadings(g).map((x) => x.observation).join(' ');
  assert.doesNotMatch(text, /(rose|fell) 0\.00%/);
  assert.match(find(buildReadings(g), 'Oil and the rupee').observation, /^Brent rose 1\.20% and USD\/INR was unchanged\.$/);
  assert.match(find(buildReadings(g), 'Gold and copper').observation, /^Gold was unchanged and copper fell 1\.00%\.$/);
});
