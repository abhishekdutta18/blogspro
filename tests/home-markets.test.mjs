/**
 * Homepage market data tests — quote day range/open parsing, display formatting per instrument style,
 * merging with the previous file when a quote fails, and the publisher's atomic write and refusal to
 * replace good data with nothing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseChart, parseBars } from '../scripts/lib/market-edition/market-data.js';
import { HOME_INSTRUMENTS, buildHomeMarkets, formatHomeItem, sessionQuote } from '../scripts/lib/market-edition/home-markets.js';
import { publishHomeMarkets } from '../scripts/publish-home-markets.js';

const NOW = Date.UTC(2026, 10, 23, 7, 30);
const quote = (over = {}) => ({ ok: true, price: 25634.9, prevClose: 25800, change: -165.1, changePct: -0.64, dayHigh: 25700, dayLow: 25500.1, open: 25780, asOf: NOW - 60_000, exchangeTz: 'Asia/Kolkata', ...over });

test('parseChart also returns the day range and open, treating zero or missing as unknown', () => {
  const full = parseChart({ chart: { result: [{ meta: { regularMarketPrice: 110, chartPreviousClose: 100, regularMarketDayHigh: 111, regularMarketDayLow: 99 }, indicators: { quote: [{ open: [101] }] } }] } });
  assert.deepEqual([full.dayHigh, full.dayLow, full.open], [111, 99, 101]);
  const zeros = parseChart({ chart: { result: [{ meta: { regularMarketPrice: 4.9, regularMarketDayHigh: 0, regularMarketDayLow: 0 } }] } });
  assert.deepEqual([zeros.dayHigh, zeros.dayLow, zeros.open], [null, null, null]);
});

test('every homepage instrument has a Yahoo symbol and a known display style', () => {
  const styles = new Set(['inr', 'num', 'fx2', 'fx4', 'usd', 'usd0', 'yield']);
  for (const i of HOME_INSTRUMENTS) {
    assert.ok(i.symbol && i.yahoo, i.symbol);
    assert.ok(styles.has(i.style), `${i.symbol} style ${i.style}`);
  }
  assert.equal(new Set(HOME_INSTRUMENTS.map((i) => i.symbol)).size, HOME_INSTRUMENTS.length, 'symbols are unique');
});

test('formatHomeItem formats price, change, range and open by style, with chart data', () => {
  const points = [{ t: NOW - 120_000, close: 25700.123456 }, { t: NOW - 60_000, close: 25634.9 }];
  const nifty = formatHomeItem({ symbol: 'NSE:NIFTY', style: 'inr' }, quote({ points }), NOW);
  assert.deepEqual(nifty, {
    symbol: 'NSE:NIFTY', price: '25,634.90', change: '-0.64%', direction: 'down', isPositive: false,
    range: '25,500.10 – 25,700.00', open: '25,780.00', asOf: NOW - 60_000, live: true,
    last: 25634.9, prevClose: 25800,
    fmt: { locale: 'en-IN', digits: 2, prefix: '', suffix: '' },
    points: [[Math.floor((NOW - 120_000) / 1000), 25700.1], [Math.floor((NOW - 60_000) / 1000), 25634.9]],
  });
  const lakh = formatHomeItem({ symbol: 'BSE:SENSEX', style: 'inr' }, quote({ price: 183410.21, changePct: 0.61, change: 1 }), NOW);
  assert.equal(lakh.price, '1,83,410.21', 'Indian grouping for INR indices');
  assert.equal(lakh.change, '+0.61%');

  const yieldItem = formatHomeItem({ symbol: 'US10Y', style: 'yield' }, quote({ price: 4.912, change: -0.14, changePct: -2.77, dayHigh: null, dayLow: null, open: null, asOf: NOW - 5 * 3600_000 }), NOW);
  assert.deepEqual([yieldItem.price, yieldItem.change, yieldItem.range, yieldItem.open, yieldItem.live], ['4.91%', '-14 bp', null, null, false]);

  assert.equal(formatHomeItem({ symbol: 'GOLD', style: 'usd' }, quote({ price: 3883.9 }), NOW).price, '$3,883.90');
  assert.equal(formatHomeItem({ symbol: 'BTCUSDT', style: 'usd0' }, quote({ price: 65220.4 }), NOW).price, '$65,220');
  assert.equal(formatHomeItem({ symbol: 'EURUSD', style: 'fx4' }, quote({ price: 1.09213 }), NOW).price, '1.0921');
  assert.equal(formatHomeItem({ symbol: 'X', style: 'num' }, quote({ changePct: null, change: null }), NOW).change, '—', 'no previous close: no change');
});

test('chart points are capped at 120, keep the latest point, and default to none', () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ t: NOW - (300 - i) * 60_000, close: 100 + i }));
  const item = formatHomeItem({ symbol: 'BTCUSDT', style: 'usd0' }, quote({ points: many }), NOW);
  assert.ok(item.points.length <= 120);
  assert.deepEqual(item.points.at(-1), [Math.floor(many.at(-1).t / 1000), 399]);
  assert.ok(item.points.every((p, i, all) => i === 0 || p[0] > all[i - 1][0]), 'times increase');
  assert.deepEqual(item.fmt, { locale: 'en-US', digits: 0, prefix: '$', suffix: '' });
  assert.deepEqual(formatHomeItem({ symbol: 'X', style: 'num' }, quote(), NOW).points, []);
  assert.deepEqual(formatHomeItem({ symbol: 'US10Y', style: 'yield' }, quote(), NOW).fmt.suffix, '%');
});

test('buildHomeMarkets keeps the last good row for an instrument whose quote failed this time', () => {
  const instruments = [{ symbol: 'NSE:NIFTY', yahoo: '^NSEI', style: 'inr' }, { symbol: 'SPX', yahoo: '^GSPC', style: 'num' }];
  const previous = { generatedAt: NOW - 600_000, items: [{ symbol: 'SPX', price: '6,800.00', change: '-3.70%', isPositive: false, range: null, open: null, asOf: NOW - 9 * 3600_000, live: true }] };
  const out = buildHomeMarkets(instruments, [quote(), { ok: false }], { previous, now: NOW });
  assert.equal(out.generatedAt, NOW);
  assert.deepEqual(out.items.map((i) => i.symbol), ['NSE:NIFTY', 'SPX']);
  assert.equal(out.items[1].price, '6,800.00');
  assert.equal(out.items[1].live, false, 'a kept row is re-judged against now');
  assert.equal(out.fresh, 1);

  const nothing = buildHomeMarkets(instruments, [{ ok: false }, { ok: false }], { previous: null, now: NOW });
  assert.deepEqual([nothing.items.length, nothing.fresh], [0, 0]);
});

test('publishHomeMarkets writes atomically and never replaces good data with an all-failed fetch', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-markets-'));
  const out = path.join(dir, 'data', 'markets.json');
  const urls = [];
  const bar = Math.floor(NOW / 1000);
  const okFetch = async (url) => {
    urls.push(url);
    return { ok: true, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 100, chartPreviousClose: 99, regularMarketTime: bar }, timestamp: [bar - 300, bar], indicators: { quote: [{ open: [99.5, 99.8], close: [99.8, 100] }] } }] } }) };
  };
  const first = await publishHomeMarkets({ out, fetchImpl: okFetch, now: NOW });
  assert.equal(first.written, true);
  assert.equal(urls.filter((u) => u.includes('interval=5m&range=1d')).length, HOME_INSTRUMENTS.length, 'one intraday request per instrument gives quote and chart');
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(saved.items.length, HOME_INSTRUMENTS.length);
  assert.deepEqual(saved.items[0].points, [[bar - 300, 99.8], [bar, 100]]);
  assert.deepEqual(fs.readdirSync(path.dirname(out)), ['markets.json'], 'no temp file left behind');

  const failFetch = async () => ({ ok: false, status: 503 });
  const second = await publishHomeMarkets({ out, fetchImpl: failFetch, now: NOW + 600_000 });
  assert.equal(second.written, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), saved, 'the good file is untouched');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Session figures from one window of bars (weekend commodities, FX day range) ──────────────────────────

const bar = (t, open, high, low, close) => ({ t, open, high, low, close });

test('parseBars returns OHLC bars, skipping bars without a close and filling a missing open/high/low', () => {
  const json = { chart: { result: [{ timestamp: [10, 20, 30], indicators: { quote: [{ open: [1, null, 3], high: [2, 5, null], low: [0.5, 1, 2.5], close: [1.5, 4, null] }] } }] } };
  assert.deepEqual(parseBars(json), [bar(10_000, 1, 2, 0.5, 1.5), bar(20_000, 4, 5, 1, 4)]);
  assert.deepEqual(parseBars({}), []);
});

test('sessionQuote takes the open and range from the same bars the chart uses', () => {
  // Yahoo's day high/low cover one Sunday tick while the bars are Friday's session: the open falls outside.
  const intraday = quote({ price: 92.96, dayHigh: 92.98, dayLow: 92.96, open: 92.87,
    bars: [bar(1, 92.87, 93.06, 92.80, 92.90), bar(2, 92.90, 92.95, 92.75, 92.94)] });
  const s = sessionQuote(intraday);
  assert.deepEqual([s.open, s.dayLow, s.dayHigh], [92.87, 92.75, 93.06]);
  assert.equal('bars' in s, false, 'bars are not passed on to the file');
});

test('sessionQuote keeps Yahoo\'s official day high and low when they cover every bar', () => {
  const nifty = quote({ price: 25698.9, dayHigh: 25802.65, dayLow: 25457.15,
    bars: [bar(1, 25677.65, 25802.35, 25457.15, 25700), bar(2, 25700, 25710, 25690, 25698.9)] });
  const s = sessionQuote(nifty);
  assert.deepEqual([s.open, s.dayLow, s.dayHigh], [25677.65, 25457.15, 25802.65]);
});

test('sessionQuote widens the range to include the latest price', () => {
  const s = sessionQuote(quote({ price: 101, dayHigh: null, dayLow: null, bars: [bar(1, 99, 100, 98, 99.5)] }));
  assert.deepEqual([s.dayLow, s.dayHigh], [98, 101]);
});

test('sessionQuote falls back to the last daily bar when the intraday window has no bars yet', () => {
  // Gold on a Sunday: range=1d points at the session that has not opened, so the previous close equals the price.
  const friday = Date.UTC(2026, 10, 20, 22);
  const empty = quote({ price: 3783.3, prevClose: 3783.3, change: 0, changePct: 0, open: null, dayHigh: 3821.8, dayLow: 3653.6, bars: [], points: [], asOf: friday, exchangeTz: 'America/New_York' });
  const daily = { ok: true, bars: [bar(Date.UTC(2026, 10, 19, 5), 3687.1, 3803.6, 3662.9, 3770.9), bar(Date.UTC(2026, 10, 20, 5), 3759.1, 3821.8, 3653.6, 3783.3)] };
  const s = sessionQuote(empty, daily);
  assert.equal(s.prevClose, 3770.9);
  assert.ok(Math.abs(s.change - 12.4) < 1e-9);
  assert.ok(Math.abs(s.changePct - (12.4 / 3770.9) * 100) < 1e-9);
  assert.deepEqual([s.open, s.dayLow, s.dayHigh], [3759.1, 3653.6, 3821.8]);
});

test('sessionQuote shows no change rather than a fake 0% when neither window has a session', () => {
  const empty = quote({ price: 5.66, prevClose: 5.66, change: 0, changePct: 0, bars: [] });
  const s = sessionQuote(empty, { ok: false });
  assert.deepEqual([s.change, s.changePct, s.open, s.dayLow, s.dayHigh], [null, null, null, null, null]);
});

test('formatHomeItem marks a zero move as flat, with no sign', () => {
  const flat = formatHomeItem({ symbol: 'GOLD', style: 'usd' }, quote({ price: 100, change: 0.0001, changePct: 0.0001 }), NOW);
  assert.deepEqual([flat.change, flat.direction, flat.isPositive], ['0.00%', 'flat', true]);
  const bp = formatHomeItem({ symbol: 'US10Y', style: 'yield' }, quote({ price: 4.4, change: 0.002 }), NOW);
  assert.deepEqual([bp.change, bp.direction], ['0 bp', 'flat']);
  assert.equal(formatHomeItem({ symbol: 'X', style: 'num' }, quote(), NOW).direction, 'down');
  assert.equal(formatHomeItem({ symbol: 'X', style: 'num' }, quote({ change: 5, changePct: 0.2 }), NOW).direction, 'up');
  assert.equal(formatHomeItem({ symbol: 'X', style: 'num' }, quote({ change: null, changePct: null }), NOW).direction, 'flat');
});

test('publishHomeMarkets asks for daily bars only for an empty intraday window or a change measured from them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-markets-'));
  const out = path.join(dir, 'markets.json');
  const t = Math.floor(NOW / 1000);
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const gold = url.includes(encodeURIComponent('GC=F'));
    const daily = url.includes('interval=1d&range=5d');
    const result = !gold
      ? { meta: { regularMarketPrice: 100, chartPreviousClose: 99, regularMarketTime: t }, timestamp: [t], indicators: { quote: [{ open: [99.5], high: [100], low: [99], close: [100] }] } }
      : daily
        ? { meta: { regularMarketPrice: 3783.3, chartPreviousClose: 3627.7, regularMarketTime: t }, timestamp: [t - 86400, t], indicators: { quote: [{ open: [3687.1, 3759.1], high: [3803.6, 3821.8], low: [3662.9, 3653.6], close: [3770.9, 3783.3] }] } }
        : { meta: { regularMarketPrice: 3783.3, chartPreviousClose: 3783.3, regularMarketTime: t }, indicators: { quote: [{}] } };
    return { ok: true, json: async () => ({ chart: { result: [result] } }) };
  };
  await publishHomeMarkets({ out, fetchImpl, now: NOW });
  const dailyUrls = urls.filter((u) => u.includes('interval=1d&range=5d'));
  const asked = dailyUrls.map((u) => decodeURIComponent(u.match(/chart\/([^?]+)/)[1]));
  assert.deepEqual(asked.sort(), [...HOME_INSTRUMENTS.filter((i) => i.changeFromBars).map((i) => i.yahoo), 'GC=F'].sort());
  const gold = JSON.parse(fs.readFileSync(out, 'utf8')).items.find((i) => i.symbol === 'GOLD');
  assert.deepEqual([gold.change, gold.direction, gold.open, gold.range], ['+0.33%', 'up', '$3,759.10', '$3,653.60 – $3,821.80']);
  fs.rmSync(dir, { recursive: true, force: true });
});

/** NSE after the close on 30 Dec 2026: Yahoo's previous close is 28 Dec's, the daily bars hold 29 Dec's. */
function staleCloseFetch({ dailyFails = false } = {}) {
  const day = (n) => Date.UTC(2026, 11, n, 3, 45) / 1000;
  const close = Date.UTC(2026, 11, 30, 10, 0) / 1000;
  const meta = { regularMarketPrice: 25078.65, chartPreviousClose: 25390.65, regularMarketTime: close, exchangeTimezoneName: 'Asia/Kolkata' };
  const answer = (timestamp, values) => ({ ok: true, json: async () => ({ chart: { result: [{ meta, timestamp, indicators: { quote: [{ open: values, high: values, low: values, close: values }] } }] } }) });
  return async (url) => {
    if (!url.includes('interval=1d')) return answer([close - 300, close], [25090, 25078.65]);
    return dailyFails ? { ok: false, status: 503 } : answer([day(28), day(29), day(30)], [25390.65, 25274.85, 25078.65]);
  };
}

