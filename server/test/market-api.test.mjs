import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { INSTRUMENTS } from '../src/market/instruments.js';
import { daysUntilExpiry } from '../src/market/expiry.js';

const TOKEN = 'secret-analytics-token';
const keyOf = symbol => INSTRUMENTS.find(i => i.symbol === symbol).key;
const record = (symbol, extra = {}) => ({
  instrument_token: keyOf(symbol), last_price: 110, net_change: 10,
  ohlc: { open: 101, high: 111, low: 99, close: 110 }, volume: 5, ...extra
});
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
const quotesReply = records => reply(200, { status: 'success', data: Object.fromEntries(records.map((r, i) => [`k${i}`, r])) });

const servers = [];
after(() => servers.forEach(s => s.close()));

/** A running app with a fake Upstox and a controllable clock. */
async function start({ upstream = () => quotesReply([record('RELIANCE')]), env = { UPSTOX_ANALYTICS_TOKEN: TOKEN } } = {}) {
  const clock = { time: Date.parse('2026-11-27T04:00:00Z') };
  const calls = [];
  const fake = { upstream };
  const fetchImpl = async (url, init) => { calls.push({ url: new URL(url), init }); return fake.upstream(new URL(url)); };
  const app = createApp(loadConfig({ DB_PATH: ':memory:', ...env }), { fetchImpl, now: () => clock.time });
  const server = createServer(app.handle);
  servers.push(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { method = 'GET', ip } = {}) => {
    const res = await fetch(base + path, { method, headers: ip ? { 'X-Real-IP': ip } : {} });
    return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
  };
  return { call, calls, clock, fake };
}

test('quotes carry price and change in the envelope', async () => {
  const { call, calls } = await start();
  const res = await call('/api/market/quotes?symbols=RELIANCE');
  assert.equal(res.status, 200);
  assert.equal(res.cache, 'public, max-age=5');
  assert.deepEqual(res.body.data.quotes[0], {
    symbol: 'RELIANCE', name: INSTRUMENTS.find(i => i.symbol === 'RELIANCE').name, kind: 'equity',
    price: 110, change: 10, changePct: 10, open: 101, high: 111, low: 99, volume: 5
  });
  assert.equal(res.body.meta.source, 'upstox');
  assert.equal(res.body.meta.stale, false);
  assert.equal(calls[0].url.pathname, '/v2/market-quote/quotes');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
});

test('absent or zero-divisor change is null, never 0', async () => {
  const { call } = await start({
    upstream: () => quotesReply([record('RELIANCE', { net_change: undefined }), record('TCS', { last_price: 10, net_change: 10 })])
  });
  const { quotes } = (await call('/api/market/quotes?symbols=RELIANCE,TCS')).body.data;
  assert.deepEqual(quotes.map(q => q.changePct), [null, null]);
  assert.equal(quotes[0].change, null);
});

test('a symbol Upstox leaves out is listed as missing', async () => {
  const { call } = await start();
  const { data } = (await call('/api/market/quotes?symbols=RELIANCE,TCS')).body;
  assert.deepEqual(data.quotes.map(q => q.symbol), ['RELIANCE']);
  assert.deepEqual(data.missing, ['TCS']);
});

test('requests in one window share one call of at most 500 keys', async () => {
  const { call, calls } = await start();
  await Promise.all([call('/api/market/quotes?symbols=RELIANCE'), call('/api/market/quotes?symbols=RELIANCE')]);
  assert.equal(calls.length, 1);
  const keys = calls[0].url.searchParams.get('instrument_key').split(',');
  assert.ok(keys.length <= 500);
  assert.ok(keys.includes(keyOf('RELIANCE')));
});

test('only the chunks a request touches are fetched', async () => {
  const first = INSTRUMENTS[0];
  const last = INSTRUMENTS.at(-1);
  const { call, calls } = await start({
    upstream: url => quotesReply(url.searchParams.get('instrument_key').split(',')
      .map(key => ({ instrument_token: key, last_price: 1, net_change: 0 })))
  });
  const res = await call(`/api/market/quotes?symbols=${encodeURIComponent(`${first.symbol},${last.symbol}`)}`);
  assert.equal(res.body.data.quotes.length, 2);
  assert.equal(calls.length, 2);
});

