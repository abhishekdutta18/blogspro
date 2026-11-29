/** Stock chart page logic (frontend/src/lib/stock.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RANGES, TIMEFRAMES, parseQuery, toQuery, chartTheme, toBars, chartOptions, CHART_SETTINGS, sameCandles, followView, priceNote, createLatest, fetchHistory, searchSymbols, stateMessage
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

test('daily and weekly bars are stamped on their IST date at 00:00 UTC, as Vela reads them', () => {
  const midnightIst = Date.parse('2026-11-26T00:00:00+05:30');
  for (const range of ['6M', '1Y', '5Y']) {
    assert.equal(toBars([{ time: midnightIst, close: 1 }], range)[0].time, Date.parse('2026-11-26T00:00:00Z'));
  }
});

test('intraday bars keep their time', () => {
  const bar = { time: Date.parse('2026-11-26T09:15:00+05:30'), close: 1 };
  assert.deepEqual(toBars([bar], '1D'), [bar]);
  assert.deepEqual(toBars([bar], '1M'), [bar]);
});

test('unknown volume is left out of a bar', () => {
  assert.equal('volume' in toBars([{ time: 0, close: 1, volume: null }], '1D')[0], false);
});

test('the chart is read-only candles: Vela\'s drawing toolbar stays hidden', () => {
  const theme = { background: '#fff' };
  const bar = { time: Date.parse('2026-11-26T09:15:00+05:30'), close: 1 };
  assert.deepEqual(chartOptions([bar], '1D', theme), { data: [bar], timeframe: '5', theme, drawings: false });
});

test('chart times are IST and no bar-close countdown suggests the candles are live', () => {
  assert.deepEqual(CHART_SETTINGS, { timezone: 'Asia/Kolkata', countdown: false });
});

test('the legend buttons that can remove the volume bars are hidden', () => {
  const page = readFileSync(new URL('../frontend/src/pages/stock.astro', import.meta.url), 'utf8');
  assert.match(page, /<style is:global>\s*\[data-chart\] span:has\(> \.vela-ind-close\) \{ display: none !important; \}/);
});

test('a refresh with identical candles is recognised', () => {
  const bar = { time: 1, open: 1, high: 2, low: 1, close: 2, volume: 5 };
  assert.equal(sameCandles([bar], [{ ...bar }]), true);
  assert.equal(sameCandles([bar], [{ ...bar, close: 3 }]), false);
  assert.equal(sameCandles([bar], [bar, { ...bar, time: 2 }]), false);
  assert.equal(sameCandles(null, [bar]), false);
});

test('a view that reaches the newest candle moves with it and keeps its zoom', () => {
  // One candle of room on the right, or the newest candle is drawn half off the chart.
  assert.deepEqual(followView({ from: 100, to: 200 }, 200, 230, 10), { from: 130, to: 240 });
});

test('a view scrolled into history stays where the reader left it', () => {
  const view = { from: 10, to: 50 };
  assert.deepEqual(followView(view, 200, 230), view);
  assert.equal(followView(null, 200, 230), undefined);
});

test('the header price says how old it is, and when it could not be refreshed', () => {
  const meta = { asOf: '2026-11-27T04:00:00Z', stale: false };
  assert.equal(priceNote({ meta }), 'Price: Updated 09:30:00');
  assert.equal(priceNote({ meta: { ...meta, stale: true } }), 'Price: Stale · Updated 09:30:00');
  assert.equal(priceNote({ failed: true }), 'Price: Stale · the last refresh failed');
});

test('market page stock cards link to the chart page', () => {
  const page = readFileSync(new URL('../market.html', import.meta.url), 'utf8');
  assert.match(page, /<a class="stock-card" href="\/stock\.html\?symbol=\$\{encodeURIComponent\(symbol\)\}">/);
});
