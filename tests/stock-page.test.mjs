/** Stock chart page logic (frontend/src/lib/stock.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RANGES, TIMEFRAMES, parseQuery, toQuery, chartTheme, createLatest, fetchHistory, searchSymbols, stateMessage
} from '../frontend/src/lib/stock.js';

const reply = (status, body) => async url => {
  reply.url = url;
  return { status, json: async () => body };
};

test('defaults are RELIANCE over six months', () => {
  assert.deepEqual(parseQuery(''), { symbol: 'RELIANCE', range: '6M' });
});

test('symbol is upper-cased and an unknown range falls back', () => {
  assert.deepEqual(parseQuery('?symbol=tcs&range=5Y'), { symbol: 'TCS', range: '5Y' });
  assert.equal(parseQuery('?range=toString').range, '6M');
});

test('a symbol that could not be allowlisted becomes null', () => {
  for (const bad of ['<img src=x>', 'A B', 'A,B', '"', 'A'.repeat(31)]) {
    assert.equal(parseQuery(`?symbol=${encodeURIComponent(bad)}`).symbol, null, bad);
  }
});

test('every allowlisted symbol survives a round trip through the URL', () => {
  const list = JSON.parse(readFileSync(new URL('../server/src/market/instruments.json', import.meta.url), 'utf8'));
  const lost = list.filter(({ symbol }) => parseQuery(toQuery({ symbol, range: '1Y' })).symbol !== symbol);
  assert.deepEqual(lost.map(i => i.symbol), []);
});

test('every range has a Vela timeframe', () => {
  assert.deepEqual(RANGES, ['1D', '1M', '6M', '1Y', '5Y']);
  assert.deepEqual(RANGES.map(r => TIMEFRAMES[r]), ['5', '30', 'D', 'D', 'W']);
});

test('the chart theme is built from the site tokens', () => {
  const tokens = {
    paper: ' #151412', ink: '#ece8e0', rule: '#34312c', accent: '#e8836f', up: '#5cc493', down: '#f08a78',
    font: 'IBM Plex Sans, sans-serif'
  };
  assert.deepEqual(chartTheme(tokens), {
    background: '#151412', textColor: '#ece8e0', gridColor: '#34312c', borderColor: '#34312c',
    upColor: '#5cc493', downColor: '#f08a78', fontFamily: 'IBM Plex Sans, sans-serif', ui: { accent: '#e8836f' }
  });
});

test('only the newest request resolves', async () => {
  const latest = createLatest();
  const seen = [];
  let finishOld;
  latest(new Promise(resolve => { finishOld = resolve; })).then(v => seen.push(v));
  const newer = latest(Promise.resolve('new')).then(v => seen.push(v));
  await newer;
  finishOld('old');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen, ['new']);
});

test('an older failure is silent too', async () => {
  const latest = createLatest();
  let failOld;
  let raised = false;
  latest(new Promise((_, reject) => { failOld = reject; })).catch(() => { raised = true; });
  await latest(Promise.resolve('new'));
  failOld(new Error('late'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(raised, false);
});

test('history and search ask the site routes with encoded input', async () => {
  const ok = { success: true, data: { candles: [], results: [{ symbol: 'M&M' }] }, meta: {} };
  await fetchHistory('M&M', '1D', reply(200, ok));
  assert.equal(reply.url, '/api/market/history?symbol=M%26M&range=1D');
  assert.deepEqual(await searchSymbols('a&b', reply(200, ok)), [{ symbol: 'M&M' }]);
  assert.equal(reply.url, '/api/market/search?q=a%26b');
});

test('a refused request rejects with its status', async () => {
  const refused = reply(400, { success: false, error: 'Unknown symbol.' });
  await assert.rejects(fetchHistory('NOPE', '6M', refused), { status: 400 });
  await assert.rejects(searchSymbols('x', reply(429, { success: false })), { status: 429 });
});

test('state messages', () => {
  assert.equal(stateMessage({ status: 400 }), 'Symbol not found');
  assert.equal(stateMessage({ candles: [] }), 'No candles for this range');
  assert.equal(stateMessage({ status: 503 }), 'Chart unavailable');
  assert.equal(stateMessage({}), 'Chart unavailable');
  assert.equal(stateMessage({ candles: [{}] }), null);
});
