/**
 * The merged homepage Markets table (frontend/src/lib/marketRows.js): core and wider instruments in one list,
 * grouped by asset class, every instrument exactly once, indices ordered by economy with India first.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketGroups, ECONOMY_ORDER } from '../frontend/src/lib/marketRows.js';
import { CORE_DISPLAY, EXTENDED_INSTRUMENTS, REGIONS } from '../scripts/lib/market-edition/home-universe.js';

const SNAPSHOT = CORE_DISPLAY.map((i) => ({ symbol: i.symbol, price: '1', change: '+0.10%', isPositive: true, low: '0.9', high: '1.1', open: '1' }));
const groups = buildMarketGroups({ core: CORE_DISPLAY, extended: EXTENDED_INSTRUMENTS, snapshot: SNAPSHOT, regions: REGIONS });
const rows = groups.flatMap((g) => g.rows);

test('every core and wider instrument appears once, in one table', () => {
  const symbols = rows.map((r) => r.symbol);
  assert.equal(new Set(symbols).size, symbols.length, 'no duplicates');
  assert.deepEqual(new Set(symbols), new Set([...CORE_DISPLAY, ...EXTENDED_INSTRUMENTS].map((i) => i.symbol)));
});

test('groups follow the table tabs and map the universe groups to the filter ids', () => {
  assert.deepEqual(groups.map((g) => g.id), ['indices', 'forex', 'bonds', 'commodities', 'crypto']);
  assert.deepEqual(groups.find((g) => g.id === 'bonds').rows.map((r) => r.symbol), ['US10Y']);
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
