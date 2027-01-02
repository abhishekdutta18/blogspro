/**
 * The 15-minute publisher for the extended markets: one small file per group under data/markets/, requests
 * only for markets that trade, bounded concurrency, and a file that is always re-stamped so a quiet
 * weekend is not mistaken for a dead publisher.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishExtendedMarkets, publishTrends } from '../scripts/publish-home-markets-extended.js';
import { WIDER_INSTRUMENTS as EXTENDED_INSTRUMENTS } from '../scripts/lib/market-edition/home-universe.js';
import { buildExtendedFile } from '../scripts/lib/market-edition/home-markets-extended.js';

const at = (iso) => Date.parse(`${iso}Z`);
const TUE_NOON = at('2026-12-15T12:00:00'); // Europe, FX, futures and crypto trade; Asia and the Americas are shut
const TUE_NEW_YORK = at('2026-12-15T15:00:00'); // every group has a market open, so none is merely re-stamped
const SAT = at('2026-12-19T12:00:00');
const MINUTE = 60_000;

function chartResponse(now, daily = false) {
  const t = Math.floor(now / 1000);
  if (daily) return { chart: { result: [{ meta: { regularMarketPrice: 100, chartPreviousClose: 99, regularMarketTime: t, exchangeTimezoneName: 'UTC' }, timestamp: [t - 86_400, t], indicators: { quote: [{ open: [78, 81], high: [82, 101], low: [77, 80], close: [80, 100] }] } }] } };
  return { chart: { result: [{ meta: { regularMarketPrice: 100, chartPreviousClose: 99, regularMarketTime: t, exchangeTimezoneName: 'UTC' }, timestamp: [t - 300, t], indicators: { quote: [{ open: [99.5, 99.8], high: [100, 100], low: [99, 99.5], close: [99.8, 100] }] } }] } };
}

/** A fetch that answers every chart request, records the URLs and the most requests in flight at once. */
function fakeYahoo(now, { failing = () => false } = {}) {
  const urls = [];
  let inFlight = 0;
  const stats = { maxInFlight: 0 };
  const fetchImpl = async (url) => {
    urls.push(decodeURIComponent(url));
    inFlight += 1;
    stats.maxInFlight = Math.max(stats.maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 1));
    inFlight -= 1;
    return failing(decodeURIComponent(url)) ? { ok: false, status: 503 } : { ok: true, json: async () => chartResponse(now, url.includes('interval=1d')) };
  };
  return { fetchImpl, urls, stats };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'markets-ext-'));
