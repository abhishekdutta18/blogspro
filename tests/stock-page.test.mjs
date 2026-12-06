/** Stock chart page logic (frontend/src/lib/stock.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RANGES, TIMEFRAMES, parseQuery, toQuery, chartTheme, toBars, CHART_SETTINGS, priceNote, createLatest, fetchHistory, stateMessage,
  workspaceOptions, rangeFor, rangePreset, chartRefusal, refusalNotice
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

test('history asks the site route with encoded input', async () => {
  const ok = { success: true, data: { candles: [] }, meta: {} };
  await fetchHistory('M&M', '1D', reply(200, ok));
  assert.equal(reply.url, '/api/market/history?symbol=M%26M&range=1D');
});

test('a refused request rejects with its status', async () => {
  const refused = reply(400, { success: false, error: 'Unknown symbol.' });
  await assert.rejects(fetchHistory('NOPE', '6M', refused), { status: 400 });
});

test('state messages', () => {
  assert.equal(stateMessage({ status: 400 }), 'Symbol not found');
  assert.equal(stateMessage({ candles: [] }), 'No candles for this range');
  assert.equal(stateMessage({ status: 503 }), 'Chart unavailable');
  assert.equal(stateMessage({}), 'Chart unavailable');
  assert.equal(stateMessage({ candles: [{}] }), null);
});

const access = status => async url => {
  access.url = url;
  return { ok: status < 300, status, json: async () => ({}) };
};

test('only the admin may open the charts, as the site API answers it', async () => {
  assert.equal(await chartRefusal(access(200)), null);
  assert.equal(access.url, '/api/market/access');
  assert.equal(await chartRefusal(access(401)), 401);
  assert.equal(await chartRefusal(access(403)), 403);
});

test('a failed access check is an error, not an answer', async () => {
  for (const status of [429, 500, 503]) await assert.rejects(chartRefusal(access(status)));
});

test('a refused reader is told why, and only a signed-out one is offered Authentik sign in', () => {
  assert.deepEqual(refusalNotice(401), {
    message: 'Sign in as the site admin to see charts',
    link: { href: '/outpost.goauthentik.io/start?rd=%2Fstock.html', label: 'Sign in' }
  });
  assert.deepEqual(refusalNotice(403), { message: 'Charts are available to the site admin only' });
  for (const other of [null, undefined, 400, 429, 503]) assert.equal(refusalNotice(other), null);
});

test('the page checks who is reading before it downloads the chart library', () => {
  const page = readFileSync(new URL('../frontend/src/pages/stock.astro', import.meta.url), 'utf8');
  assert.match(page, /refusalNotice\(await latestOpen\(chartRefusal\(\)\)\)[\s\S]*await loadVela\(\)/);
});

// A session can end while a chart is open.
test('the page closes the charts when a candle request is refused', () => {
  const page = readFileSync(new URL('../frontend/src/pages/stock.astro', import.meta.url), 'utf8');
  assert.match(page, /function onStatus\([\s\S]*?refusalNotice\(status\)[\s\S]*?setTimeout\(\(\) => refuse\(/);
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

test('chart times are IST and no bar-close countdown suggests the candles are live', () => {
  assert.deepEqual(CHART_SETTINGS, { timezone: 'Asia/Kolkata', countdown: false });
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

const options = () => {
  const provider = {};
  const storage = {};
  const theme = { background: '#fff' };
  const built = workspaceOptions({ query: { symbol: 'TCS', range: '6M' }, provider, storage, theme });
  return { provider, storage, theme, built };
};

test('the shell opens the URL symbol on the site provider', () => {
  const { provider, built } = options();
  assert.equal(built.symbol, 'nse:TCS');
  assert.equal(built.timeframe, 'D');
  assert.equal(built.providers.nse(), provider);
});

test('shell options', () => {
  const { storage, theme, built } = options();
  assert.equal(built.layout, '1');
  assert.deepEqual(built.timeframes, ['5', '30', 'D', 'W']);
  assert.equal(built.bottombar, true); // Vela needs it for the phone bar
  assert.equal(built.sidebar, true);
  assert.equal(built.persist, 'blogspro-chart');
  assert.equal(built.storage, storage);
  assert.equal(built.theme, theme);
  assert.equal(built.timezone, 'Asia/Kolkata');
  assert.deepEqual(built.drawings, { clearOnSymbolChange: true });
  assert.equal('engines' in built, false);
});

// Vela subscribes to a provider only when live, so without this the 60 s refresh never runs.
test('the shell asks Vela for updates, so the provider is polled', () => {
  assert.equal(options().built.live, true);
});

test('the shell has no alerts bell', () => {
  const { built } = options();
  assert.deepEqual(built.topbar.left, ['symbol', 'compare', 'timeframes', 'style', 'layout', 'indicators', 'undo-redo']);
  assert.deepEqual(built.topbar.right, ['panels', 'screenshot', 'fullscreen']);
});

test('a timeframe keeps a range that uses it', () => {
  assert.equal(rangeFor('D', '6M'), '6M');
  assert.equal(rangeFor('1D', '6M'), '6M');
  assert.equal(rangeFor('D', '5Y'), '1Y');
  assert.equal(rangeFor('W', '1D'), '5Y');
  assert.equal(rangeFor('5', '1Y'), '1D');
  assert.equal(rangeFor('60', '1Y'), '1Y');
});

test('each range shows its own window', () => {
  assert.deepEqual(['1D', '1M', '6M', '1Y', '5Y'].map(rangePreset), ['ALL', '1M', '6M', '1Y', 'ALL']);
});

test('the page runs the workspace shell and leaves legend buttons visible', () => {
  const page = readFileSync(new URL('../frontend/src/pages/stock.astro', import.meta.url), 'utf8');
  assert.match(page, /import\('@luxalgo\/vela\/workspace'\)/);
  assert.doesNotMatch(page, /vela-ind-close/);
  assert.doesNotMatch(page, /data-search/);
});

// The saved workspace holds chart colours, possibly from the other colour scheme.
test('the page recolours saved and open charts when the colour scheme differs', () => {
  const page = readFileSync(new URL('../frontend/src/pages/stock.astro', import.meta.url), 'utf8');
  assert.match(page, /storage: themedStorage\(storage, theme\)/);
  assert.match(page, /applyConfig\([\s\S]*recolor\([\s\S]*setTheme\(next\)/);
});

// Vela styles itself in CSS layers, which the site's unlayered reset would otherwise override.
test('the chart keeps Vela’s own styles inside the site reset', () => {
  const page = readFileSync(new URL('../frontend/src/pages/stock.astro', import.meta.url), 'utf8');
  assert.match(page, /\[data-chart\] \*,\s*\[data-chart\] \*::before,\s*\[data-chart\] \*::after \{\s*all: revert-layer;/);
});

// Its range chips ask for candle sizes the site does not serve.
test('the desktop bottom bar is hidden and the phone bar is not', () => {
  const page = readFileSync(new URL('../frontend/src/pages/stock.astro', import.meta.url), 'utf8');
  assert.match(page, /\[data-chart\] \.vela-widget-bottombar,[^{}]*\{\s*display: none;/);
  assert.doesNotMatch(page, /vela-mobilebar/);
});

test('the phone timeframe sheet leaves out date range chips', () => {
  const page = readFileSync(new URL('../frontend/src/pages/stock.astro', import.meta.url), 'utf8');
  assert.match(page, /\.vela-tfd-heading:has\(\+ \.vela-tfd-ranges\),\s*\[data-chart\] \.vela-tfd-ranges \{\s*display: none;/);
});