test('an expired token after a good load serves stale data without leaking the token', async () => {
  const written = [];
  const original = process.stderr.write.bind(process.stderr);
  const { call, clock, fake } = await start();
  await call('/api/market/quotes?symbols=RELIANCE');
  clock.time += 15_000;
  fake.upstream = () => reply(401, { status: 'error' });
  process.stderr.write = chunk => { written.push(String(chunk)); return true; };
  let res;
  try { res = await call('/api/market/quotes?symbols=RELIANCE'); } finally { process.stderr.write = original; }
  assert.equal(res.status, 200);
  assert.equal(res.body.meta.stale, true);
  assert.match(written.join(''), /HTTP 401/);
  assert.doesNotMatch(written.join('') + JSON.stringify(res.body), new RegExp(TOKEN));
});

test('a failure with no data is 503 with null data and is not cached', async () => {
  const { call } = await start({ upstream: () => reply(500, {}) });
  const res = await call('/api/market/quotes?symbols=RELIANCE');
  assert.equal(res.status, 503);
  assert.equal(res.cache, 'no-store');
  assert.equal(res.body.success, false);
  assert.equal(res.body.data, null);
});

test('a reply with no matching record counts as a failure', async () => {
  const { call } = await start({ upstream: () => quotesReply([]) });
  assert.equal((await call('/api/market/quotes?symbols=RELIANCE')).status, 503);
});

test('without a token the market routes are off and the service stays healthy', async () => {
  const { call, calls } = await start({ env: {} });
  assert.equal((await call('/api/market/quotes')).status, 503);
  assert.equal((await call('/api/market/status')).status, 503);
  assert.equal(calls.length, 0);
  assert.equal((await call('/api/health')).status, 200);
});

test('unknown symbols, other methods and unknown routes are refused in the envelope', async () => {
  const { call, calls } = await start();
  const bad = await call('/api/market/quotes?symbols=NOPE');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.success, false);
  assert.equal((await call('/api/market/quotes', { method: 'POST' })).status, 405);
  assert.equal((await call('/api/market/orders')).status, 404);
  assert.equal(calls.length, 0);
});

test('each visitor address gets 120 requests a minute', async () => {
  const { call } = await start();
  for (let i = 0; i < 120; i += 1) await call('/api/market/quotes?symbols=RELIANCE', { ip: '198.51.100.1' });
  assert.equal((await call('/api/market/quotes?symbols=RELIANCE', { ip: '198.51.100.1' })).status, 429);
  assert.equal((await call('/api/market/quotes?symbols=RELIANCE', { ip: '198.51.100.2' })).status, 200);
});

test('status reports each exchange and null for the one that failed', async () => {
  const states = { NSE: 'NORMAL_OPEN', BSE: 'NORMAL_CLOSE' };
  const { call } = await start({
    upstream: url => {
      const exchange = url.pathname.split('/').at(-1);
      return states[exchange] ? reply(200, { status: 'success', data: { exchange, status: states[exchange] } }) : reply(500, {});
    }
  });
  const { data } = (await call('/api/market/status')).body;
  assert.deepEqual(data, {
    NSE: { open: true, status: 'NORMAL_OPEN' }, BSE: { open: false, status: 'NORMAL_CLOSE' }, MCX: null
  });
});

test('status fails when every exchange fails', async () => {
  const { call } = await start({ upstream: () => reply(500, {}) });
  assert.equal((await call('/api/market/status')).status, 503);
});

test('days until token expiry, null when unset or unreadable', () => {
  const now = Date.parse('2026-11-27T00:00:00Z');
  assert.equal(daysUntilExpiry('2026-12-27', now), 30);
  assert.equal(daysUntilExpiry(null, now), null);
  assert.equal(daysUntilExpiry('soon', now), null);
});
