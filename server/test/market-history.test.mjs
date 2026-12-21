import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RANGES, toCandles, loadCandles } from '../src/market/history.js';
import { createUpstoxClient } from '../src/market/upstox.js';

const row = (time, close = 105) => [time, 100, 110, 90, close, 500, 0];
const TODAY = '2026-11-27';
const KEY = 'NSE_EQ|INE002A01018';

/** A real client over a fake fetch; `rows(url)` decides what each path returns. */
function setup(rows = () => []) {
  const paths = [];
  let takes = 0;
  const client = createUpstoxClient({
    token: 't',
    fetchImpl: async url => {
      const { pathname } = new URL(url);
      paths.push(pathname);
      return { ok: true, status: 200, json: async () => ({ status: 'success', data: { candles: rows(pathname) } }) };
    }
  });
  const load = range => loadCandles({ client, take: () => { takes += 1; }, key: KEY, range, today: TODAY });
  return { load, paths, takes: () => takes };
}

test('candles come back oldest first with epoch-millisecond times', () => {
  const candles = toCandles([row('2026-11-27T00:00:00+05:30', 2), row('2026-11-26T00:00:00+05:30', 1)]);
  assert.deepEqual(candles, [
    { time: Date.parse('2026-11-26T00:00:00+05:30'), open: 100, high: 110, low: 90, close: 1, volume: 500 },
    { time: Date.parse('2026-11-27T00:00:00+05:30'), open: 100, high: 110, low: 90, close: 2, volume: 500 }
  ]);
});

test('rows without a usable time or price are dropped; unknown volume is null', () => {
  const t = '2026-11-27T00:00:00+05:30';
  const bad = [
    [t, null, 110, 90, 105, 1], [t, 100, 'x', 90, 105, 1], [t, 100, 110, undefined, 105, 1],
    [t, 100, 110, 90, NaN, 1], ['not a date', 100, 110, 90, 105, 1], null
  ];
  assert.deepEqual(toCandles(bad), []);
  assert.equal(toCandles([[t, 100, 110, 90, 105, '5']])[0].volume, null);
  assert.deepEqual(toCandles(undefined), []);
});

test('the supported ranges', () => {
  assert.deepEqual(RANGES, ['1D', '1M', '6M', '1Y', '5Y']);
});

for (const [range, path] of [
  ['1M', 'minutes/30/2026-11-27/2026-10-28'],
  ['6M', 'days/1/2026-11-27/2026-05-28'],
  ['1Y', 'days/1/2026-11-27/2025-11-27'],
  ['5Y', 'weeks/1/2026-11-27/2021-11-27']
]) {
  test(`${range} asks the historical route once`, async () => {
    const { load, paths, takes } = setup();
    assert.deepEqual(await load(range), []);
    assert.deepEqual(paths, [`/v3/historical-candle/${encodeURIComponent(KEY)}/${path}`]);
    assert.equal(takes(), 1);
  });
}

test('1D uses the intraday route and stops there when it has candles', async () => {
  const { load, paths, takes } = setup(() => [row('2026-11-27T09:15:00+05:30')]);
  assert.equal((await load('1D')).length, 1);
  assert.deepEqual(paths, [`/v3/historical-candle/intraday/${encodeURIComponent(KEY)}/minutes/5`]);
  assert.equal(takes(), 1);
});

test('1D with no candles today returns only the latest earlier session', async () => {
  const { load, paths, takes } = setup(path => path.includes('/intraday/') ? [] : [
    row('2026-11-26T09:20:00+05:30'), row('2026-11-26T09:15:00+05:30'), row('2026-11-25T15:25:00+05:30')
  ]);
  const candles = await load('1D');
  assert.deepEqual(candles.map(c => c.time),
    [Date.parse('2026-11-26T09:15:00+05:30'), Date.parse('2026-11-26T09:20:00+05:30')]);
  assert.equal(paths[1], `/v3/historical-candle/${encodeURIComponent(KEY)}/minutes/5/2026-11-27/2026-11-17`);
  assert.equal(takes(), 2);
});

test('1D with nothing anywhere is empty', async () => {
  assert.deepEqual(await setup().load('1D'), []);
});

test('a refused budget call makes no upstream request', async () => {
  const client = createUpstoxClient({ token: 't', fetchImpl: async () => assert.fail('no upstream call expected') });
  const take = () => { throw new Error('refused'); };
  await assert.rejects(loadCandles({ client, take, key: KEY, range: '6M', today: TODAY }), /refused/);
});
