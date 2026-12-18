/**
 * Emerging-market 10-year yields read from worldgovernmentbonds.com's rendered country pages: the 10-year row gives
 * the level and the 1-month and 12-month changes in basis points; a page that fails leaves only that country out.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseTenYear, rowDate, fetchAggregatorYields, AGGREGATOR_YIELDS } from '../scripts/lib/market-edition/aggregator-yields.js';

const NOW = new Date('2026-12-18T02:30:00Z');
const INDIA = fs.readFileSync(new URL('./fixtures/worldgovbonds-india-rendered.html', import.meta.url), 'utf8');

test('the 10-year row of a rendered page gives level, date and basis-point changes', () => {
  assert.deepEqual(parseTenYear(INDIA, NOW), { date: '2026-12-15', level: 7.192, monthChange: 30, yearChange: 82 });
});

test('a page without the table, or without a 10-year row, is null', () => {
  assert.equal(parseTenYear('<html></html>', NOW), null);
  assert.equal(parseTenYear(INDIA.replace(/10 years/g, '9 years'), NOW), null);
});

test('a row date such as "30 Dec" read in early January belongs to the previous year', () => {
  assert.equal(rowDate('17 Dec', NOW), '2026-12-17');
  assert.equal(rowDate('30 Dec', new Date('2027-01-02T00:00:00Z')), '2026-12-30');
  assert.equal(rowDate('soon', NOW), null);
});

test('one country failing leaves the others, and the failure is reported', async () => {
  const errors = [];
  const render = async (url) => {
    if (url.includes('/brazil/')) throw new Error('timeout');
    return INDIA;
  };
  const rows = await fetchAggregatorYields({ render, now: NOW, onError: (e) => errors.push(e.message) });
  assert.deepEqual(rows.map((r) => r.id), AGGREGATOR_YIELDS.map((c) => c.id).filter((id) => id !== 'br'));
  assert.deepEqual(errors, ['timeout']);
});