test('an index whose previous close Yahoo gives a session late takes its move from the daily bars', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-markets-'));
  const out = path.join(dir, 'markets.json');
  const now = Date.UTC(2026, 11, 30, 16, 30);
  const row = (symbol) => JSON.parse(fs.readFileSync(out, 'utf8')).items.find((i) => i.symbol === symbol);
  await publishHomeMarkets({ out, fetchImpl: staleCloseFetch(), now });
  assert.deepEqual([row('NSE:NIFTY').change, row('NSE:NIFTY').prevClose, row('NSE:NIFTY').points.length], ['-0.78%', 25274.85, 2]);
  assert.equal(row('USDINR').change, '-1.23%', 'a currency keeps Yahoo\'s own figure: its daily closes are wrong');

  const before = row('NSE:NIFTY');
  await publishHomeMarkets({ out, fetchImpl: staleCloseFetch({ dailyFails: true }), now: now + 300_000 });
  assert.equal(row('NSE:NIFTY').change, before.change, 'without daily bars the last good row stays');
  fs.rmSync(out);
  await publishHomeMarkets({ out, fetchImpl: staleCloseFetch({ dailyFails: true }), now });
  assert.equal(row('NSE:NIFTY'), undefined, 'and with no earlier row, no wrong move is published');
  fs.rmSync(dir, { recursive: true, force: true });
});