const read = (dir, file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const options = (dir, yahoo, now, extra = {}) => ({ outDir: dir, fetchImpl: yahoo.fetchImpl, now, pauseMs: 0, concurrency: 4, ...extra });

test('the first run fetches everything and writes one file per group with fetchedAt on each row', async () => {
  const dir = tmp();
  const yahoo = fakeYahoo(TUE_NOON);
  const result = await publishExtendedMarkets(options(dir, yahoo, TUE_NOON));
  assert.equal(result.ok, true);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['commodities.json', 'crypto.json', 'fx.json', 'indices.json', 'rates.json', 'sectors.json', 'stocks.json']);
  const indices = read(dir, 'indices.json');
  assert.equal(indices.generatedAt, TUE_NOON);
  assert.equal(indices.items.length, EXTENDED_INSTRUMENTS.filter((i) => i.group === 'indices').length);
  assert.ok(indices.items.every((i) => i.fetchedAt === TUE_NOON && Array.isArray(i.points) && i.fmt));
  assert.equal(yahoo.urls.filter((u) => u.includes('interval=5m&range=1d')).length, EXTENDED_INSTRUMENTS.length, 'one intraday request per instrument');
  const daily = yahoo.urls.filter((u) => u.includes('interval=1d')).map((u) => u.match(/chart\/([^?]+)/)[1]);
  assert.deepEqual(daily.sort(), EXTENDED_INSTRUMENTS.filter((i) => i.changeFromBars).map((i) => i.yahoo).sort(), 'daily bars only where the change needs them');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('later runs request only instruments whose market trades and keep the other rows untouched', async () => {
  const dir = tmp();
  await publishExtendedMarkets(options(dir, fakeYahoo(TUE_NOON), TUE_NOON));
  const before = read(dir, 'indices.json');

  const later = TUE_NOON + 15 * MINUTE;
  const yahoo = fakeYahoo(later);
  await publishExtendedMarkets(options(dir, yahoo, later));
  const requested = yahoo.urls.map((u) => u.match(/chart\/([^?]+)/)[1]);
  assert.ok(requested.includes('^GDAXI'), 'Frankfurt is open');
  assert.ok(!requested.includes('000001.SS') && !requested.includes('^GSPTSE') && !requested.includes('^BVSP'), 'Shanghai, Toronto and São Paulo are shut');
  assert.ok(requested.includes('BTC-USD') === false, 'BTC is core and not in this job');
  assert.ok(requested.includes('SOL-USD'), 'crypto always trades');

  const after = read(dir, 'indices.json');
  assert.equal(after.generatedAt, later);
  const shanghai = (file) => file.items.find((i) => i.symbol === 'SSEC');
  assert.deepEqual(shanghai(after), shanghai(before), 'a closed market keeps its last row exactly');
  assert.equal(after.items.find((i) => i.symbol === 'DAX').fetchedAt, later);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a group with nothing due is still re-stamped, so a quiet weekend does not look like a dead publisher', async () => {
  const dir = tmp();
  await publishExtendedMarkets(options(dir, fakeYahoo(SAT - 15 * MINUTE), SAT - 15 * MINUTE));
  const yahoo = fakeYahoo(SAT);
  const result = await publishExtendedMarkets(options(dir, yahoo, SAT));
  assert.equal(result.ok, true);
  const indices = result.groups.find((g) => g.id === 'indices');
  assert.deepEqual([indices.attempted, indices.fresh, indices.written], [0, 0, true]);
  assert.equal(read(dir, 'indices.json').generatedAt, SAT);
  assert.ok(yahoo.urls.every((u) => /-USD\?/.test(u)), 'only crypto is requested on a Saturday');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('requests go out in small batches, never all at once', async () => {
  const dir = tmp();
  const yahoo = fakeYahoo(TUE_NOON);
  await publishExtendedMarkets(options(dir, yahoo, TUE_NOON, { concurrency: 4 }));
  assert.ok(yahoo.stats.maxInFlight <= 4, `max in flight ${yahoo.stats.maxInFlight}`);
  assert.ok(yahoo.stats.maxInFlight >= 2, 'but they do overlap');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a group whose every quote failed keeps its good file; the other groups are still written', async () => {
  const dir = tmp();
  await publishExtendedMarkets(options(dir, fakeYahoo(TUE_NOON), TUE_NOON));
  const cryptoBefore = read(dir, 'crypto.json');
  const later = TUE_NOON + 15 * MINUTE;
  const yahoo = fakeYahoo(later, { failing: (u) => u.includes('-USD') });
  const result = await publishExtendedMarkets(options(dir, yahoo, later));
  assert.equal(result.ok, true, 'something was published');
  assert.deepEqual(read(dir, 'crypto.json'), cryptoBefore, 'crypto left as it was');
  assert.equal(read(dir, 'fx.json').generatedAt, later);
  assert.equal(result.groups.find((g) => g.id === 'crypto').written, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('when every request fails nothing is written and the run reports failure', async () => {
  const dir = tmp();
  await publishExtendedMarkets(options(dir, fakeYahoo(TUE_NEW_YORK), TUE_NEW_YORK));
  const snapshot = fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);
  const later = TUE_NEW_YORK + 15 * MINUTE;
  const result = await publishExtendedMarkets(options(dir, fakeYahoo(later, { failing: () => true }), later));
  assert.equal(result.ok, false);
  assert.deepEqual(fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]), snapshot);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('buildExtendedFile marks only freshly fetched rows with the new fetchedAt', () => {
  const [a, b] = EXTENDED_INSTRUMENTS.filter((i) => i.group === 'indices');
  const previous = { items: [{ symbol: b.symbol, price: '1', fetchedAt: 5 }] };
  const quotes = [{ ok: true, price: 10, prevClose: 9, change: 1, changePct: 11.1, asOf: 50, points: [] }, { ok: false }];
  const file = buildExtendedFile([a, b], quotes, { previous, now: 100 });
  assert.deepEqual(file.items.map((i) => [i.symbol, i.fetchedAt]), [[a.symbol, 100], [b.symbol, 5]]);
  assert.equal(file.fresh, 1);
});

test('a changeFromBars row takes its move from the daily bars, and keeps its old row when they fail', async () => {
  const dir = tmp();
  await publishExtendedMarkets(options(dir, fakeYahoo(TUE_NOON), TUE_NOON));
  const asx = () => read(dir, 'indices.json').items.find((i) => i.symbol === 'ASX200');
  assert.equal(asx().change, '+25.00%', '100 against the previous daily close of 80, not the reported 99');
  assert.equal(read(dir, 'indices.json').items.find((i) => i.symbol === 'DAX').change, '+1.01%');
  const before = asx();
  const nextDay = TUE_NOON + 21 * 60 * MINUTE; // Wednesday 09:00 UTC: past the catch-up age
  await publishExtendedMarkets(options(dir, fakeYahoo(nextDay, { failing: (u) => u.includes('interval=1d') }), nextDay));
  assert.deepEqual({ ...asx(), live: null }, { ...before, live: null });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a changeFromBars row with no earlier daily bar shows its price and an unknown change', async () => {
  const dir = tmp();
  const { fetchImpl } = fakeYahoo(TUE_NOON);
  const oneBar = async (url) => {
    const res = await fetchImpl(url);
    if (!url.includes('interval=1d')) return res;
    const json = await res.json();
    const [result] = json.chart.result;
    result.timestamp = result.timestamp.slice(-1);
    for (const key of Object.keys(result.indicators.quote[0])) result.indicators.quote[0][key] = result.indicators.quote[0][key].slice(-1);
    return { ok: true, json: async () => json };
  };
  await publishExtendedMarkets({ outDir: dir, fetchImpl: oneBar, now: TUE_NOON, pauseMs: 0 });
  const row = read(dir, 'sectors.json').items.find((i) => i.symbol === 'CNXFIN');
  assert.deepEqual([row.price, row.change, row.direction], ['100.00', '—', 'flat']);
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A year of closes rising from 100 by 0.1 a day, ending at `now`. */
function yearResponse(now) {
  const timestamp = Array.from({ length: 250 }, (_, i) => Math.floor(now / 1000) - (249 - i) * 86_400);
  const close = timestamp.map((_, i) => 100 + i / 10);
  return { chart: { result: [{ meta: {}, timestamp, indicators: { quote: [{ close }] } }] } };
}

test('trends are written every six hours, keep an entry whose refresh failed, and skip currencies and yields', async () => {
  const dir = tmp();
  const urls = [];
  const fetchImpl = (now, failing = () => false) => async (url) => {
    urls.push(decodeURIComponent(url));
    return failing(url) ? { ok: false, status: 503 } : { ok: true, json: async () => yearResponse(now) };
  };
  const count = await publishTrends({ outDir: dir, fetchImpl: fetchImpl(TUE_NOON), now: TUE_NOON });
  const first = read(dir, 'trends.json');
  assert.equal(first.items.length, count);
  assert.deepEqual({ ...first.items.find((i) => i.symbol === 'NSE:NIFTY'), ytd: null }, { week: 0.56, month: 2.46, ytd: null, fromHigh: 0, above50: true, above200: true, asOf: TUE_NOON, symbol: 'NSE:NIFTY' });
  assert.ok(!urls.some((u) => /=X|\^TNX|\^IRX/.test(u)));
  assert.equal(await publishTrends({ outDir: dir, fetchImpl: fetchImpl(TUE_NOON), now: TUE_NOON + 5 * 60 * MINUTE }), null, 'not due yet');
  const later = TUE_NOON + 7 * 60 * MINUTE;
  assert.equal(await publishTrends({ outDir: dir, fetchImpl: fetchImpl(later, () => true), now: later }), 0);
  assert.deepEqual(read(dir, 'trends.json'), first, 'nothing fetched, nothing overwritten');
  await publishTrends({ outDir: dir, fetchImpl: fetchImpl(later, (u) => u.includes('GDAXI')), now: later });
  const second = read(dir, 'trends.json').items;
  assert.equal(second.find((i) => i.symbol === 'DAX').asOf, TUE_NOON);
  assert.equal(second.find((i) => i.symbol === 'SPX').asOf, later);
  fs.rmSync(dir, { recursive: true, force: true });
});
