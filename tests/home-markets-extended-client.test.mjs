/**
 * Browser side of the extended markets (frontend/src/lib/marketsExtended.js): seven small files, each parsed
 * with the same validation as markets.json, applied by data attribute, and a label that never claims more
 * freshness than the newest file has.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXTENDED_URLS, loadExtended, applyExtended, extendedLabel } from '../frontend/src/lib/marketsExtended.js';

const NOW = Date.UTC(2026, 11, 15, 12, 5); // 17:35 IST
const row = (symbol, over = {}) => ({ symbol, price: '24,000.10', change: '+0.40%', direction: 'up', range: null, open: null, asOf: NOW - 60_000, live: true, ...over });
const file = (generatedAt, ...symbols) => ({ generatedAt, items: symbols.map((s) => row(s)) });

test('the seven group files are requested by path', () => {
  assert.deepEqual(EXTENDED_URLS, ['/data/markets/indices.json', '/data/markets/sectors.json', '/data/markets/stocks.json', '/data/markets/fx.json', '/data/markets/rates.json', '/data/markets/commodities.json', '/data/markets/crypto.json']);
});

test('loadExtended keeps the files that parse and drops failed or malformed ones', async () => {
  const bodies = { '/data/markets/indices.json': file(NOW, 'DAX'), '/data/markets/fx.json': { nope: true }, '/data/markets/crypto.json': file(NOW, 'SOLUSDT') };
  const fetchImpl = async (url) => (url in bodies ? { ok: true, json: async () => bodies[url] } : { ok: false, status: 404 });
  const loaded = await loadExtended(fetchImpl);
  assert.deepEqual(loaded.map((d) => [...d.items.keys()]), [['DAX'], ['SOLUSDT']]);
});

test('loadExtended resolves to an empty list when the network is down', async () => {
  assert.deepEqual(await loadExtended(async () => { throw new Error('offline'); }), []);
});

function fakeRoot(symbols) {
  const rows = symbols.map((symbol) => {
    const cells = Object.fromEntries(['price', 'change', 'range', 'open', 'asof'].map((f) => [f, { textContent: '—', classList: { toggle() {} } }]));
    return { dataset: { marketSymbol: symbol }, title: '', querySelector: (sel) => cells[sel.match(/data-field="(\w+)"/)[1]], cells };
  });
  return { rows, root: { querySelectorAll: (sel) => (sel === '[data-market-symbol]' ? rows : []) } };
}

test('applyExtended fills each row from whichever file carries its symbol', async () => {
  const page = fakeRoot(['DAX', 'SOLUSDT', 'GBPUSD']);
  const loaded = [file(NOW, 'DAX'), file(NOW, 'SOLUSDT')].map((f) => ({ updatedAt: f.generatedAt, items: new Map(f.items.map((i) => [i.symbol, { ...i, fmt: null, points: [], last: null, prevClose: null }])) }));
  applyExtended(page.root, loaded, NOW);
  assert.equal(page.rows[0].cells.price.textContent, '24,000.10');
  assert.equal(page.rows[1].cells.change.textContent, '+0.40%');
  assert.equal(page.rows[2].cells.price.textContent, '—', 'a symbol in no file stays a dash');
});

test('extendedLabel shows the newest file time, flags a stalled publisher, and says so when nothing loaded', () => {
  const older = { updatedAt: NOW - 3_600_000 };
  const newer = { updatedAt: NOW - 60_000 };
  assert.equal(extendedLabel([older, newer], NOW), 'Updated 15 Dec, 17:34 IST');
  assert.equal(extendedLabel([{ updatedAt: NOW - 7 * 3_600_000 }], NOW), 'Last updated 15 Dec, 10:35 IST');
  assert.equal(extendedLabel([], NOW), 'Live figures unavailable');
});
