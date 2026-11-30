/** The Vela data provider over the site's market routes (frontend/src/lib/chart-provider.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProvider, POLL_MS } from '../frontend/src/lib/chart-provider.js';

const LIST = [
  { symbol: 'RELIANCE', name: 'RELIANCE INDUSTRIES LTD', kind: 'equity' },
  { symbol: 'NIFTY50', name: 'Nifty 50', kind: 'index' }
];
const T1 = Date.parse('2026-11-26T09:15:00+05:30');
const T2 = T1 + 300_000;
const T3 = T2 + 300_000;
const candle = (time, close = 1) => ({ time, open: 1, high: 2, low: 1, close, volume: 5 });

class Unavailable extends Error {
  constructor(details) { super('unavailable'); this.details = details; }
}

/** A provider over scripted replies; `replies.history` is a status number or a list of candles. */
function setup({ candles = [candle(T1), candle(T2)] } = {}) {
  const replies = { history: candles, list: 200 };
  const urls = [];
  const statuses = [];
  const timers = [];
  let hidden = false;
  const fetchImpl = async url => {
    urls.push(url);
    if (url === '/symbols.json') {
      return { ok: replies.list === 200, status: replies.list, json: async () => LIST };
    }
    const status = typeof replies.history === 'number' ? replies.history : 200;
    const body = status === 200
      ? { success: true, data: { candles: replies.history }, meta: { asOf: '2026-11-26T04:00:00Z', stale: false } }
      : { success: false, error: 'refused' };
    return { ok: status === 200, status, json: async () => body };
  };
  const provider = createProvider({
    fetchImpl,
    UnavailableError: Unavailable,
    onStatus: status => statuses.push(status),
    isHidden: () => hidden,
    schedule: (fn, ms) => {
      const timer = { fn, ms, cancelled: false };
      timers.push(timer);
      return () => { timer.cancelled = true; };
    }
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const tick = async () => { timers.at(-1).fn(); await settle(); };
  return { provider, replies, urls, statuses, timers, tick, settle, hide: value => { hidden = value; } };
}

test('listSymbols maps the site list and asks for it once', async () => {
  const { provider, urls } = setup();
  const first = await provider.listSymbols();
  await provider.listSymbols();
  assert.deepEqual(first[0], { ticker: 'RELIANCE', description: 'RELIANCE INDUSTRIES LTD', type: 'equity' });
  assert.deepEqual(urls, ['/symbols.json']);
});

test('a failed symbol list is asked again', async () => {
  const { provider, replies, urls } = setup();
  replies.list = 500;
  await assert.rejects(provider.listSymbols());
  replies.list = 200;
  assert.equal((await provider.listSymbols()).length, 2);
  assert.equal(urls.length, 2);
});

test('find returns the list entry, or undefined', async () => {
  const { provider } = setup();
  assert.equal((await provider.find('NIFTY50')).type, 'index');
  assert.equal(await provider.find('NOPE'), undefined);
});

test('each timeframe asks its range', async () => {
  const { provider, urls } = setup();
  for (const timeframe of ['5', '30', 'D', '1D', 'W', '1W']) await provider.getBars('RELIANCE', timeframe, {});
  assert.deepEqual(urls.map(url => url.split('range=')[1]), ['1D', '1M', '1Y', '1Y', '5Y', '5Y']);
});

test('other timeframes are refused without a request', async () => {
  const { provider, urls } = setup();
  for (const timeframe of ['60', '1', 'M', 'toString']) {
    await assert.rejects(provider.getBars('RELIANCE', timeframe, {}), error => {
      assert.ok(error instanceof Unavailable, timeframe);
      assert.deepEqual(error.details, { reason: 'timeframe', finest: '5', default: 'D' });
      return true;
    });
  }
  assert.deepEqual(urls, []);
});

test('older than the range is empty', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.getBars('RELIANCE', '5', { to: T1 - 1 }), []);
});

test('from and limit are honoured', async () => {
  const { provider } = setup({ candles: [candle(T1), candle(T2), candle(T3)] });
  const times = async range => (await provider.getBars('RELIANCE', '5', range)).map(bar => bar.time);
  assert.deepEqual(await times({ from: T2 }), [T2, T3]);
  assert.deepEqual(await times({ limit: 1 }), [T3]);
});

test('daily bars are stamped on their IST date', async () => {
  const { provider } = setup({ candles: [candle(Date.parse('2026-11-26T00:00:00+05:30'))] });
  const [bar] = await provider.getBars('RELIANCE', 'D', {});
  assert.equal(bar.time, Date.parse('2026-11-26T00:00:00Z'));
});

test('a good reply reports how old the candles are', async () => {
  const { provider, statuses } = setup();
  await provider.getBars('RELIANCE', '5', {});
  assert.deepEqual(statuses, [{ symbol: 'RELIANCE', timeframe: '5', meta: { asOf: '2026-11-26T04:00:00Z', stale: false } }]);
});

test('a refused request reports and rejects', async () => {
  const { provider, replies, statuses } = setup();
  replies.history = 429;
  await assert.rejects(provider.getBars('RELIANCE', '5', {}), { status: 429 });
  assert.deepEqual(statuses, [{ symbol: 'RELIANCE', timeframe: '5', failed: true, status: 429 }]);
});

