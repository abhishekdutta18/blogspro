/**
 * The base closes behind the Markets table's 1M and 1Y columns: how the daily job picks them (home-changes.js,
 * publish-home-changes.js) and how the browser turns them into figures (marketChanges.js).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { baseCloses, buildChangesFile } from '../scripts/lib/market-edition/home-changes.js';
import { publishHomeChanges } from '../scripts/publish-home-changes.js';
import { parseChanges, changeText, applyChanges, loadChanges } from '../frontend/src/lib/marketChanges.js';

const DAY = 86_400_000;
const END = Date.UTC(2026, 11, 17);
const NOW = Date.UTC(2026, 11, 18, 3, 0);
/** `days` daily closes ending at END, close(daysAgo) from `fn`. */
const series = (days, fn) => Array.from({ length: days }, (_, i) => ({ t: END - (days - 1 - i) * DAY, close: fn(days - 1 - i) }));

test('base closes are the closes on or before the same date a month and a year earlier', () => {
  const points = series(400, (ago) => (ago === 0 ? 150 : ago <= 40 ? 120 : 100));
  assert.deepEqual(baseCloses(points), { month: 120, year: 100 });
});

test('a history shorter than a year gives a month base and no year base; too short gives nothing', () => {
  assert.deepEqual(baseCloses(series(60, () => 50)), { month: 50, year: null });
  assert.equal(baseCloses(series(1, () => 50)), null);
  assert.equal(baseCloses([]), null);
  assert.equal(baseCloses(undefined), null);
});

test('rows say how to format the move: percent for prices, basis points for a yield', () => {
  const instruments = [{ symbol: 'SPX', style: 'num' }, { symbol: 'US10Y', style: 'yield' }];
  const file = buildChangesFile(instruments, [{ points: series(400, () => 10) }, { points: series(400, () => 4) }], { now: NOW });
  assert.deepEqual(file.items.map((i) => [i.symbol, i.unit, i.month, i.year]), [['SPX', 'pct', 10, 10], ['US10Y', 'bp', 4, 4]]);
  assert.equal(file.fresh, 2);
});

test('an instrument whose history failed keeps its previous row; with none it is left out', () => {
  const instruments = [{ symbol: 'SPX', style: 'num' }, { symbol: 'GOLD', style: 'usd' }];
  const first = buildChangesFile(instruments, [{ points: series(400, () => 10) }, { points: series(400, () => 20) }], { now: NOW });
  const second = buildChangesFile(instruments, [{ points: [] }, { points: series(400, () => 25) }], { previous: first, now: NOW + DAY });
  assert.equal(second.fresh, 1);
  assert.deepEqual(second.items.map((i) => [i.symbol, i.month]), [['SPX', 10], ['GOLD', 25]]);
  assert.equal(buildChangesFile(instruments, [{ points: [] }, { points: [] }], { now: NOW }).items.length, 0);
});

test('the publisher requests two years of daily closes, writes nothing when every request failed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'changes-'));
  const out = path.join(dir, 'changes.json');
  const urls = [];
  const refuse = async (url) => { urls.push(url); return { ok: false, status: 503 }; };
  const none = await publishHomeChanges({ out, fetchImpl: refuse, now: NOW, pauseMs: 0 });
  assert.equal(none.written, false);
  assert.equal(fs.existsSync(out), false);
  assert.ok(urls.length >= 55 && urls.every((u) => /interval=1d&range=2y/.test(u)), `${urls.length} requests`);
  const timestamp = Array.from({ length: 400 }, (_, i) => Math.floor((END - (399 - i) * DAY) / 1000));
  const ok = async () => ({ ok: true, json: async () => ({ chart: { result: [{ meta: {}, timestamp, indicators: { quote: [{ close: timestamp.map(() => 100) }] } }] } }) });
  const some = await publishHomeChanges({ out, fetchImpl: ok, now: NOW, pauseMs: 0 });
  assert.equal(some.written, true);
  assert.ok(JSON.parse(fs.readFileSync(out, 'utf8')).items.some((i) => i.symbol === 'NSE:NIFTY' && i.unit === 'pct'));
});

test('the browser rounds before choosing the sign, so a tiny move is "0.00%" or "0 bp", never "-0.00%"', () => {
  assert.equal(changeText(100, 103.2, 'pct'), '+3.20%');
  assert.equal(changeText(100, 96.55, 'pct'), '-3.45%');
  assert.equal(changeText(100, 100.001, 'pct'), '0.00%');
  assert.equal(changeText(4.1, 4.22, 'bp'), '+12 bp');
  assert.equal(changeText(4.5, 4.498, 'bp'), '0 bp');
  assert.equal(changeText(null, 5, 'pct'), '—');
  assert.equal(changeText(100, undefined, 'pct'), '—');
});

test('the changes file is validated: bad symbols, units and bases are dropped; a stale or empty file is unusable', () => {
  const file = { generatedAt: NOW, items: [
    { symbol: 'SPX', unit: 'pct', month: 100, year: 90 },
    { symbol: 'bad symbol', unit: 'pct', month: 1, year: 1 },
    { symbol: 'GOLD', unit: 'furlongs', month: 1, year: 1 },
    { symbol: 'DXY', unit: 'pct', month: -5, year: 'x' },
  ] };
  assert.deepEqual([...parseChanges(file, NOW)], [['SPX', { unit: 'pct', month: 100, year: 90 }], ['DXY', { unit: 'pct', month: null, year: null }]]);
  assert.equal(parseChanges({ ...file, generatedAt: NOW - 4 * DAY }, NOW), null, 'older than three days');
  assert.equal(parseChanges({ generatedAt: NOW, items: [] }, NOW), null);
  assert.equal(parseChanges(null, NOW), null);
});

function fakeTable(symbols) {
  const rows = symbols.map((symbol) => {
    const cells = { month: { textContent: '—' }, year: { textContent: '—' } };
    return { dataset: { marketSymbol: symbol }, cells, querySelector: (sel) => cells[sel.match(/data-field="(\w+)"/)[1]] };
  });
  return { rows, root: { querySelectorAll: () => rows } };
}

test('rows get a change against their live price; rows without a base or a price keep their dashes', () => {
  const { rows, root } = fakeTable(['SPX', 'GOLD', 'IN10Y', 'US10Y']);
  const changes = parseChanges({ generatedAt: NOW, items: [
    { symbol: 'SPX', unit: 'pct', month: 100, year: 80 }, { symbol: 'GOLD', unit: 'pct', month: 50, year: 50 }, { symbol: 'US10Y', unit: 'bp', month: 4, year: 3 },
  ] }, NOW);
  const last = { SPX: 110, US10Y: 4.5 };
  applyChanges(root, changes, (symbol) => last[symbol] ?? null);
  assert.deepEqual(rows.map((r) => [r.cells.month.textContent, r.cells.year.textContent]), [['+10.00%', '+37.50%'], ['—', '—'], ['—', '—'], ['+50 bp', '+150 bp']]);
});

test('loadChanges returns null for a missing or failing file instead of throwing', async () => {
  assert.equal(await loadChanges(async () => ({ ok: false, status: 404 }), NOW), null);
  assert.equal(await loadChanges(async () => { throw new Error('offline'); }, NOW), null);
  assert.ok(await loadChanges(async () => ({ ok: true, json: async () => ({ generatedAt: NOW, items: [{ symbol: 'SPX', unit: 'pct', month: 1, year: 1 }] }) }), NOW));
});
