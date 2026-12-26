/**
 * Around an exchange's pre-open Yahoo reports the last close as its own previous close, so the move reads as
 * exactly zero (^HSI, 22 Dec 2026). A zero is published only when the daily bars agree.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchQuotes } from '../scripts/lib/market-edition/market-data.js';

const at = (iso) => Date.parse(`${iso}Z`) / 1000;
const HSI = { symbol: '^HSI', name: 'Hang Seng', exchange: 'HKEX' };
const FX = { symbol: 'INR=X', name: 'USD/INR' };
const chart = ({ price, previous, bars = [] }) => ({
  chart: { result: [{
    meta: { regularMarketPrice: price, chartPreviousClose: previous, regularMarketTime: at('2026-12-21T08:08:00'), exchangeTimezoneName: 'Asia/Hong_Kong' },
    timestamp: bars.map(([day]) => at(`${day}T01:30:00`)),
    indicators: { quote: [{ close: bars.map(([, close]) => close), open: bars.map(([, close]) => close) }] },
  }] },
});
/** Answers the one-day quote and the daily-bars request separately, and counts the requests. */
const feed = (quote, daily) => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const body = url.includes('range=1d') ? quote : daily;
    return { ok: body !== null, status: body === null ? 500 : 200, json: async () => body };
  };
  return { urls, fetchImpl };
};
const flat = chart({ price: 22214.8, previous: 22214.8 });
const quoteFor = async (instrument, quote, daily) => {
  const { urls, fetchImpl } = feed(quote, daily);
  const [result] = await fetchQuotes([instrument], { fetchImpl });
  return { result, urls };
};

test('a zero move the daily bars disprove is replaced by the move from the bars', async () => {
  const daily = chart({ price: 22214.8, previous: 0, bars: [['2026-12-18', 22006.64], ['2026-12-21', null]] });
  const { result } = await quoteFor(HSI, flat, daily);
  assert.equal(result.prevClose, 22006.64);
  assert.ok(Math.abs(result.changePct - 0.9459) < 0.001);
});

test('a session that really was unchanged stays unchanged', async () => {
  const daily = chart({ price: 22214.8, previous: 0, bars: [['2026-12-18', 22214.8], ['2026-12-21', 22214.8]] });
  assert.equal((await quoteFor(HSI, flat, daily)).result.changePct, 0);
});

test('without an earlier close the move is unknown, not zero', async () => {
  for (const daily of [chart({ price: 22214.8, previous: 0, bars: [['2026-12-21', null]] }), null]) {
    const { result } = await quoteFor(HSI, flat, daily);
    assert.equal(result.ok, true);
    assert.equal(result.changePct, null);
    assert.equal(result.change, null);
  }
});

test('a zero on a market without an exchange calendar is unknown: its daily bars cannot settle it', async () => {
  const { result, urls } = await quoteFor(FX, chart({ price: 92.36, previous: 92.36 }), null);
  assert.equal(result.changePct, null);
  assert.equal(urls.length, 1);
});

test('a move that is not zero costs no extra request', async () => {
  const { result, urls } = await quoteFor(HSI, chart({ price: 22310.85, previous: 22214.8 }), null);
  assert.ok(result.changePct > 0);
  assert.equal(urls.length, 1);
});
