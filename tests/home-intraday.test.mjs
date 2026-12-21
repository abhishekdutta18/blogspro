/**
 * Intraday data for the stock explorer's 1H / 1D / 1W ranges. One Wickline request per stock (tf=1m, the
 * last ~7 sessions of minute bars) is cut three ways: the last 60 minutes, today in 5-minute steps and the
 * last five sessions in 15-minute steps. Bars carry `time` (exchange wall clock shown as UTC) and `utcTime`
 * (the real instant); only utcTime is used.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { intradayFromBars, istSession, INTRADAY_RANGES } from '../scripts/lib/home-wickline/intraday.js';
import { alignCloses } from '../scripts/lib/home-wickline/stocks.js';
import { publishHomeIntraday } from '../scripts/publish-home-intraday.js';

const IST_S = 19_800;
/** UTC seconds for an IST wall-clock time. */
const ist = (iso) => Date.parse(`${iso}Z`) / 1000 - IST_S;
/** One-minute bars for a session from 09:15 to `endHm`, closing at base + minutes since the open. */
function session(day, endHm = '15:29', base = 100) {
  const open = ist(`${day}T09:15:00`);
  const end = ist(`${day}T${endHm}:00`);
  return Array.from({ length: (end - open) / 60 + 1 }, (_, i) => ({ time: open + IST_S + i * 60, utcTime: open + i * 60, close: base + i }));
}
const WEEK = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
const DAYS = ['2026-11-27', '2026-11-30', ...WEEK];

test('istSession dates a bar by the Indian calendar day', () => {
  assert.equal(istSession(ist('2026-12-07T09:15:00')), '2026-12-07');
  assert.equal(istSession(ist('2026-12-07T00:10:00')), '2026-12-07', '00:10 IST is still the 6th in UTC');
});

test('intradayFromBars keeps the last hour by minute, today by 5 minutes and five sessions by 15 minutes', () => {
  const bars = DAYS.flatMap((d) => session(d));
  const out = intradayFromBars(bars);
  assert.equal(out.session, '2026-12-07');
  assert.equal(out['1H'].length, 60);
  assert.deepEqual(out['1H'].at(-1), [ist('2026-12-07T15:29:00') * 1000, 100 + 374]);
  assert.equal(out['1D'].length, 75, '09:15-15:29 is 75 five-minute steps');
  assert.deepEqual(out['1D'][0], [ist('2026-12-07T09:15:00') * 1000, 104], 'a step closes on its last minute');
  assert.equal(out['1W'].length, 5 * 25, 'five sessions of 25 fifteen-minute steps');
  assert.equal(istSession(out['1W'][0][0] / 1000), '2026-12-01');
});

test('intradayFromBars uses only the session so far, and ignores bars without a price', () => {
  const bars = [...session('2026-12-04'), ...session('2026-12-07', '10:14'), { time: 1, utcTime: null, close: 5 }, { time: 2, utcTime: ist('2026-12-07T10:15:00'), close: null }];
  const out = intradayFromBars(bars);
  assert.equal(out['1H'].length, 60);
  assert.equal(out['1D'].length, 12);
  assert.equal(INTRADAY_RANGES['1D'].stepS, 300);
  assert.deepEqual(intradayFromBars([]), null);
});

test('alignCloses orders numeric times numerically', () => {
  const { dates, closes } = alignCloses(new Map([['A', [[900, 1], [1_000, 2]]], ['B', [[1_000, 3]]]]), 5);
  assert.deepEqual(dates, [900, 1_000]);
  assert.deepEqual(closes.get('B'), [null, 3]);
});

const json = (body) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body });
const HEATMAP = { rows: [{ s: 'BIG.NS', n: 'Big Ltd', sec: 'Energy', p: 100, c: 1, m: 300 }, { s: 'MID.NS', n: 'Mid Ltd', sec: 'Energy', p: 50, c: -1, m: 200 }] };
const OPEN = Date.UTC(2026, 11, 7, 6, 0); // Monday 11:30 IST
const SHUT = Date.UTC(2026, 11, 6, 6, 0); // Sunday

function wickline(calls, { fail = [] } = {}) {
  return async (url) => {
    const u = new URL(url);
    calls.push(u.pathname + u.search);
    if (u.pathname === '/api/heatmap') return json(HEATMAP);
    const symbol = u.searchParams.get('symbol');
    if (fail.includes(symbol)) return { ok: false, status: 502, headers: new Headers() };
    return json({ bars: DAYS.flatMap((d) => session(d, d === '2026-12-07' ? '11:29' : '15:29', symbol === 'BIG.NS' ? 300 : 50)) });
  };
}
const CONFIG = { baseUrl: 'https://w.example', token: null };
const tempOut = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'intraday-')), 'data', 'intraday.json');

test('publishHomeIntraday writes aligned 1H/1D/1W series from one minute-bar request per stock', async () => {
  const out = tempOut();
  const calls = [];
  const result = await publishHomeIntraday({ out, config: CONFIG, fetchImpl: wickline(calls), now: OPEN, size: 2 });
  assert.equal(result.written, true);
  assert.deepEqual(calls.filter((c) => c.includes('chart')), ['/api/yahoo/chart?symbol=BIG.NS&tf=1m', '/api/yahoo/chart?symbol=MID.NS&tf=1m']);
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(file.session, '2026-12-07');
  assert.equal(file.ranges['1D'].times.length, 27, '09:15-11:29');
  assert.deepEqual(file.stocks.map((s) => [s.symbol, s.series['1H'].length, s.series['1H'].at(-1)]), [['BIG', 60, 300 + 134], ['MID', 60, 50 + 134]]);
});

test('publishHomeIntraday idles while NSE is shut once a file exists, and keeps it when Wickline is down', async () => {
  const out = tempOut();
  await publishHomeIntraday({ out, config: CONFIG, fetchImpl: wickline([]), now: OPEN, size: 2 });
  const calls = [];
  const idle = await publishHomeIntraday({ out, config: CONFIG, fetchImpl: wickline(calls), now: SHUT, size: 2 });
  assert.deepEqual([idle.written, idle.reason, calls.length], [false, 'market shut', 0]);

  const down = async () => { throw new TypeError('fetch failed'); };
  const failed = await publishHomeIntraday({ out, config: CONFIG, fetchImpl: down, now: OPEN + 60_000, size: 2 });
  assert.equal(failed.written, false);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).fetchedAt, OPEN);
});

test('publishHomeIntraday runs once while shut when there is no file yet, and leaves out a stock whose bars fail', async () => {
  const out = tempOut();
  const result = await publishHomeIntraday({ out, config: CONFIG, fetchImpl: wickline([], { fail: ['MID.NS'] }), now: SHUT, size: 2 });
  assert.equal(result.written, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).stocks.map((s) => s.symbol), ['BIG']);
});
