/**
 * Tests for FPI flows from NSDL's "Latest" FPI monitor page: the cash-market investment table (equity, debt,
 * hybrid; exchange and primary routes) and the FPI derivative-trades table, the MARKET DATA text the writer
 * sees, and the rows the page shows. The fixture is the real page of 8 Dec 2026 with scripts removed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { parseNsdlLatest, fetchFpiFlows, flowsToText, flowsRows, NSDL_LATEST } from '../scripts/lib/market-edition/fpi-flows.js';

const page = fs.readFileSync(new URL('./fixtures/fpi/nsdl-latest.html', import.meta.url), 'utf8');

test('the investment table: equity by route, debt across its limits, hybrid and the total', () => {
  const fpi = parseNsdlLatest(page);
  assert.equal(fpi.reportingDate, '2026-12-08');
  assert.equal(fpi.usdInr, 92.6882);
  assert.deepEqual(fpi.equity, { exchange: 697.62, primary: 2444, net: 3141.62, netUsd: 338.95 });
  assert.deepEqual(fpi.debt, { net: -272.53, netUsd: -29.41 }, 'general limit + VRR + FAR sub-totals, brackets read as negative');
  assert.deepEqual(fpi.hybrid, { net: 10.79, netUsd: 1.16 });
  assert.deepEqual(fpi.total, { net: 2879.11, netUsd: 310.62 });
});

test('the derivative-trades table: value bought and sold, and open interest, per product', () => {
  const { derivatives, derivativesDate } = parseNsdlLatest(page);
  assert.equal(derivativesDate, '2026-12-08');
  assert.deepEqual(derivatives.indexFutures, { buyContracts: 8239, buyCr: 1430.5, sellContracts: 7822, sellCr: 1392.79, oiContracts: 172140, oiCr: 30123.96 });
  assert.equal(derivatives.stockFutures.oiCr, 414358.84);
  assert.equal(derivatives.indexOptions.buyCr, 1943528.34);
  assert.equal(derivatives.stockOptions.sellContracts, 263524);
});

test('a page that is not the NSDL monitor (or a redesigned one) gives null', () => {
  assert.equal(parseNsdlLatest('<html><body>Service unavailable</body></html>'), null);
  assert.equal(parseNsdlLatest(page.replace(/Daily Trends in FPI Investments on/g, 'Something else on')), null);
});

test('the writer sees each table under its own date, with signed crore figures', () => {
  const text = flowsToText(parseNsdlLatest(page));
  assert.match(text, /^FPI investment \(NSDL, reported Tue 8 Dec 2026; custodian-confirmed trades up to the previous session\):/);
  assert.match(text, /- Equity: net \+₹3,141\.62 crore \(US\$338\.95 million\); via stock exchanges \+₹697\.62 crore, primary market and others \+₹2,444\.00 crore/);
  assert.match(text, /- Debt: net −₹272\.53 crore/);
  assert.match(text, /- All FPI investment: net \+₹2,879\.11 crore \(US\$310\.62 million\) at ₹92\.69 per US\$/);
  assert.match(text, /FPI derivative trades \(NSDL, Tue 8 Dec 2026\):/);
  assert.match(text, /- Index futures: bought ₹1,430\.50 crore, sold ₹1,392\.79 crore \(net \+₹37\.71 crore\); open interest ₹30,123\.96 crore \(1,72,140 contracts\)/);
  assert.equal(flowsToText(null), '');
});

test('page rows: short labels with signed values', () => {
  const rows = Object.fromEntries(flowsRows(parseNsdlLatest(page)));
  assert.equal(rows['FPI equity, net'], '+₹3,141.62 cr (exchanges +₹697.62 cr)');
  assert.equal(rows['FPI debt, net'], '−₹272.53 cr');
  assert.equal(rows['FPI index futures, net bought'], '+₹37.71 cr (OI ₹30,123.96 cr)');
  assert.equal(rows['FPI stock futures, net bought'], '+₹2,228.61 cr (OI ₹4,14,358.84 cr)');
  assert.deepEqual(flowsRows(null), []);
});

test('fetch: one request to NSDL; any failure is null, never an error', async () => {
  const asked = [];
  const ok = await fetchFpiFlows({ fetchImpl: async (url) => { asked.push(url); return new Response(page, { status: 200 }); } });
  assert.equal(ok.reportingDate, '2026-12-08');
  assert.deepEqual(asked, [NSDL_LATEST]);
  assert.equal(await fetchFpiFlows({ fetchImpl: async () => new Response('busy', { status: 503 }) }), null);
  assert.equal(await fetchFpiFlows({ fetchImpl: async () => { throw new Error('ECONNRESET'); } }), null);
});