test('two subscribers share one poll', async () => {
  const { provider, urls, timers, tick } = setup();
  const seen = [[], []];
  provider.subscribe('RELIANCE', '5', bar => seen[0].push(bar.time));
  provider.subscribe('RELIANCE', '5', bar => seen[1].push(bar.time));
  await tick();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, POLL_MS);
  assert.equal(urls.length, 1);
  assert.deepEqual(seen, [[T2], [T2]]);
});

test('a poll sends only bars from the last one delivered on', async () => {
  const { provider, replies, tick } = setup();
  await provider.getBars('RELIANCE', '5', {});
  const seen = [];
  provider.subscribe('RELIANCE', '5', bar => seen.push([bar.time, bar.close]));
  replies.history = [candle(T1), candle(T2, 9), candle(T3, 4)];
  await tick();
  await tick();
  assert.deepEqual(seen, [[T2, 9], [T3, 4], [T3, 4]]);
});

test('a hidden tab does not poll; refresh() polls once visible', async () => {
  const { provider, urls, tick, settle, hide } = setup();
  provider.subscribe('RELIANCE', '5', () => {});
  hide(true);
  await tick();
  assert.equal(urls.length, 0);
  hide(false);
  provider.refresh();
  await settle();
  assert.equal(urls.length, 1);
});

test('a failed poll keeps polling', async () => {
  const { provider, replies, tick, timers } = setup();
  const seen = [];
  provider.subscribe('RELIANCE', '5', bar => seen.push(bar.time));
  replies.history = 503;
  await tick();
  replies.history = [candle(T2)];
  await tick();
  assert.equal(timers[0].cancelled, false);
  assert.deepEqual(seen, [T2]);
});

// The chart is empty then, so sending only the newest bar would draw a single candle.
test('the first good poll after a failed first load sends every bar, later ones do not', async () => {
  const { provider, replies, tick } = setup();
  replies.history = 429;
  await assert.rejects(provider.getBars('RELIANCE', '5', {}));
  const seen = [];
  provider.subscribe('RELIANCE', '5', bar => seen.push(bar.time));
  await tick();
  replies.history = [candle(T1), candle(T2)];
  await tick();
  await tick();
  assert.deepEqual(seen, [T1, T2, T2]);
});

test('a failed reload after a good one also leaves a chart that needs every bar', async () => {
  const { provider, replies, tick } = setup();
  await provider.getBars('RELIANCE', '5', {});
  replies.history = 429;
  await assert.rejects(provider.getBars('RELIANCE', '5', {}));
  const seen = [];
  provider.subscribe('RELIANCE', '5', bar => seen.push(bar.time));
  replies.history = [candle(T1), candle(T2)];
  await tick();
  assert.deepEqual(seen, [T1, T2]);
});

test('on a shared poll only the chart whose load failed is sent every bar', async () => {
  const { provider, replies, tick } = setup();
  const seen = [[], []];
  await provider.getBars('RELIANCE', '5', {});
  provider.subscribe('RELIANCE', '5', bar => seen[0].push(bar.time));
  replies.history = 429;
  await assert.rejects(provider.getBars('RELIANCE', '5', {}));
  provider.subscribe('RELIANCE', '5', bar => seen[1].push(bar.time));
  replies.history = [candle(T1), candle(T2)];
  await tick();
  assert.deepEqual(seen, [[T2], [T1, T2]]);
});

test('a good load after a failed one clears the need for every bar', async () => {
  const { provider, replies, tick } = setup();
  replies.history = 429;
  await assert.rejects(provider.getBars('RELIANCE', '5', {}));
  replies.history = [candle(T1), candle(T2)];
  await provider.getBars('RELIANCE', '5', {});
  const seen = [];
  provider.subscribe('RELIANCE', '5', bar => seen.push(bar.time));
  await tick();
  assert.deepEqual(seen, [T2]);
});

test('unsubscribing the last listener cancels the timer', async () => {
  const { provider, timers } = setup();
  const first = provider.subscribe('RELIANCE', '5', () => {});
  const second = provider.subscribe('RELIANCE', '5', () => {});
  first();
  assert.equal(timers[0].cancelled, false);
  second();
  assert.equal(timers[0].cancelled, true);
});

test('a reply that arrives after unsubscribing is dropped', async () => {
  const { provider, tick, timers, settle } = setup();
  const seen = [];
  const stop = provider.subscribe('RELIANCE', '5', bar => seen.push(bar.time));
  timers[0].fn();
  stop();
  await settle();
  assert.deepEqual(seen, []);
});

test('indices have no volume', async () => {
  const { provider } = setup();
  assert.equal((await provider.getSymbolInfo('NIFTY50')).volume, false);
  assert.deepEqual(await provider.getSymbolInfo('RELIANCE'), {
    ticker: 'RELIANCE', timezone: 'Asia/Kolkata',
    timeframes: { finest: '5', default: 'D', list: ['5', '30', 'D', 'W'] }, volume: true
  });
});
