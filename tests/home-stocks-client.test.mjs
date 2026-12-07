/**
 * Tests for the homepage stock explorer (frontend/src/lib/stocks.js). /data/stocks.json is network data, so
 * malformed stocks are dropped; returns come from the closes when there are enough of them, and two stocks
 * are compared on a common base of 100.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStocks, findStock, rangeWindow, statsFor, explorerSpec, hasHistory, formatCap, formatInr } from '../frontend/src/lib/stocks.js';

const NOW = Date.UTC(2026, 11, 7, 6, 0);
const DATES = Array.from({ length: 70 }, (_, i) => new Date(Date.UTC(2026, 8, 1) + i * 86_400_000).toISOString().slice(0, 10));
const ramp = (start, step = 1) => DATES.map((_, i) => start + i * step);
const stock = (over = {}) => ({
  symbol: 'RELIANCE', name: 'Reliance Industries Limited', sector: 'Energy', price: 169, change: 0.44, cap: 18.16e12,
  returns: { w1: 9, m1: 9, m3: 9, y1: -13.05 }, closes: ramp(100), ...over,
});
const file = (stocks = [stock()]) => ({ generatedAt: NOW, fetchedAt: NOW, historyFetchedAt: NOW, dates: DATES, stocks });

test('parseStocks keeps valid stocks and drops malformed ones', () => {
  const data = parseStocks(file([
    stock(),
    stock({ symbol: 'BAD SYMBOL!' }),
    stock({ symbol: 'SHORT', closes: [1, 2] }),
    stock({ symbol: 'NAN', closes: ramp(1).map((c, i) => (i === 3 ? 'x' : c)) }),
    stock({ symbol: 'TCS', name: 'Tata Consultancy Services', change: 'x' }),
  ]));
  assert.deepEqual(data.stocks.map((s) => s.symbol), ['RELIANCE']);
  assert.equal(data.dates.length, 70);
  assert.equal(data.fetchedAt, NOW);
  assert.equal(parseStocks(file([])), null);
  assert.equal(parseStocks({ ...file(), dates: ['yesterday'] }), null);
});

test('parseStocks keeps leading nulls for a recent listing', () => {
  const closes = ramp(100).map((c, i) => (i < 40 ? null : c));
  assert.deepEqual(parseStocks(file([stock({ symbol: 'JPL', closes })])).stocks[0].closes.slice(38, 41), [null, null, 140]);
});

test('findStock matches a symbol, then a name, then a prefix', () => {
  const stocks = [stock(), stock({ symbol: 'TCS', name: 'Tata Consultancy Services' }), stock({ symbol: 'TATAMOTORS', name: 'Tata Motors' })];
  assert.equal(findStock(stocks, 'tcs').symbol, 'TCS');
  assert.equal(findStock(stocks, 'Tata Motors').symbol, 'TATAMOTORS');
  assert.equal(findStock(stocks, 'relian').symbol, 'RELIANCE');
  assert.equal(findStock(stocks, 'consultancy').symbol, 'TCS');
  assert.equal(findStock(stocks, 'zzz'), null);
  assert.equal(findStock(stocks, '   '), null);
});

test('rangeWindow keeps the last sessions of a range plus one to measure from', () => {
  assert.equal(rangeWindow(DATES, '1M').start, 70 - 22);
  assert.equal(rangeWindow(DATES, '3M').start, 6);
  assert.equal(rangeWindow(DATES, '6M').start, 0);
});

test('statsFor computes returns from the closes and falls back to Wickline when history is short', () => {
  const stats = statsFor(stock({ closes: ramp(100).map((c, i) => (i < 10 ? null : c)) }), DATES, '1M');
  assert.equal(stats.returns.w1.toFixed(2), ((169 / 164 - 1) * 100).toFixed(2));
  assert.equal(stats.returns.m3, 9, 'no close 63 sessions back: 3M falls back to the snapshot');
  assert.equal(stats.returns.y1, -13.05);
  assert.deepEqual([stats.low, stats.high], [148, 169]);
  assert.equal(stats.rangeChange.toFixed(2), ((169 / 148 - 1) * 100).toFixed(2));
});

test('explorerSpec draws one price line, skipping missing closes', () => {
  const closes = ramp(100).map((c, i) => (i === 68 ? null : c));
  const spec = explorerSpec({ stock: stock({ closes }), dates: DATES, range: '1M' });
  assert.equal(spec.series.length, 1);
  assert.equal(spec.series[0].cls, 'lc-accent');
  assert.equal(spec.series[0].points.length, 21);
  assert.deepEqual(spec.series[0].points.at(-1), [21, 169]);
  assert.match(spec.label, /Reliance Industries Limited/);
  assert.equal(spec.hover.at(-1).title, formatInr(169));
});

test('explorerSpec rebases a comparison to 100 from the first date both stocks trade', () => {
  const other = stock({ symbol: 'JPL', name: 'Jio Platforms Limited', closes: ramp(200, 2).map((c, i) => (i < 60 ? null : c)) });
  const spec = explorerSpec({ stock: stock(), compare: other, dates: DATES, range: '1M' });
  assert.deepEqual(spec.series.map((s) => s.cls), ['lc-accent', 'lc-compare']);
  assert.deepEqual(spec.series[0].points[0], [12, 100], 'x stays on the window axis');
  assert.deepEqual(spec.series[1].points[0], [12, 100]);
  assert.equal(spec.series[0].points.length, 10);
  assert.equal(spec.series[1].points.at(-1)[1].toFixed(2), ((338 / 320) * 100).toFixed(2));
  assert.match(spec.hover[0].title, /RELIANCE 100\.0 · JPL 100\.0/);
});

test('explorerSpec falls back to one line when the two stocks never trade together in the range', () => {
  const other = stock({ symbol: 'NEW', closes: DATES.map(() => null) });
  assert.equal(explorerSpec({ stock: stock(), compare: other, dates: DATES, range: '1M' }).series.length, 1);
});

test('hasHistory is false for a stock published without closes (its chart fetch failed)', () => {
  const spec = explorerSpec({ stock: stock({ closes: DATES.map(() => null) }), dates: DATES, range: '3M' });
  assert.equal(hasHistory(spec), false);
  assert.equal(hasHistory(explorerSpec({ stock: stock(), dates: DATES, range: '3M' })), true);
});

test('formatCap and formatInr use Indian units', () => {
  assert.equal(formatCap(18.16e12), '₹18.16\u00a0lakh\u00a0cr');
  assert.equal(formatCap(5.4e11), '₹54,000\u00a0cr');
  assert.equal(formatInr(1341.6), '₹1,341.60');
  assert.equal(formatInr(123456.7), '₹1,23,456.70');
});
