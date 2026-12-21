/** Monthly OECD 10-year yields from FRED CSV: parsing, basis-point changes against 1 and 12 months back, failures omitted. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFredCsv, monthlyRow, fetchMonthlyYields } from '../scripts/lib/market-edition/monthly-yields.js';

const csv = (rows) => `observation_date,SERIES\n${rows.map(([d, v]) => `${d},${v}`).join('\n')}\n`;
const YEAR = Array.from({ length: 14 }, (_, i) => [`${2025 + Math.floor((9 + i) / 12)}-${String(((9 + i) % 12) + 1).padStart(2, '0')}-01`, (4 + i * 0.1).toFixed(3)]);

test('parseFredCsv reads months and values and drops missing observations', () => {
  assert.deepEqual(parseFredCsv(csv([['2026-10-01', '4.21'], ['2026-11-01', '.'], ['2026-12-01', '3.9']])), [
    { month: '2026-10', value: 4.21 }, { month: '2026-12', value: 3.9 },
  ]);
});

test('monthlyRow gives the latest level and basis-point changes against 1 and 12 months before', () => {
  const row = monthlyRow({ id: 'kr', name: 'South Korea' }, parseFredCsv(csv(YEAR)));
  assert.equal(row.month, '2026-11');
  assert.equal(row.monthChange, 10);
  assert.equal(row.yearChange, 120);
});

test('a change is null when the series does not reach back that far, and a one-row series gives no row', () => {
  const row = monthlyRow({ id: 'kr', name: 'South Korea' }, [{ month: '2026-10', value: 4 }, { month: '2026-11', value: 4.1 }]);
  assert.equal(row.monthChange, 10);
  assert.equal(row.yearChange, null);
  assert.equal(monthlyRow({ id: 'x', name: 'X' }, [{ month: '2026-11', value: 4 }]), null);
});

test('fetchMonthlyYields keeps the countries that answered and reports the rest', async () => {
  const errors = [];
  const fetchImpl = async (url) => (url.includes('IRLTLT01FRM') ? { ok: true, text: async () => csv(YEAR) } : { ok: false, status: 503 });
  const rows = await fetchMonthlyYields({ fetchImpl, sleep: async () => {}, onError: (e) => errors.push(e.message) });
  assert.deepEqual(rows.map((r) => r.id), ['fr']);
  assert.equal(errors.length, 6); // the OECD request, then the five countries FRED did not answer
});
