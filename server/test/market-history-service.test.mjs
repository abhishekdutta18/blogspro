import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHistoryService } from '../src/market/history-service.js';
import { createBudget } from '../src/market/budget.js';

const instrument = symbol => ({ symbol, key: `NSE_EQ|${symbol}`, name: `${symbol} LTD`, kind: 'equity' });
const ROWS = [['2026-11-26T00:00:00+05:30', 100, 110, 90, 105, 500, 0]];

function harness({ maxEntries, budget } = {}) {
  const clock = { time: Date.parse('2026-11-26T20:00:00Z') };
  const upstream = { calls: [], error: null };
  const load = async (...args) => {
    upstream.calls.push(args);
    if (upstream.error) throw upstream.error;
    return { candles: ROWS };
  };
  const now = () => clock.time;
  const service = createHistoryService({
    client: { candles: load, intraday: load }, budget: budget ?? createBudget({ now }), now, maxEntries
  });
  return { clock, upstream, service };
}

test('a result names the instrument and is shared inside the TTL', async () => {
  const { clock, upstream, service } = harness();
  const first = await service.history(instrument('AAA'), '6M', false);
  clock.time += 3_599_999;
  await service.history(instrument('AAA'), '6M', false);
  assert.equal(upstream.calls.length, 1);
  assert.deepEqual({ ...first.data, candles: first.data.candles.length },
    { symbol: 'AAA', name: 'AAA LTD', kind: 'equity', range: '6M', candles: 1 });
  assert.equal(first.stale, false);
});

test('the request date is the IST date', async () => {
  const { upstream, service } = harness();
  await service.history(instrument('AAA'), '6M', false);
  assert.equal(upstream.calls[0][3], '2026-11-27');
});

test('1D reloads after 60 seconds', async () => {
  const { clock, upstream, service } = harness();
  await service.history(instrument('AAA'), '1D', false);
  clock.time += 60_000;
  await service.history(instrument('AAA'), '1D', false);
  assert.equal(upstream.calls.length, 2);
});

test('with the budget spent, cached candles are served as stale and new ones are refused', async () => {
  let open = true;
  const { clock, upstream, service } = harness({ budget: { take: () => open, pause() {} } });
  const first = await service.history(instrument('AAA'), '6M', false);
  open = false;
  clock.time += 3_600_000;
  const second = await service.history(instrument('AAA'), '6M', false);
  assert.deepEqual(second, { ...first, stale: true });
  await assert.rejects(service.history(instrument('BBB'), '6M', false), /budget/);
  assert.equal(upstream.calls.length, 1);
});

test('priority is passed to the budget', async () => {
  const asked = [];
  const budget = { take: priority => asked.push(priority) > 0, pause() {} };
  const { service } = harness({ budget });
  await service.history(instrument('AAA'), '6M', true);
  await service.history(instrument('BBB'), '6M', false);
  assert.deepEqual(asked, [true, false]);
});

test('an upstream rate limit pauses every symbol, then recovers', async () => {
  const { clock, upstream, service } = harness();
  upstream.error = Object.assign(new Error('Upstox answered HTTP 429'), { retryAfterMs: 60_000 });
  await assert.rejects(service.history(instrument('AAA'), '6M', false), /429/);
  upstream.error = null;
  await assert.rejects(service.history(instrument('BBB'), '6M', false), /budget/);
  assert.equal(upstream.calls.length, 1);
  clock.time += 60_000;
  assert.equal((await service.history(instrument('BBB'), '6M', false)).stale, false);
  assert.equal((await service.history(instrument('AAA'), '6M', false)).stale, false);
});

test('one failure on a cold entry is retried after a minute, not an hour', async () => {
  const { clock, upstream, service } = harness();
  upstream.error = new Error('down');
  await assert.rejects(service.history(instrument('AAA'), '5Y', false));
  upstream.error = null;
  clock.time += 60_000;
  assert.equal((await service.history(instrument('AAA'), '5Y', false)).data.candles.length, 1);
});

test('the least recently used entry is dropped beyond the limit', async () => {
  const { upstream, service } = harness({ maxEntries: 2 });
  const ask = symbol => service.history(instrument(symbol), '6M', false);
  await ask('AAA');
  await ask('BBB');
  await ask('AAA');
  await ask('CCC');
  await ask('AAA');
  assert.equal(upstream.calls.length, 3);
  await ask('BBB');
  assert.equal(upstream.calls.length, 4);
});
