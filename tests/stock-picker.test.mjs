/**
 * Tests for the stock explorer's searchable picker (frontend/src/lib/stockPicker.js): which stocks a typed
 * query lists, in what order, and how the arrow keys move through them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterStocks, moveActive } from '../frontend/src/lib/stockPicker.js';

const s = (symbol, name) => ({ symbol, name });
// Largest first, as stocks.json lists them.
const STOCKS = [
  s('RELIANCE', 'Reliance Industries Limited'),
  s('HDFCBANK', 'HDFC Bank Limited'),
  s('TCS', 'Tata Consultancy Services'),
  s('BHARTIARTL', 'Bharti Airtel Limited'),
  s('TATAMOTORS', 'Tata Motors Limited'),
  s('INFY', 'Infosys Limited'),
  s('ITC', 'ITC Limited'),
];
const symbols = (list) => list.map((x) => x.symbol);

test('an empty query lists the largest stocks up to the limit', () => {
  assert.deepEqual(symbols(filterStocks(STOCKS, '', 3)), ['RELIANCE', 'HDFCBANK', 'TCS']);
  assert.deepEqual(symbols(filterStocks(STOCKS, '   ', 3)), ['RELIANCE', 'HDFCBANK', 'TCS']);
});

test('an exact symbol comes first, then symbol prefixes, then name words, then anything containing the query', () => {
  assert.deepEqual(symbols(filterStocks(STOCKS, 'itc')), ['ITC']);
  assert.deepEqual(symbols(filterStocks(STOCKS, 'ta')), ['TATAMOTORS', 'TCS'], 'symbol prefix before a name word');
  assert.deepEqual(symbols(filterStocks(STOCKS, 'airtel')), ['BHARTIARTL']);
  assert.deepEqual(symbols(filterStocks(STOCKS, 'artl')), ['BHARTIARTL'], 'inside the symbol');
  assert.deepEqual(symbols(filterStocks(STOCKS, 'bank')), ['HDFCBANK']);
  assert.deepEqual(symbols(filterStocks(STOCKS, 'limited')), ['RELIANCE', 'HDFCBANK', 'BHARTIARTL', 'TATAMOTORS', 'INFY', 'ITC']);
});

test('matching ignores case and keeps the largest first within a rank', () => {
  assert.deepEqual(symbols(filterStocks(STOCKS, 'TATA')), ['TATAMOTORS', 'TCS']);
  assert.deepEqual(symbols(filterStocks(STOCKS, 'zzz')), []);
});

test('the limit caps the list', () => {
  assert.equal(filterStocks(STOCKS, 'i', 2).length, 2);
});

test('moveActive wraps around the list and starts from the ends', () => {
  assert.equal(moveActive(-1, 1, 5), 0, 'down with nothing active picks the first');
  assert.equal(moveActive(-1, -1, 5), 4, 'up with nothing active picks the last');
  assert.equal(moveActive(4, 1, 5), 0);
  assert.equal(moveActive(0, -1, 5), 4);
  assert.equal(moveActive(2, 1, 0), -1, 'an empty list has nothing to pick');
});
