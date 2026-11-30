import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { INSTRUMENTS } from '../src/market/instruments.js';
import { searchInstruments } from '../src/market/search.js';

const TOKEN = 'secret-analytics-token';
const ROWS = [['2026-11-26T00:00:00+05:30', 100, 110, 90, 105, 500, 0]];
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
const candles = () => reply(200, { status: 'success', data: { candles: ROWS } });

const servers = [];
after(() => servers.forEach(s => s.close()));

async function start({ upstream = candles, env = { UPSTOX_ANALYTICS_TOKEN: TOKEN },
  now = () => Date.parse('2026-11-27T04:00:00Z') } = {}) {
  const calls = [];
  const fetchImpl = async url => { calls.push(new URL(url)); return upstream(); };
  const app = createApp(loadConfig({ DB_PATH: ':memory:', ...env }), { fetchImpl, now });
  const server = createServer(app.handle);
  servers.push(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { ip } = {}) => {
    const res = await fetch(base + path, { headers: ip ? { 'X-Real-IP': ip } : {} });
    return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
  };
  return { call, calls };
}

test('history carries candles in the envelope, 6M by default', async () => {
  const { call, calls } = await start();
  const res = await call('/api/market/history?symbol=reliance');
  assert.equal(res.status, 200);
  assert.equal(res.cache, 'public, max-age=30');
  assert.deepEqual(res.body.data, {
    symbol: 'RELIANCE', name: INSTRUMENTS.find(i => i.symbol === 'RELIANCE').name, kind: 'equity', range: '6M',
    candles: [{ time: Date.parse('2026-11-26T00:00:00+05:30'), open: 100, high: 110, low: 90, close: 105, volume: 500 }]
  });
  assert.equal(res.body.meta.source, 'upstox');
  assert.equal(res.body.meta.stale, false);
  assert.match(calls[0].pathname, /^\/v3\/historical-candle\//);
});

for (const [what, query] of [
  ['no symbol', ''],
  ['two symbols', 'symbol=RELIANCE,TCS'],
  ['an unknown symbol', 'symbol=%3Cimg%3E'],
  ['an unknown range', 'symbol=RELIANCE&range=%3Cimg%3E'],
  ['a range named like an object property', 'symbol=RELIANCE&range=toString']
]) {
  test(`history refuses ${what} without calling Upstox or echoing input`, async () => {
    const { call, calls } = await start();
    const res = await call(`/api/market/history?${query}`);
    assert.equal(res.status, 400);
    assert.doesNotMatch(JSON.stringify(res.body), /img|toString/);
    assert.equal(calls.length, 0);
  });
}

test('each address gets 30 history requests a minute', async () => {
  const { call } = await start();
  for (let i = 0; i < 30; i += 1) {
    assert.equal((await call('/api/market/history?symbol=TCS', { ip: '203.0.113.1' })).status, 200);
  }
  assert.equal((await call('/api/market/history?symbol=TCS', { ip: '203.0.113.1' })).status, 429);
  assert.equal((await call('/api/market/history?symbol=TCS', { ip: '203.0.113.2' })).status, 200);
  assert.equal((await call('/api/market/search?q=tc', { ip: '203.0.113.1' })).status, 200);
});

test('each address gets 200 history requests in 30 minutes, so one reader cannot spend the quota', async () => {
  const clock = { time: Date.parse('2026-11-27T04:00:00Z') };
  const { call } = await start({ now: () => clock.time });
  const ask = ip => call('/api/market/history?symbol=TCS', { ip });
  for (let i = 0; i < 200; i += 1) {
    if (i && i % 30 === 0) clock.time += 60_000;
    assert.equal((await ask('203.0.113.1')).status, 200);
  }
  clock.time += 60_000;
  assert.equal((await ask('203.0.113.1')).status, 429);
  assert.equal((await ask('203.0.113.2')).status, 200);
  clock.time += 30 * 60_000;
  assert.equal((await ask('203.0.113.1')).status, 200);
});

test('without a token history is off and search still works', async () => {
  const { call, calls } = await start({ env: {} });
  assert.equal((await call('/api/market/history?symbol=TCS')).status, 503);
  const res = await call('/api/market/search?q=tcs');
  assert.equal(res.status, 200);
  assert.equal(res.cache, 'public, max-age=300');
  assert.deepEqual(res.body.meta, { source: 'allowlist', asOf: null, stale: false });
  assert.equal(res.body.data.results[0].symbol, 'TCS');
  assert.equal(calls.length, 0);
});

test('an upstream failure is 503 and never carries the token', async () => {
  const { call } = await start({ upstream: () => reply(500, { message: TOKEN }) });
  const res = await call('/api/market/history?symbol=TCS');
  assert.equal(res.status, 503);
  assert.equal(res.body.error, 'Market data is unavailable.');
  assert.doesNotMatch(JSON.stringify(res.body), new RegExp(TOKEN));
});

test('search puts the symbols the site shows first among prefix matches', () => {
  const results = searchInstruments('tc', INSTRUMENTS);
  assert.equal(results[0].symbol, 'TCS');
  assert.ok(results.every(r => Object.keys(r).join() === 'symbol,name,kind'));
});

test('search orders exact symbol, then prefix, then name matches', () => {
  const make = (symbol, name) => ({ symbol, name, kind: 'equity', key: 'secret' });
  const list = [make('ZED', 'ABC HOLDINGS'), make('ABCD', 'X'), make('ABC', 'Y'), make('ABE', 'Z')];
  assert.deepEqual(searchInstruments(' abc ', list).map(r => r.symbol), ['ABC', 'ABCD', 'ZED']);
});

test('search finds a company by name', () => {
  assert.ok(searchInstruments('maruti suzuki', INSTRUMENTS).some(r => r.symbol === 'MARUTI'));
});

test('search returns at most 10, and nothing for empty or overlong text', () => {
  assert.equal(searchInstruments('a', INSTRUMENTS).length, 10);
  assert.deepEqual(searchInstruments('  ', INSTRUMENTS), []);
  assert.deepEqual(searchInstruments(null, INSTRUMENTS), []);
  assert.deepEqual(searchInstruments('a'.repeat(41), INSTRUMENTS), []);
});
