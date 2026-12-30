/**
 * The merged homepage Markets table (frontend/src/lib/marketRows.js): core and wider instruments in one list,
 * grouped by asset class, every instrument exactly once, indices ordered by economy with India first.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketGroups, ECONOMY_ORDER, KEY_ROWS, MIN_HIDDEN } from '../frontend/src/lib/marketRows.js';
import { applyFilter, countryOptions, matches } from '../frontend/src/lib/marketFilter.js';
import { CORE_DISPLAY, EXTENDED_INSTRUMENTS as FORECAST_SET, REGIONS, WIDER_INSTRUMENTS as EXTENDED_INSTRUMENTS } from '../scripts/lib/market-edition/home-universe.js';

const SNAPSHOT = CORE_DISPLAY.map((i) => ({ symbol: i.symbol, price: '1', change: '+0.10%', isPositive: true, low: '0.9', high: '1.1', open: '1' }));
const groups = buildMarketGroups({ core: CORE_DISPLAY, extended: EXTENDED_INSTRUMENTS, snapshot: SNAPSHOT, regions: REGIONS });
const rows = groups.flatMap((g) => g.rows);

test('every core and wider instrument appears once, in one table', () => {
  const symbols = rows.map((r) => r.symbol);
  assert.equal(new Set(symbols).size, symbols.length, 'no duplicates');
  assert.deepEqual(new Set(symbols), new Set([...CORE_DISPLAY, ...EXTENDED_INSTRUMENTS].map((i) => i.symbol)));
});

test('groups follow the table tabs and map the universe groups to the filter ids', () => {
  assert.deepEqual(groups.map((g) => g.id), ['indices', 'sectors', 'stocks', 'forex', 'bonds', 'commodities', 'crypto']);
  assert.deepEqual(groups.find((g) => g.id === 'bonds').rows.map((r) => r.symbol), ['US10Y', 'HYG', 'LQD', 'US3M', 'US5Y', 'US30Y']);
  for (const g of groups) for (const r of g.rows) assert.equal(r.cls, g.id, r.symbol);
});

test('indices run by economy, India first, with core benchmarks leading their economy', () => {
  const indices = groups.find((g) => g.id === 'indices').rows;
  const ranks = indices.map((r) => ECONOMY_ORDER.indexOf(r.region));
  assert.ok(ranks.every((rank) => rank >= 0), 'every index has a listed economy');
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), 'grouped by economy in order');
  assert.deepEqual(indices.slice(0, 3).map((r) => r.symbol), ['NSE:NIFTY', 'BSE:SENSEX', 'NSE:BANKNIFTY']);
  assert.deepEqual(indices.filter((r) => r.region === 'US').map((r) => r.symbol).slice(0, 2), ['SPX', 'IXIC']);
  assert.equal(indices.find((r) => r.symbol === 'DAX').regionName, 'Germany');
});

test('core rows carry the build snapshot and wider rows start empty', () => {
  const nifty = rows.find((r) => r.symbol === 'NSE:NIFTY');
  assert.deepEqual(nifty.snapshot, { price: '1', change: '+0.10%', isPositive: true, range: '0.9 – 1.1', open: '1' });
  for (const i of EXTENDED_INSTRUMENTS) assert.equal(rows.find((r) => r.symbol === i.symbol).snapshot, null, i.symbol);
});

test('every row not marked otherwise gets a daily forecast, core instruments first', async () => {
  const { FORECAST_INSTRUMENTS } = await import('../scripts/publish-home-forecasts.js');
  const forecastSymbols = FORECAST_INSTRUMENTS.map((i) => i.symbol);
  assert.deepEqual(new Set(forecastSymbols), new Set(rows.filter((r) => r.forecast).map((r) => r.symbol)), 'the rows the table says are forecast');
  assert.deepEqual(forecastSymbols.slice(0, CORE_DISPLAY.length), CORE_DISPLAY.map((i) => i.symbol));
  for (const i of FORECAST_INSTRUMENTS) assert.ok(i.yahoo, `${i.symbol} has a Yahoo symbol to fetch closes`);
});

test('forecast grading treats every crypto row as trading every day', async () => {
  const { isAlwaysOpen } = await import('../scripts/lib/home-forecasts/grade.js');
  for (const r of rows.filter((x) => x.cls === 'crypto')) assert.ok(isAlwaysOpen(r.symbol), r.symbol);
  assert.ok(!isAlwaysOpen('DAX') && !isAlwaysOpen('GBPUSD'));
});

test('only the depth rows are marked as not forecast', () => {
  const forecast = new Set([...CORE_DISPLAY, ...FORECAST_SET].map((i) => i.symbol));
  for (const r of rows) assert.equal(r.forecast, forecast.has(r.symbol), r.symbol);
});

test('the country filter lists each country once, India first and Global last', () => {
  const options = countryOptions(groups);
  assert.deepEqual(options.map((o) => o.id), ['IN', 'US', 'CN', 'JP', 'DE', 'UK', 'FR', 'IT', 'CA', 'BR', 'EU', 'HK', 'TW', 'KR', 'AU', 'SG', 'MY', 'ID', 'GLOBAL']);
  assert.equal(options.find((o) => o.id === 'KR').label, 'South Korea');
});

test('asset class and country combine', () => {
  const pick = (filter) => rows.filter((r) => matches(r, filter)).map((r) => r.symbol);
  assert.equal(pick({}).length, rows.length);
  assert.deepEqual(pick({ cls: 'stocks', region: 'KR' }), ['SAMSUNG', 'SKHYNIX']);
  assert.deepEqual(pick({ region: 'TW' }), ['TAIEX', 'TSMC', 'USDTWD']);
  assert.deepEqual(pick({ cls: 'crypto', region: 'IN' }), []);
});

test('filtering hides emptied groups with their headings and says when nothing is left', () => {
  const none = { hidden: true };
  const page = groups.map((g) => {
    const members = g.rows.map((r) => ({ dataset: { class: r.cls, region: r.region }, hidden: false }));
    return { id: g.id, hidden: false, querySelectorAll: () => members };
  });
  const root = { querySelectorAll: (sel) => (sel === '.market-group' ? page : [none]) };
  assert.equal(applyFilter(root, { region: 'KR' }), 9);
  assert.deepEqual(page.filter((g) => !g.hidden).map((g) => g.id), ['indices', 'sectors', 'stocks', 'forex']);
  assert.equal(none.hidden, true);
  assert.equal(applyFilter(root, { cls: 'crypto', region: 'KR' }), 0);
  assert.equal(none.hidden, false);
  assert.equal(applyFilter(root, {}), rows.length);
});

test('a collapsed group keeps every core benchmark and spreads the rest across countries', () => {
  const core = new Set(CORE_DISPLAY.map((i) => i.symbol));
  for (const g of groups) {
    const key = g.rows.filter((r) => r.key);
    const cores = g.rows.filter((r) => core.has(r.symbol));
    assert.ok(cores.every((r) => r.key), g.id);
    const short = Math.max(cores.length, KEY_ROWS);
    assert.equal(key.length, g.rows.length - short < MIN_HIDDEN ? g.rows.length : short, g.id);
  }
  const companies = groups.find((g) => g.id === 'stocks').rows.filter((r) => r.key);
  assert.equal(new Set(companies.map((r) => r.region)).size, KEY_ROWS, 'five companies, five countries');
});

test('collapsing hides only the rows that are not key ones', () => {
  const members = [{ dataset: { class: 'forex', region: 'IN', key: '' } }, { dataset: { class: 'forex', region: 'US' } }];
  const group = { querySelectorAll: () => members };
  const root = { querySelectorAll: (sel) => (sel === '.market-group' ? [group] : []) };
  assert.equal(applyFilter(root, {}, () => true), 1);
  assert.deepEqual(members.map((m) => m.hidden), [false, true]);
  assert.equal(applyFilter(root, {}), 2);
});
