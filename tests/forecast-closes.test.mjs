import test from 'node:test';
import assert from 'node:assert/strict';
import { completedCloses } from '../scripts/lib/home-forecasts/closes.js';

const at = (iso) => Date.parse(iso) / 1000;
const chart = (bars, meta) => ({ chart: { result: [{ meta, timestamp: bars.map(([t]) => at(t)), indicators: { quote: [{ close: bars.map(([, c]) => c), open: bars.map(([, , o]) => o) }] } }] } });
const session = (start, end) => ({ regular: { start: at(start), end: at(end) } });
const NOW = Date.parse('2026-12-16T01:30:00Z');
const days = (points) => points.map((p) => [new Date(p.t).toISOString().slice(0, 10), p.close]);

test('the finished session Yahoo left empty takes its close from the quote', () => {
  const nifty = chart([['2026-12-14T03:45:00Z', 25931.5], ['2026-12-15T03:45:00Z', null]], {
    gmtoffset: 19800, regularMarketPrice: 25900.6, regularMarketTime: at('2026-12-15T10:11:00Z'),
    currentTradingPeriod: session('2026-12-16T03:45:00Z', '2026-12-16T10:00:00Z'),
  });
  assert.deepEqual(days(completedCloses(nifty, NOW)), [['2026-12-14', 25931.5], ['2026-12-15', 25900.6]]);
});

test('a session still trading is not a close, and its live price fills nothing', () => {
  const tokyo = chart([['2026-12-14T00:00:00Z', 58683], ['2026-12-15T00:00:00Z', null], ['2026-12-16T00:00:00Z', 57221]], {
    gmtoffset: 32400, regularMarketPrice: 57221, regularMarketTime: at('2026-12-16T01:01:00Z'),
    currentTradingPeriod: session('2026-12-16T00:00:00Z', '2026-12-16T06:30:00Z'),
  });
  assert.deepEqual(days(completedCloses(tokyo, NOW)), [['2026-12-14', 58683]]);
});

test('an overnight market drops both the empty bar and the live quote of its running session', () => {
  const gold = chart([['2026-12-14T05:00:00Z', 3689.6], ['2026-12-15T05:00:00Z', null], ['2026-12-16T01:07:00Z', 3719.5]], {
    gmtoffset: -18000, regularMarketPrice: 3719.5, regularMarketTime: at('2026-12-16T01:07:00Z'),
    currentTradingPeriod: session('2026-12-15T05:00:00Z', '2026-12-16T04:59:00Z'),
  });
  assert.deepEqual(days(completedCloses(gold, NOW)), [['2026-12-14', 3689.6]]);
});

test('once a session has ended its bar counts, and a chart without session details is taken as is', () => {
  const spx = chart([['2026-12-15T14:30:00Z', 6893.46]], { currentTradingPeriod: session('2026-12-15T14:30:00Z', '2026-12-15T21:00:00Z') });
  assert.deepEqual(days(completedCloses(spx, NOW)), [['2026-12-15', 6893.46]]);
  assert.deepEqual(days(completedCloses(chart([['2026-12-15T14:30:00Z', 10], ['2026-12-16T14:30:00Z', null]]), NOW)), [['2026-12-15', 10]]);
  assert.deepEqual(completedCloses({}, NOW), []);
});

test('a finished bar inside an overnight market\'s still-open session window counts; only the live newest bar does not', () => {
  const gold = chart([['2026-12-15T05:00:00Z', 3738.1], ['2026-12-16T05:00:00Z', 3638.8], ['2026-12-17T02:32:00Z', 3694.1]], {
    gmtoffset: -18000, regularMarketPrice: 3694.1, regularMarketTime: at('2026-12-17T02:32:00Z'),
    currentTradingPeriod: session('2026-12-16T05:00:00Z', '2026-12-17T04:59:00Z'),
  });
  assert.deepEqual(days(completedCloses(gold, Date.parse('2026-12-17T02:42:00Z'))), [['2026-12-15', 3738.1], ['2026-12-16', 3638.8]]);
});

test('a market that never closes takes an empty close from the next bar\'s open, only when told it is continuous', () => {
  const btc = chart([['2026-12-15T00:00:00Z', 44234.4, 44000], ['2026-12-16T00:00:00Z', null, 44234.9], ['2026-12-17T00:00:00Z', 44836, 44801.2]], {
    gmtoffset: 0, regularMarketPrice: 44836, regularMarketTime: at('2026-12-17T02:42:00Z'),
    currentTradingPeriod: session('2026-12-17T00:00:00Z', '2026-12-17T23:59:00Z'),
  });
  const now = Date.parse('2026-12-17T02:42:00Z');
  assert.deepEqual(days(completedCloses(btc, now)), [['2026-12-15', 44234.4]]);
  assert.deepEqual(days(completedCloses(btc, now, { continuous: true })), [['2026-12-15', 44234.4], ['2026-12-16', 44801.2]]);
});
