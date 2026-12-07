import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectInstruments } from '../src/market/select-instruments.js';
import { INSTRUMENTS, DEFAULT_SYMBOLS, MAX_SYMBOLS, resolveSymbols } from '../src/market/instruments.js';

const equity = (symbol, type, key = `NSE_EQ|${symbol}`) => (
  { segment: 'NSE_EQ', instrument_type: type, trading_symbol: symbol, name: `${symbol} LTD`, instrument_key: key });
const index = (key, symbol) => (
  { segment: 'NSE_INDEX', instrument_type: 'INDEX', instrument_key: key, trading_symbol: symbol, name: symbol });
const aliases = { 'NSE_INDEX|Nifty 50': 'NIFTY50' };

test('keeps every share series and index; drops debt and derivatives', () => {
  const master = [
    equity('AAA', 'EQ'), equity('BBB', 'BE'), equity('CCC', 'BZ'), equity('DDD', 'SM'), equity('EEE', 'ST'),
    equity('BOND', 'SG'),
    { segment: 'NSE_FO', instrument_type: 'CE', trading_symbol: 'AAA CE', instrument_key: 'NSE_FO|1' },
    index('NSE_INDEX|Nifty 50', 'NIFTY'), index('NSE_INDEX|Nifty Next 50', 'NIFTY NEXT 50')
  ];
  assert.deepEqual(selectInstruments(master, aliases).map(i => i.symbol),
    ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'NIFTY50', 'NIFTYNEXT50']);
});

test('a duplicate symbol fails loudly', () => {
  assert.throws(() => selectInstruments([equity('AAA', 'EQ'), equity('AAA', 'BE', 'NSE_EQ|2')], {}), /AAA/);
});

test('an aliased index missing from the master fails loudly', () => {
  assert.throws(() => selectInstruments([equity('AAA', 'EQ')], aliases), /Nifty 50/);
});

test('resolveSymbols collapses duplicates, ignores case, rejects unknown', () => {
  assert.equal(resolveSymbols('reliance,RELIANCE').length, 1);
  assert.throws(() => resolveSymbols('RELIANCE,<x>'), { status: 400 });
});

test('no symbols means the default UI set, never the whole market', () => {
  assert.equal(DEFAULT_SYMBOLS.length, 12);
  assert.deepEqual(resolveSymbols(null).map(i => i.symbol), [...DEFAULT_SYMBOLS]);
});

test('one request is capped', () => {
  const tooMany = INSTRUMENTS.slice(0, MAX_SYMBOLS + 1).map(i => i.symbol).join(',');
  assert.throws(() => resolveSymbols(tooMany), { status: 400 });
});

test('the generated allowlist covers the market and stays within the quote budget', () => {
  assert.ok(INSTRUMENTS.length > 3000);
  // 500 keys per call, one refresh per 15 s per chunk, 2000 calls per 30 min.
  assert.ok(Math.ceil(INSTRUMENTS.length / 500) <= 10);
});
