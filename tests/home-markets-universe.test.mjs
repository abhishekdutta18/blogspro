/**
 * The homepage's market universe: the 17 core instruments (5-minute timer, data/markets.json) plus the
 * extended set (15-minute timer, data/markets/<group>.json) that widens it to the ten largest economies.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { HOME_INSTRUMENTS } from '../scripts/lib/market-edition/home-markets.js';
import { EXTENDED_INSTRUMENTS as FORECAST_SET, GROUPS, REGIONS, WIDER_INSTRUMENTS as EXTENDED_INSTRUMENTS } from '../scripts/lib/market-edition/home-universe.js';
import { MORNING_GROUPS } from '../scripts/lib/market-edition/morning-markets.js';
import { measuresFromBars } from '../scripts/lib/market-edition/market-data.js';
import { MARKET_HOURS } from '../scripts/lib/market-edition/home-markets-schedule.js';

const STYLES = new Set(['inr', 'num', 'fx2', 'fx4', 'usd', 'usd0', 'usd4', 'yield']);
const SYMBOL_PATTERN = /^[A-Z0-9:]{2,16}$/; // what frontend/src/lib/markets.js accepts
const all = [...HOME_INSTRUMENTS, ...EXTENDED_INSTRUMENTS];

test('the universe is about 150 instruments with unique symbols the browser will accept', () => {
  assert.ok(all.length >= 135 && all.length <= 160, `got ${all.length}`);
  assert.equal(new Set(all.map((i) => i.symbol)).size, all.length, 'symbols are unique');
  assert.equal(new Set(all.map((i) => i.yahoo)).size, all.length, 'Yahoo symbols are unique');
  for (const i of all) assert.match(i.symbol, SYMBOL_PATTERN, i.symbol);
});

test('the core set is exactly the seventeen instruments the homepage already shows', () => {
  assert.deepEqual(HOME_INSTRUMENTS.map((i) => i.symbol), [
    'NSE:NIFTY', 'BSE:SENSEX', 'NSE:BANKNIFTY', 'SPX', 'IXIC', 'NI225', 'USDINR', 'EURINR', 'GBPINR', 'EURUSD',
    'DXY', 'GOLD', 'USOIL', 'COPPER', 'US10Y', 'BTCUSDT', 'ETHUSDT',
  ]);
});

test('every extended instrument has a name, a known group, region, trading hours and display style', () => {
  const groups = new Set(GROUPS.map((g) => g.id));
  for (const i of EXTENDED_INSTRUMENTS) {
    assert.ok(i.name && i.yahoo, i.symbol);
    assert.ok(groups.has(i.group), `${i.symbol} group ${i.group}`);
    assert.ok(REGIONS[i.region], `${i.symbol} region ${i.region}`);
    assert.ok(MARKET_HOURS[i.hours], `${i.symbol} hours ${i.hours}`);
    assert.ok(STYLES.has(i.style), `${i.symbol} style ${i.style}`);
  }
});

test('each group publishes to its own small file under data/markets/', () => {
  assert.deepEqual(GROUPS.map((g) => g.file), ['indices.json', 'sectors.json', 'stocks.json', 'fx.json', 'rates.json', 'commodities.json', 'crypto.json']);
  for (const g of GROUPS) assert.ok(EXTENDED_INSTRUMENTS.some((i) => i.group === g.id), `${g.id} is not empty`);
  assert.ok(Math.max(...GROUPS.map((g) => EXTENDED_INSTRUMENTS.filter((i) => i.group === g.id).length)) <= 40, 'no file grows large');
});

test('every one of the ten largest economies has a main equity index', () => {
  const indexRegions = new Set(EXTENDED_INSTRUMENTS.filter((i) => i.group === 'indices').map((i) => i.region));
  // US, India and Japan are covered by the core set (SPX, NIFTY, NI225).
  for (const region of ['CN', 'DE', 'UK', 'FR', 'IT', 'CA', 'BR']) assert.ok(indexRegions.has(region), region);
  assert.ok(['SPX', 'NSE:NIFTY', 'NI225'].every((s) => HOME_INSTRUMENTS.some((i) => i.symbol === s)));
});

test('each economy\'s currency is quoted against the dollar', () => {
  const yahoo = new Set(all.map((i) => i.yahoo));
  for (const pair of ['EURUSD=X', 'GBPUSD=X', 'USDJPY=X', 'USDCNY=X', 'USDCAD=X', 'USDBRL=X', 'USDINR=X']) assert.ok(yahoo.has(pair), pair);
});

test('the top ten crypto assets are covered, without stablecoins', () => {
  const crypto = all.filter((i) => i.yahoo.endsWith('-USD'));
  assert.equal(crypto.length, 10);
  assert.ok(!crypto.some((i) => /^(USDT|USDC|DAI)-/.test(i.yahoo)));
});

test('crypto trades always and FX and futures keep the five-day week', () => {
  for (const i of EXTENDED_INSTRUMENTS.filter((x) => x.group === 'crypto')) assert.equal(i.hours, 'ALWAYS', i.symbol);
  for (const i of EXTENDED_INSTRUMENTS.filter((x) => x.group === 'fx' || x.group === 'commodities')) assert.equal(i.hours, 'WEEK', i.symbol);
});

test('CORE_DISPLAY names every core instrument once, in the same order, for the homepage layout', async () => {
  const { CORE_DISPLAY } = await import('../scripts/lib/market-edition/home-universe.js');
  assert.deepEqual(CORE_DISPLAY.map((i) => i.symbol), HOME_INSTRUMENTS.map((i) => i.symbol));
  const groups = new Set([...GROUPS.map((g) => g.id), 'rates']);
  for (const i of CORE_DISPLAY) {
    assert.ok(i.name && groups.has(i.group) && REGIONS[i.region], i.symbol);
  }
  const byGroup = (g) => CORE_DISPLAY.filter((i) => i.group === g).map((i) => i.symbol);
  assert.deepEqual(byGroup('indices'), ['NSE:NIFTY', 'BSE:SENSEX', 'NSE:BANKNIFTY', 'SPX', 'IXIC', 'NI225']);
  assert.deepEqual(byGroup('rates'), ['US10Y']);
});

test('the homepage carries every instrument the morning brief quotes, apart from US index futures and the Nifty heavyweights', () => {
  const shown = new Set(all.map((i) => i.yahoo));
  const missing = MORNING_GROUPS.filter((g) => g.id !== 'india-stocks').flatMap((g) => g.instruments).map((i) => i.symbol).filter((s) => !shown.has(s));
  assert.deepEqual(missing, ['ES=F', 'NQ=F']);
});

test('the homepage measures a day\'s move from daily bars wherever the morning brief does, so the two never disagree', () => {
  const inBrief = MORNING_GROUPS.flatMap((g) => g.instruments.filter((i) => measuresFromBars(g, i)).map((i) => i.symbol));
  const rows = all.filter((i) => inBrief.includes(i.yahoo));
  assert.deepEqual(rows.filter((i) => !i.changeFromBars).map((i) => i.symbol), []);
  for (const symbol of ['NSE:NIFTY', 'BSE:SENSEX', 'NSE:BANKNIFTY', 'SSEC', 'SZCOMP', 'HSI']) {
    assert.equal(all.find((i) => i.symbol === symbol).changeFromBars, true, symbol);
  }
  assert.deepEqual(all.filter((i) => i.changeFromBars && i.yahoo.endsWith('=X')), [], 'daily closes of currencies are wrong');
});

test('sectors and companies cover India and the US, and foreign share prices name their currency', () => {
  const rows = EXTENDED_INSTRUMENTS.filter((i) => !FORECAST_SET.includes(i));
  const count = (group, region) => rows.filter((i) => i.group === group && i.region === region).length;
  assert.equal(count('sectors', 'US'), 11);
  assert.equal(count('sectors', 'IN'), 9);
  for (const region of ['JP', 'KR', 'HK', 'EU']) assert.ok(count('sectors', region) >= 3, region);
  for (const region of ['US', 'IN', 'JP', 'KR', 'TW', 'HK', 'CN', 'AU', 'UK', 'DE', 'FR', 'EU']) assert.ok(count('stocks', region) > 0, region);
  for (const i of rows.filter((x) => x.group === 'stocks')) assert.ok(i.style === 'usd' || / \([A-Z]{3}\)$| \(pence\)$/.test(i.name), i.name);
  assert.ok(rows.every((i) => i.forecast === false));
  assert.equal(rows.find((i) => i.symbol === 'INFY').hours, 'US', 'a New York listing trades New York hours');
});
