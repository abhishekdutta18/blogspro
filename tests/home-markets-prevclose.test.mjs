/**
 * The previous close between sessions. Yahoo's daily closes for the rupee crosses are wrong (EUR/INR
 * 14 Dec 2026: daily 96.699, last traded 99.045), so currencies measure from the previous session's
 * five-minute bars; every other instrument checks the daily bar dates before picking a previous close.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { sessionQuote, FIVE_DAY_BARS } from '../scripts/lib/market-edition/home-markets.js';
import { publishHomeMarkets } from '../scripts/publish-home-markets.js';
import { publishExtendedMarkets } from '../scripts/publish-home-markets-extended.js';

const ms = (iso) => Date.parse(`${iso}Z`);
const flat = (iso, close) => ({ t: ms(iso), open: close, high: close, low: close, close });
const quote = (over = {}) => ({ ok: true, symbol: 'EURINR=X', price: 98.9938, prevClose: 99.0206, change: -0.0268,
  changePct: -0.03, asOf: ms('2026-12-15T23:50:00'), exchangeTz: 'Europe/London', bars: [], ...over });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-3, `${actual} is not ${expected}`);

// The real figures of 16 Dec: today's daily bar is empty (dropped by parseBars), 14 Dec's close is wrong.
const BAD_DAILY = { ok: true, bars: [flat('2026-12-11T00:00:00', 99.7), flat('2026-12-14T00:00:00', 96.699), flat('2026-12-15T00:00:00', 98.958)] };
const FIVE_DAY = { ok: true, bars: [
  flat('2026-12-14T00:05:00', 99.6), flat('2026-12-14T23:55:00', 99.0448),
  flat('2026-12-15T00:00:00', 99.04), flat('2026-12-15T12:00:00', 99.3), flat('2026-12-15T23:50:00', 98.9938),
] };

test('a currency between sessions is measured from the previous session\'s five-minute close', () => {
  const s = sessionQuote(quote(), BAD_DAILY, FIVE_DAY);
  assert.equal(s.prevClose, 99.0448);
  near(s.changePct, -0.0515);
  assert.deepEqual([s.open, s.dayLow, s.dayHigh], [99.04, 98.9938, 99.3], 'open and range are the quote\'s session');
});

test('a currency never takes its previous close from the daily bars', () => {
  const s = sessionQuote(quote(), BAD_DAILY, { ok: false });
  assert.deepEqual([s.prevClose, s.change, s.changePct, s.open, s.dayLow, s.dayHigh], [null, null, null, null, null, null]);
});

test('a currency quote from a day with no bars yet measures one day, not two', () => {
  const s = sessionQuote(quote({ price: 99.1, asOf: ms('2026-12-16T00:00:30') }), BAD_DAILY, FIVE_DAY);
  assert.equal(s.prevClose, 98.9938, '15 Dec, not 14 Dec');
  assert.deepEqual([s.open, s.dayLow, s.dayHigh], [null, null, null]);
});

test('with today\'s daily bar missing, the last daily bar is the previous close', () => {
  const gold = quote({ symbol: 'GC=F', price: 4000, asOf: ms('2026-12-16T01:00:00'), exchangeTz: 'America/New_York' });
  const daily = { ok: true, bars: [flat('2026-12-11T05:00:00', 3900), flat('2026-12-14T05:00:00', 3950)] };
  // 16 Dec 01:00 UTC is still 15 Dec in New York, so the 14 Dec bar is the previous session.
  const s = sessionQuote(gold, daily);
  assert.equal(s.prevClose, 3950, 'not 3900, which would be a two-session move');
  assert.deepEqual([s.open, s.dayLow, s.dayHigh], [null, null, null]);
});

// ── Both publishers ──────────────────────────────────────────────────────────────────────────────────────

const PRICES = { 'EURINR=X': [98.9938, 99.0448, 96.699], 'GBPINR=X': [118.0895, 118.3938, 119.415], 'JPYINR=X': [0.56846, 0.56961, 0.55526] };

/** Yahoo between sessions: an empty one-day window, a wrong 14 Dec daily close and true five-minute bars. */
async function fakeYahoo(url) {
  const u = decodeURIComponent(String(url));
  const [price, close14, badDaily] = PRICES[u.match(/chart\/([^?]+)/)[1]] ?? [100, 99, 90];
  const rows = u.includes(FIVE_DAY_BARS)
    ? [['2026-12-14T00:05:00', close14], ['2026-12-14T23:55:00', close14], ['2026-12-15T00:00:00', price], ['2026-12-15T23:50:00', price]]
    : u.includes('interval=1d') ? [['2026-12-14T00:00:00', badDaily], ['2026-12-15T00:00:00', price]] : [];
  const closes = rows.map((r) => r[1]);
  const body = { chart: { result: [{
    meta: { regularMarketPrice: price, chartPreviousClose: price, regularMarketTime: ms('2026-12-15T23:50:00') / 1000, exchangeTimezoneName: 'Europe/London' },
    timestamp: rows.map((r) => ms(r[0]) / 1000),
    indicators: { quote: [{ open: closes, high: closes, low: closes, close: closes }] },
  }] } };
  return { ok: true, status: 200, json: async () => body };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'prevclose-'));
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).items;
const NOW = ms('2026-12-16T01:00:00');

test('the core feed shows EUR/INR and GBP/INR moves from the real previous close', async () => {
  const out = path.join(tmp(), 'markets.json');
  await publishHomeMarkets({ out, fetchImpl: fakeYahoo, now: NOW });
  const change = (symbol) => read(out).find((i) => i.symbol === symbol).change;
  assert.deepEqual([change('EURINR'), change('GBPINR')], ['-0.05%', '-0.26%']);
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
});

test('the extended feed shows the JPY/INR move from the real previous close', async () => {
  const dir = tmp();
  await publishExtendedMarkets({ outDir: dir, fetchImpl: fakeYahoo, now: NOW, pauseMs: 0, concurrency: 4 });
  assert.equal(read(path.join(dir, 'fx.json')).find((i) => i.symbol === 'JPYINR').change, '-0.20%');
  fs.rmSync(dir, { recursive: true, force: true });
});
