/**
 * RBI Weekly Statistical Supplement extract: the money-stock table (M3, its components and sources) and the
 * foreign-exchange-reserves table. The fixture holds the real tables of the 2 Jan 2026 extract, scripts removed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { parseRbiWss } from '../scripts/lib/home-money/rbi-wss.js';

const page = fs.readFileSync(new URL('./fixtures/rbi-wss-extract.html', import.meta.url), 'utf8');

test('reads the publication date and the date the money-stock figures are as on', () => {
  const wss = parseRbiWss(page);
  assert.equal(wss.publishedOn, '2026-01-02');
  assert.equal(wss.moneyStock.asOn, '2025-12-15', 'the column header says Dec. 15* under the year 2025');
  assert.equal(wss.moneyStock.priorYearEnd, '2025-03-31');
});

test('M3: outstanding now and at the last March, and the year-on-year change in amount and per cent', () => {
  const { m3 } = parseRbiWss(page).moneyStock;
  assert.equal(m3.outstandingCr, 29058340);
  assert.equal(m3.priorYearEndCr, 27286589);
  assert.deepEqual(m3.fortnight, { amountCr: -78373, pct: -0.3 }, 'a minus sign is read as negative');
  assert.deepEqual(m3.yearOnYear, { amountCr: 2468333, pct: 9.3 });
});

test('the components of M3 and the sources of money stock keep their own lines', () => {
  const { components, sources } = parseRbiWss(page).moneyStock;
  assert.equal(components.currencyWithPublic.outstandingCr, 3820476);
  assert.equal(components.timeDeposits.yearOnYear.pct, 8.9);
  assert.equal(components.otherDepositsWithRbi.yearOnYear.pct, 15.5);
  assert.equal(sources.netBankCreditToGovernment.outstandingCr, 8814395);
  assert.equal(sources.bankCreditToCommercialSector.yearOnYear.pct, 11.8);
});

test('a source line the RBI prints without a per cent has a null per cent, not zero', () => {
  const { sources } = parseRbiWss(page).moneyStock;
  assert.deepEqual(sources.netBankCreditToGovernmentRbi.yearOnYear, { amountCr: 373808, pct: null });
});

test('foreign-exchange reserves: total and the gold and currency parts, in rupees and dollars', () => {
  const { reserves } = parseRbiWss(page);
  assert.equal(reserves.asOn, '2025-12-26');
  assert.deepEqual(reserves.total, { cr: 6258848, usdMn: 696610 });
  assert.deepEqual(reserves.gold, { cr: 1018151, usdMn: 113320 });
  assert.deepEqual(reserves.foreignCurrencyAssets, { cr: 5027961, usdMn: 559612 });
});

test('a page with no money-stock table (the WSS index shell) gives null so the caller can try another source', () => {
  assert.equal(parseRbiWss('<html><body><form></form></body></html>'), null);
  assert.equal(parseRbiWss(''), null);
});
