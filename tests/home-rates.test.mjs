/**
 * Country 10-year yields on the homepage Markets table: the file the hourly job writes (home-rates.js), how the
 * browser reads it (month, year and period fields), and where the rows sit in the table.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRatesFile, formatBp } from '../scripts/lib/market-edition/home-rates.js';
import { publishHomeRates } from '../scripts/publish-home-rates.js';
import { CORE_DISPLAY, EXTENDED_INSTRUMENTS, RATES_DISPLAY, REGIONS } from '../scripts/lib/market-edition/home-universe.js';
import { parseMarkets, applyMarkets } from '../frontend/src/lib/markets.js';
import { EXTENDED_URLS } from '../frontend/src/lib/marketsExtended.js';
import { buildMarketGroups } from '../frontend/src/lib/marketRows.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18, 3, 0);
const series = (values) => values.map((close, i) => ({ t: NOW - (values.length - i) * DAY, close }));
const flat = (level, days = 400) => series(Array.from({ length: days }, () => level));
const itemOf = (file, symbol) => file.items.find((i) => i.symbol === symbol);
const SOURCES = {
  histories: [{ symbol: 'GOV:DE', points: series([...Array.from({ length: 398 }, () => 3), 3.1, 3.14]) }],
  monthly: [{ id: 'fr', name: 'France', month: '2026-11', level: 4.8177, monthChange: -8, yearChange: 138 }],
  aggregator: [{ id: 'in', name: 'India', date: '2026-12-17', level: 7.236, monthChange: -5, yearChange: 64 }],
};

test('basis points: sign chosen after rounding, so a tiny move reads as zero, never "-0 bp"', () => {
  assert.equal(formatBp(12.4), '+12 bp');
  assert.equal(formatBp(-12.5), '-13 bp');
  assert.equal(formatBp(0.3), '0 bp');
  assert.equal(formatBp(-0.3), '0 bp');
  assert.equal(formatBp(null), '—');
  assert.equal(formatBp(undefined), '—');
});

test('a daily series gives level, day, month and year; its period is the last close', () => {
  const de = itemOf(buildRatesFile(SOURCES, { now: NOW }), 'DE10Y');
  assert.equal(de.price, '3.14%');
  assert.equal(de.change, '+4 bp');
  assert.equal(de.direction, 'up');
  assert.equal(de.year, '+14 bp');
  assert.equal(de.period, '17 Dec');
  assert.equal(de.asOf, null, 'not a trade time');
  assert.equal(de.live, false);
});

test('monthly and aggregator rows have no day change and say which month or date they are for', () => {
  const file = buildRatesFile(SOURCES, { now: NOW });
  const fr = itemOf(file, 'FR10Y');
  assert.deepEqual([fr.price, fr.change, fr.direction, fr.month, fr.year, fr.period], ['4.82%', '—', 'flat', '-8 bp', '+138 bp', 'Nov 2026']);
  const india = itemOf(file, 'IN10Y');
  assert.deepEqual([india.price, india.month, india.year, india.period], ['7.24%', '-5 bp', '+64 bp', '17 Dec']);
  assert.equal(file.fresh, 3);
});

test('a country whose source failed keeps its previous row; with no previous row it is left out', () => {
  const first = buildRatesFile(SOURCES, { now: NOW });
  const second = buildRatesFile({ histories: [], monthly: [], aggregator: [] }, { previous: first, now: NOW + DAY });
  assert.equal(second.fresh, 0);
  assert.deepEqual(second.items.map((i) => i.symbol).sort(), first.items.map((i) => i.symbol).sort());
  assert.equal(buildRatesFile({}, { now: NOW }).items.length, 0);
});

test('a one-point or empty series is not a yield row', () => {
  const file = buildRatesFile({ histories: [{ symbol: 'GOV:DE', points: series([3]) }] }, { now: NOW });
  assert.equal(file.items.length, 0);
});

test('the browser accepts every row this builder writes, with month, year and period', () => {
  const file = buildRatesFile({ ...SOURCES, histories: RATES_DISPLAY.filter((r) => r.source === 'daily').map((r) => ({ symbol: r.key, points: flat(2.5) })) }, { now: NOW });
  const parsed = parseMarkets(file);
  assert.equal(parsed.items.size, file.items.length, 'no row rejected by the validator');
  assert.equal(parsed.items.get('FR10Y').period, 'Nov 2026');
  assert.equal(parsed.items.get('JP10Y').year, '0 bp');
});

test('the table shows a yield\'s month, year and its own period instead of a trade time', () => {
  const cell = () => ({ textContent: 'old', classList: { toggle() {} } });
  const cells = { price: cell(), change: cell(), range: cell(), open: cell(), asof: cell(), month: cell(), year: cell() };
  const row = { dataset: { marketSymbol: 'FR10Y' }, title: '', querySelector: (sel) => cells[sel.match(/data-field="(\w+)"/)[1]] };
  const root = { querySelectorAll: (sel) => (sel === '[data-market-symbol]' ? [row] : []) };
  applyMarkets(root, parseMarkets(buildRatesFile(SOURCES, { now: NOW })), NOW);
  assert.deepEqual([cells.price.textContent, cells.month.textContent, cells.year.textContent, cells.asof.textContent], ['4.82%', '-8 bp', '+138 bp', 'Nov 2026']);
  assert.match(row.title, /not a live quote/);
});

test('the rates file is one of the files the table loads, and its rows are unique symbols the browser accepts', () => {
  assert.ok(EXTENDED_URLS.includes('/data/markets/rates.json'));
  const all = [...CORE_DISPLAY, ...EXTENDED_INSTRUMENTS, ...RATES_DISPLAY].map((i) => i.symbol);
  assert.equal(new Set(all).size, all.length);
  for (const r of RATES_DISPLAY) {
    assert.match(r.symbol, /^[A-Z0-9:]{2,16}$/, r.symbol);
    assert.ok(REGIONS[r.region], `${r.symbol} has a region name`);
  }
});

test('the Rates tab lists every country once, India first, the US 10-year among them', () => {
  const groups = buildMarketGroups({ core: CORE_DISPLAY, extended: [...EXTENDED_INSTRUMENTS, ...RATES_DISPLAY], snapshot: [], regions: REGIONS });
  const rates = groups.find((g) => g.id === 'bonds').rows;
  assert.equal(rates.length, RATES_DISPLAY.length + 1);
  assert.deepEqual(rates.slice(0, 3).map((r) => r.symbol), ['IN10Y', 'US10Y', 'CN10Y']);
  assert.equal(rates.find((r) => r.symbol === 'TR10Y').regionName, 'Turkey');
});

test('the publisher writes nothing when every source failed, and a file when one answered', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rates-'));
  const out = path.join(dir, 'rates.json');
  const refuse = async () => ({ ok: false, status: 503 });
  const noPages = async () => '<html></html>';
  const none = await publishHomeRates({ out, fetchImpl: refuse, render: noPages, now: NOW });
  assert.equal(none.written, false);
  assert.equal(fs.existsSync(out), false);
  const csv = 'DATE,IRLTLT01FRM156N\n2025-10-01,3.4\n2025-11-01,3.5\n2026-10-01,4.9\n2026-11-01,4.8\n';
  const fred = async (url) => (url.includes('IRLTLT01FRM156N') ? { ok: true, text: async () => csv } : { ok: false, status: 503 });
  const some = await publishHomeRates({ out, fetchImpl: fred, render: noPages, now: NOW });
  assert.equal(some.written, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).items.map((i) => i.symbol), ['FR10Y']);
});
