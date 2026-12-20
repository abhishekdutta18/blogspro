/**
 * The Forecast page's instrument picker: the Markets table's groups and rows, each row with the chart
 * format of its display style, so the page needs no live quote feed to format a forecast.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecastPickerGroups } from '../frontend/src/lib/forecastPicker.js';
import { buildMarketGroups } from '../frontend/src/lib/marketRows.js';
import { CORE_DISPLAY, EXTENDED_INSTRUMENTS, REGIONS } from '../scripts/lib/market-edition/home-universe.js';
import { HOME_INSTRUMENTS, CHART_FORMATS } from '../scripts/lib/market-edition/home-markets.js';

const groups = buildMarketGroups({ core: CORE_DISPLAY, extended: EXTENDED_INSTRUMENTS, snapshot: [], regions: REGIONS });
const picker = forecastPickerGroups({ groups, instruments: [...HOME_INSTRUMENTS, ...EXTENDED_INSTRUMENTS], formats: CHART_FORMATS });
const options = picker.flatMap((g) => g.options);

test('every Markets-table row is an option, once, so every forecast can be opened', () => {
  const rows = groups.flatMap((g) => g.rows).map((r) => r.symbol);
  assert.deepEqual(options.map((o) => o.symbol).sort(), [...rows].sort());
  assert.equal(new Set(options.map((o) => o.symbol)).size, options.length);
});

test('Nifty 50 leads, and Dow Jones is there to pick', () => {
  assert.equal(options[0].symbol, 'NSE:NIFTY');
  assert.equal(options.find((o) => o.symbol === 'DJI').name, 'Dow Jones');
});

test('each option carries the chart format of its display style', () => {
  assert.deepEqual(options.find((o) => o.symbol === 'EURUSD').fmt, CHART_FORMATS.fx4);
  assert.deepEqual(options.find((o) => o.symbol === 'NSE:NIFTY').fmt, CHART_FORMATS.inr);
  assert.equal(options.find((o) => o.symbol === 'DJI').fmt.digits, 2);
});

test('a row without a known style still gets the default format, never a missing one', () => {
  const odd = forecastPickerGroups({ groups: [{ id: 'x', title: 'X', rows: [{ symbol: 'ZZ', name: 'Zed' }] }], instruments: [], formats: CHART_FORMATS });
  assert.deepEqual(odd[0].options[0].fmt, CHART_FORMATS.num);
});

test('groups keep the table order and titles', () => {
  assert.deepEqual(picker.map((g) => g.title), groups.map((g) => g.title));
});
