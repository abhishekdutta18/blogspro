/**
 * Tests for the stock explorer's 1H/1D/1W ranges: /data/intraday.json parsing (frontend/src/lib/stockIntraday.js)
 * and the chart specs and stats lib/stocks.js builds from it. Times are shown in IST (UTC+05:30).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIntraday, istClock, istDayLabel } from '../frontend/src/lib/stockIntraday.js';
import { explorerSpec, statsFor, hasHistory, isIntradayRange, formatInr, RANGE_ORDER } from '../frontend/src/lib/stocks.js';

const MIN = 60_000;
const OPEN = Date.UTC(2026, 11, 7, 3, 45); // Monday 7 Dec, 09:15 IST
const PREV_OPEN = Date.UTC(2026, 11, 4, 3, 45); // Friday 4 Dec, 09:15 IST
const steps = (from, count, stepMin) => Array.from({ length: count }, (_, i) => from + i * stepMin * MIN);
const ramp = (count, start, step = 1) => Array.from({ length: count }, (_, i) => start + i * step);

const TIMES = {
  '1H': steps(OPEN + 60 * MIN, 60, 1),
  '1D': steps(OPEN, 12, 5),
  '1W': [...steps(PREV_OPEN, 4, 15), ...steps(OPEN, 4, 15)],
};
const rangesOf = (times = TIMES) => Object.fromEntries(Object.entries(times).map(([r, t]) => [r, { stepS: 60, times: t }]));
const series = (start, step = 1) => ({ '1H': ramp(60, start, step), '1D': ramp(12, start, step), '1W': ramp(8, start, step) });
const file = (stocks, times = TIMES) => ({ generatedAt: OPEN, fetchedAt: OPEN, session: '2026-12-07', ranges: rangesOf(times), stocks });
const STOCK = {
  symbol: 'RELIANCE', name: 'Reliance Industries Limited', sector: 'Energy', price: 169, change: 0.44, cap: 18.16e12,
  returns: { w1: 9, m1: 9, m3: 9, y1: -13.05 }, closes: [150, 160, 169],
};
const DATES = ['2026-12-03', '2026-12-04', '2026-12-07'];

test('parseIntraday keeps valid stocks and ranges and drops malformed ones', () => {
  const data = parseIntraday(file([
    { symbol: 'RELIANCE', series: series(100) },
    { symbol: 'BAD SYMBOL!', series: series(100) },
    { symbol: 'SHORT', series: { ...series(100), '1D': [1, 2] } },
    { symbol: 'NEG', series: { ...series(100), '1H': ramp(60, -5) } },
  ]));
  assert.deepEqual([...data.series.keys()], ['RELIANCE']);
  assert.deepEqual(data.ranges['1D'].times, TIMES['1D']);
  assert.equal(data.fetchedAt, OPEN);
  assert.equal(parseIntraday(file([])), null);
  assert.equal(parseIntraday(null), null);
});

test('parseIntraday drops a range whose times do not move forward, and keeps nulls in a series', () => {
  const times = { ...TIMES, '1H': [...TIMES['1H']].reverse() };
  const withGap = { ...series(100), '1D': ramp(12, 100).map((c, i) => (i < 2 ? null : c)) };
  const data = parseIntraday(file([{ symbol: 'RELIANCE', series: withGap }], times));
  assert.equal(data.ranges['1H'], undefined);
  assert.deepEqual(data.series.get('RELIANCE')['1D'].slice(0, 3), [null, null, 102]);
});

test('istClock and istDayLabel show Indian time', () => {
  assert.equal(istClock(OPEN), '09:15');
  assert.equal(istClock(Date.UTC(2026, 11, 7, 9, 59)), '15:29');
  assert.equal(istDayLabel(Date.UTC(2026, 11, 6, 19, 0)), '7 Dec', '00:30 IST is already the next day');
});

test('ranges run from an hour to six months, intraday ones first', () => {
  assert.deepEqual(RANGE_ORDER, ['1H', '1D', '1W', '1M', '3M', '6M']);
  assert.equal(isIntradayRange('1D'), true);
  assert.equal(isIntradayRange('3M'), false);
});

test('explorerSpec draws a 1D line on IST clock ticks', () => {
  const intraday = parseIntraday(file([{ symbol: 'RELIANCE', series: series(100) }]));
  const spec = explorerSpec({ stock: STOCK, dates: DATES, range: '1D', intraday });
  assert.equal(spec.series[0].points.length, 12);
  assert.deepEqual(spec.series[0].points.at(-1), [11, 111]);
  assert.equal(spec.xTicks[0].label, '09:15');
  assert.equal(spec.hover.at(-1).title, formatInr(111));
  assert.match(spec.hover[0].detail, /09:15 IST/);
  assert.match(spec.label, /Reliance Industries Limited/);
});

test('explorerSpec puts one tick on each day of the 1W range', () => {
  const intraday = parseIntraday(file([{ symbol: 'RELIANCE', series: series(100) }]));
  const spec = explorerSpec({ stock: STOCK, dates: DATES, range: '1W', intraday });
  assert.deepEqual(spec.xTicks, [{ x: 0, label: '4 Dec' }, { x: 4, label: '7 Dec' }]);
  assert.match(spec.hover[4].detail, /7 Dec, 09:15 IST/);
});

test('explorerSpec has no history for an intraday range before the file loads or for a stock left out of it', () => {
  const intraday = parseIntraday(file([{ symbol: 'TCS', series: series(100) }]));
  assert.equal(hasHistory(explorerSpec({ stock: STOCK, dates: DATES, range: '1H', intraday })), false);
  assert.equal(hasHistory(explorerSpec({ stock: STOCK, dates: DATES, range: '1H', intraday: null })), false);
});

test('explorerSpec rebases an intraday comparison to 100 from the first time both trade', () => {
  const other = { ...STOCK, symbol: 'TCS', name: 'Tata Consultancy Services' };
  const tcs = { ...series(200, 2), '1D': ramp(12, 200, 2).map((c, i) => (i < 3 ? null : c)) };
  const intraday = parseIntraday(file([{ symbol: 'RELIANCE', series: series(100) }, { symbol: 'TCS', series: tcs }]));
  const spec = explorerSpec({ stock: STOCK, compare: other, dates: DATES, range: '1D', intraday });
  assert.deepEqual(spec.series[0].points[0], [3, 100]);
  assert.deepEqual(spec.series[1].points[0], [3, 100]);
  assert.equal(spec.series[1].points.at(-1)[1].toFixed(2), ((222 / 206) * 100).toFixed(2));
  assert.match(spec.label, /rebased to 100 at 09:30 IST/);
});

test('statsFor an intraday range keeps the daily returns and measures low, high and change on the bars', () => {
  const intraday = parseIntraday(file([{ symbol: 'RELIANCE', series: series(100) }]));
  const stats = statsFor(STOCK, DATES, '1H', intraday);
  assert.deepEqual([stats.low, stats.high], [100, 159]);
  assert.equal(stats.rangeChange.toFixed(2), '59.00');
  assert.equal(stats.returns.y1, -13.05);
});
