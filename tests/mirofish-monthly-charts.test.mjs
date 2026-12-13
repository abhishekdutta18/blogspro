import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthChange, topMovers, buildMonthlyCharts, chartBlocks, SESSIONS_PER_MONTH } from '../scripts/mirofish-monthly/charts.js';
import { auditCharts } from '../js/chart-engine/index.js';

const series = (start, step, n = SESSIONS_PER_MONTH + 1) => Array.from({ length: n }, (_, i) => start + i * step);

test('monthChange compares the last close with the close one month earlier', () => {
  assert.equal(monthChange(series(100, 1)), 21);
  assert.equal(monthChange([1, 2, 3]), null);
  assert.equal(monthChange(series(0, 0)), null);
  assert.equal(monthChange(undefined), null);
});

test('topMovers keeps only NSE stocks, best first and worst last', () => {
  const history = {
    'AAA.NS': series(100, 2), 'BBB.NS': series(100, -1), 'CCC.NS': series(100, 0.5),
    '^NSEI': series(100, 5), 'AAPL': series(100, 9),
  };
  const movers = topMovers(history, 1);
  assert.deepEqual(movers.map(m => m[0]), ['AAA', 'BBB']);
});

test('buildMonthlyCharts builds valid chart-engine payloads and skips missing data', () => {
  const history = { '^NSEI': series(20000, 10), '^BSESN': series(70000, 30), '^NSEBANK': series(45000, -20), 'AAA.NS': series(100, 2), 'BBB.NS': series(100, -1) };
  const charts = buildMonthlyCharts({ history, sentiment: { summary: 'FEAR & GREED: 62 (Greed)', value: 62, label: 'Greed' } });
  const types = charts.map(c => c.type);
  assert.ok(types.includes('stats'));
  assert.ok(types.includes('line'));
  assert.ok(types.includes('gauge'));
  for (const c of charts) assert.ok(c.title, 'every chart has a title');

  const noSentiment = buildMonthlyCharts({ history, sentiment: { summary: 'Sentiment: Neutral (50)', value: 50 } });
  assert.ok(!noSentiment.some(c => c.type === 'gauge'), 'fallback sentiment is not charted');
  assert.deepEqual(buildMonthlyCharts({}), []);
});

test('every generated chart passes the chart engine validator', () => {
  const history = { '^NSEI': series(20000, 10), '^BSESN': series(70000, 30), '^NSEBANK': series(45000, -20), 'AAA.NS': series(100, 2), 'BBB.NS': series(100, -1) };
  const charts = buildMonthlyCharts({ history, sentiment: { summary: 'FEAR & GREED: 62 (Greed)', value: 62, label: 'Greed' } });
  const audit = auditCharts(`Report body\n\n${chartBlocks(charts)}`);
  assert.deepEqual(audit.failures, []);
  assert.equal(audit.count, charts.length);
});
