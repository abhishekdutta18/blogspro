/**
 * The longer view of a market (scripts/lib/market-edition/market-trends.js) and its homepage line
 * (frontend/src/lib/marketTrends.js).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { averagesText, computeTrend, trendText, withTrends } from '../scripts/lib/market-edition/market-trends.js';
import { snapshotToText } from '../scripts/lib/market-edition/market-data.js';
import { loadTrends, parseTrends, trendLine } from '../frontend/src/lib/marketTrends.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 30, 2, 30);
/** Daily closes for the year to NOW; `at` maps days ago to a close. */
const series = (at, days = 370) => Array.from({ length: days + 1 }, (_, i) => ({ t: NOW - (days - i) * DAY, close: at(days - i) }));

test('week, month, year to date and 52-week high are measured from the right closes', () => {
  // 364 days before 30 Dec 2026 is 31 Dec 2025.
  const closes = { 0: 110, 7: 100, 30: 88, 200: 125, 364: 80 };
  const trend = computeTrend(series((ago) => closes[ago] ?? 105));
  assert.deepEqual([trend.week, trend.month, trend.ytd, trend.fromHigh].map((v) => Number(v.toFixed(2))), [10, 25, 37.5, -12]);
  assert.deepEqual([trend.above50, trend.above200, trend.asOf], [true, true, NOW]);
  assert.equal(trendText(trend, 110), '1 week +10.0%, 1 month +25.0%, year to date +37.5%, 12.0% below its 52-week closing high, 50-day average 104.66 (last is 5.1% above), 200-day average 104.92 (last is 4.8% above), 50-day average is below the 200-day');
});

test('a short series or one with a half-applied split gives no trend, and a gap leaves only that figure out', () => {
  assert.equal(computeTrend(series(() => 100, 100)), null);
  assert.equal(computeTrend(undefined), null);
  assert.equal(computeTrend(series((ago) => (ago > 90 ? 1000 : 100))), null, 'a 90% one-day fall is bad data');
  const gap = series(() => 100).filter((p) => p.t > NOW - 5 * DAY || p.t < NOW - 20 * DAY);
  const trend = computeTrend(gap);
  assert.equal(trend.week, null, 'the nearest earlier close is over a week too old');
  assert.equal(trend.month, 0);
});

test('at the end of a long month the month is measured from the shorter month\'s last day', () => {
  const march31 = Date.UTC(2026, 2, 31);
  const points = Array.from({ length: 300 }, (_, i) => { const t = march31 - (299 - i) * DAY; return { t, close: t === Date.UTC(2026, 1, 28) ? 50 : t === march31 ? 60 : 55 }; });
  assert.equal(Number(computeTrend(points).month.toFixed(2)), 20);
});

test('the averages are described in words', () => {
  assert.equal(averagesText({ above50: false, above200: false }), 'below both');
  assert.equal(averagesText({ above50: true, above200: false }), 'above 50-day only');
  assert.equal(averagesText({ above50: false, above200: true }), 'above 200-day only');
});

test('a trend ends on the live quote and reaches the prompt', () => {
  const quote = { symbol: '^X', name: 'Index X', ok: true, price: 121, change: 1, changePct: 0.83, asOf: NOW + DAY, unit: 'points' };
  const [group] = withTrends([{ id: 'g', title: 'G', quotes: [quote, { symbol: '^Y', name: 'Y', ok: false }] }], [{ symbol: '^X', points: series(() => 110) }]);
  assert.equal(group.quotes[0].trend.asOf, NOW + DAY);
  assert.equal(group.quotes[0].trend.fromHigh, 0);
  assert.equal(group.quotes[1].trend, undefined);
  assert.match(snapshotToText([group], NOW + DAY), /Index X: .*\. 1 week \+10\.0%.*at its 52-week closing high/);
});

test('the homepage line states the figures it has and drops stale or malformed entries', async () => {
  const item = { symbol: 'SPX', week: -0.71, month: null, ytd: 7.24, fromHigh: -5.75, above50: false, above200: true, asOf: Date.UTC(2026, 11, 29, 21) };
  assert.equal(trendLine(item), '1 week −0.7% · this year +7.2% · 5.8% below its 52-week high · below its 50-day but above its 200-day average · daily closes to 29 Dec');
  assert.equal(trendLine(undefined), '');
  const parsed = parseTrends({ items: [item, { symbol: 'OLD', fromHigh: 0, asOf: NOW - 20 * DAY }, { symbol: 'BAD' }, null] }, NOW);
  assert.deepEqual([...parsed.keys()], ['SPX']);
  assert.equal((await loadTrends(async () => ({ ok: false }))).size, 0);
});

test('the 52-week range puts the last close between the lowest and the highest', () => {
  const day = 86_400_000;
  const closes = [100, 200, ...Array.from({ length: 218 }, (_, i) => 200 - i * 0.2)];
  const flatStep = closes.map((close, i) => ({ t: Date.UTC(2026, 0, 1) + i * day, close: i === 0 ? 150 : close }));
  const { range } = computeTrend(flatStep);
  assert.ok(range > 0 && range < 100, String(range));
  assert.equal(computeTrend(flatStep.map((p) => ({ ...p, close: 100 }))).range, null, 'a flat year has no range');
});
