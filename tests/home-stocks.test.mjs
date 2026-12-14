/**
 * Homepage stock explorer data: the largest NSE stocks from Wickline's heatmap (quote and returns, every run)
 * plus six months of daily closes from Wickline's chart endpoint (refreshed once a day, since Wickline always
 * returns a stock's full history), aligned on one shared date axis in data/stocks.json.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pickUniverse, closesFromBars, alignCloses, HISTORY_REFRESH_MS } from '../scripts/lib/home-wickline/stocks.js';
import { publishHomeStocks } from '../scripts/publish-home-stocks.js';

const NOW = Date.UTC(2026, 11, 7, 6, 0);
const DAY_S = 24 * 60 * 60;
const dayStart = (iso) => Date.parse(`${iso}T00:00:00Z`) / 1000;

const row = (s, m, over = {}) => ({ s, n: `${s} Ltd`, sec: 'Energy', p: 100, c: 1.5, m, r1w: 1, r1m: 2, r3m: 3, y1: 4, ...over });
const HEATMAP = {
  updated: NOW - 60_000,
  rows: [
    row('SMALL.NS', 10),
    row('BIG.NS', 300, { r3m: null }),
    row('MID.NS', 200, { sec: 'Technology' }),
    row('NOCAP.NS', 0),
    row('BSEONLY.BO', 500),
    row('BAD.NS', 250, { c: 'x' }),
  ],
};

test('pickUniverse keeps the largest valid NSE stocks with their quote and returns', () => {
  const universe = pickUniverse(HEATMAP, 2);
  assert.deepEqual(universe.map((s) => s.symbol), ['BIG', 'MID']);
  assert.deepEqual(universe[0], {
    symbol: 'BIG', name: 'BIG.NS Ltd', sector: 'Energy', price: 100, change: 1.5, cap: 300,
    returns: { w1: 1, m1: 2, m3: null, y1: 4 },
  });
  assert.deepEqual(pickUniverse({ rows: 'nope' }), []);
});

test('pickUniverse lists a symbol once, keeping its largest row', () => {
  const universe = pickUniverse({ rows: [row('DUP.NS', 5, { p: 1 }), row('DUP.NS', 9, { p: 2 }), row('ONE.NS', 7)] }, 5);
  assert.deepEqual(universe.map((s) => [s.symbol, s.price]), [['DUP', 2], ['ONE', 100]]);
});

test('closesFromBars keeps the last N daily closes as dates, rounded to paise', () => {
  const bars = [
    { time: dayStart('2026-12-01'), close: 1300.123 },
    { time: dayStart('2026-12-02'), close: null },
    { time: dayStart('2026-12-03'), close: 1320.456 },
    { time: dayStart('2026-12-04'), close: 1341.5999755859375 },
  ];
  assert.deepEqual(closesFromBars(bars, 2), [['2026-12-03', 1320.46], ['2026-12-04', 1341.6]]);
  assert.deepEqual(closesFromBars(undefined, 2), []);
});

test('alignCloses puts every stock on the union of the last N dates, with gaps as null', () => {
  const aligned = alignCloses(new Map([
    ['A', [['2026-12-01', 1], ['2026-12-02', 2], ['2026-12-04', 4]]],
    ['B', [['2026-12-02', 20], ['2026-12-03', 30], ['2026-12-04', 40]]],
  ]), 3);
  assert.deepEqual(aligned.dates, ['2026-12-02', '2026-12-03', '2026-12-04']);
  assert.deepEqual(aligned.closes.get('A'), [2, null, 4]);
  assert.deepEqual(aligned.closes.get('B'), [20, 30, 40]);
});

const json = (body) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body });
const barsFor = (base) => Array.from({ length: 5 }, (_, i) => ({ time: dayStart('2026-12-01') + i * DAY_S, close: base + i }));

function wickline(calls, { failCharts = [] } = {}) {
  return async (url) => {
    const u = new URL(url);
    calls.push(u.pathname + u.search);
    if (u.pathname === '/api/heatmap') return json(HEATMAP);
    const symbol = u.searchParams.get('symbol');
    if (failCharts.includes(symbol)) return { ok: false, status: 502, headers: new Headers() };
    return json({ meta: { symbol }, bars: barsFor(symbol.startsWith('BIG') ? 300 : 200) });
  };
}

const CONFIG = { baseUrl: 'https://w.example', token: 't' };
const tempOut = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stocks-')), 'data', 'stocks.json');

test('publishHomeStocks writes quotes and aligned closes for the universe', async () => {
  const out = tempOut();
  const calls = [];
  const result = await publishHomeStocks({ out, config: CONFIG, fetchImpl: wickline(calls), now: NOW, size: 2 });
  assert.equal(result.written, true);
  assert.ok(calls.includes('/api/yahoo/chart?symbol=BIG.NS&interval=1d'));
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(file.historyFetchedAt, NOW);
  assert.equal(file.dates.length, 5);
  assert.deepEqual(file.stocks.map((s) => [s.symbol, s.closes.at(-1)]), [['BIG', 304], ['MID', 204]]);
});

test('publishHomeStocks reuses fresh history and only fetches charts for new members', async () => {
  const out = tempOut();
  await publishHomeStocks({ out, config: CONFIG, fetchImpl: wickline([]), now: NOW, size: 1 });
  const calls = [];
  const later = NOW + 15 * 60_000;
  await publishHomeStocks({ out, config: CONFIG, fetchImpl: wickline(calls), now: later, size: 2 });
  assert.deepEqual(calls.filter((c) => c.startsWith('/api/yahoo/chart')), ['/api/yahoo/chart?symbol=MID.NS&interval=1d'], 'BIG kept from the morning');
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(file.historyFetchedAt, NOW, 'a top-up does not count as a full refresh');
  assert.equal(file.fetchedAt, later);
  assert.deepEqual(file.stocks.map((s) => s.symbol), ['BIG', 'MID']);

  const nextDay = NOW + HISTORY_REFRESH_MS + 1;
  const refresh = [];
  await publishHomeStocks({ out, config: CONFIG, fetchImpl: wickline(refresh), now: nextDay, size: 2 });
  assert.equal(refresh.filter((c) => c.startsWith('/api/yahoo/chart')).length, 2, 'stale history is refetched for everyone');
});

test('publishHomeStocks keeps a stock listed without a chart when its history fails, and keeps the file when the heatmap fails', async () => {
  const out = tempOut();
  await publishHomeStocks({ out, config: CONFIG, fetchImpl: wickline([], { failCharts: ['MID.NS'] }), now: NOW, size: 2 });
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(file.stocks.find((s) => s.symbol === 'MID').closes, [null, null, null, null, null]);

  const down = async () => { throw new TypeError('fetch failed'); };
  const result = await publishHomeStocks({ out, config: CONFIG, fetchImpl: down, now: NOW + 60_000, size: 2 });
  assert.equal(result.written, false);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).fetchedAt, NOW);
});
