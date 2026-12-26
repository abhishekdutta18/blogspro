/** Readings: relationships between the figures, computed by code. A reading appears only when its figures support it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readingFor } from '../scripts/lib/market-edition/preopen-readings.js';

const q = (name, changePct, extra = {}) => ({ ok: true, name, price: 100, changePct, ...extra });
const y = (name, changeBp) => ({ ok: true, name, kind: 'yield', price: 5, changeBp });
const data = ({ india = [], sectors = [], other = [], ...rest } = {}) => ({
  markets: [{ id: 'india', quotes: india }, { id: 'sectors', quotes: sectors }, { id: 'other', quotes: other }],
  internals: null, fpi: null, events: [], now: Date.UTC(2026, 11, 23, 2, 30), ...rest,
});

test('volatility is read against the direction of the index', () => {
  assert.match(readingFor('close', data({ india: [q('Nifty 50', -0.6), q('India VIX', -1.8)] })), /did not pay up for protection/);
  assert.match(readingFor('close', data({ india: [q('Nifty 50', -0.6), q('India VIX', 4)] })), /demand for protection grew/);
  assert.equal(readingFor('close', data({ india: [q('Nifty 50', -0.6), q('India VIX', null)] })), '');
});

test('banks are compared with the index only when the gap is real', () => {
  assert.match(readingFor('close', data({ india: [q('Nifty 50', -0.6), q('Nifty Bank', -1.6)] })), /Banks did worse than the index by 1\.00 percentage points/);
  assert.match(readingFor('close', data({ india: [q('Nifty 50', -0.6), q('Nifty Bank', 0.2)] })), /Banks did better than the index by 0\.80/);
  assert.equal(readingFor('close', data({ india: [q('Nifty 50', -0.6), q('Nifty Bank', -0.7)] })), '');
});

test('defensive and cyclical sectors are compared as groups', () => {
  const sectors = [q('Pharma', 0.8), q('FMCG', 0.2), q('Auto', -1), q('Metal', -1.2), q('Realty', -0.8), q('Financials', null)];
  assert.match(readingFor('sectors', data({ sectors })), /Defensives \(Pharma and FMCG\) held up better than cyclicals \(Auto, Metal and Realty\): an average of \+0\.50% against \u22121\.00%/);
});

test('equal group averages are not called market-wide when single sectors differ widely', () => {
  const sectors = [q('Pharma', -0.55), q('FMCG', -2.09), q('Auto', -1.63), q('Metal', -0.2), q('Realty', -1.94)];
  const text = readingFor('sectors', data({ sectors }));
  assert.match(text, /from Metal \(\u22120\.20%\) to FMCG \(\u22122\.09%\)/);
  assert.doesNotMatch(text, /market-wide/);
});

test('a change in the futures position is reported without cash flows too', () => {
  assert.match(readingFor('flows', data({ internals: { futures: { FII: { net: -100, change: -20 } } } })), /Foreign investors added to their net short in index futures by 20 contracts/);
});

test('foreign cash flows are read with their futures position', () => {
  const internals = { futures: { FII: { net: -104670, change: -4581 } } };
  assert.match(readingFor('flows', data({ internals, fpi: { equity: { net: -8096 } } })), /sold shares and are also net short index futures, a short they added to by 4,581 contracts/);
  assert.match(readingFor('flows', data({ internals: { futures: { FII: { net: -100, change: 20 } } }, fpi: { equity: { net: 900 } } })), /bought shares while net short index futures, .*a short they cut by 20 contracts/);
});

test('delivery is read in the direction it went', () => {
  assert.match(readingFor('flows', data({ internals: { delivery: { pct: 39.87, previousPct: 44.54 } } })), /smaller share of trades ended in delivery, so more of the turnover was intraday/);
  assert.match(readingFor('flows', data({ internals: { delivery: { pct: 44.54, previousPct: 39.87 } } })), /larger share of trades ended in delivery/);
});

test('the yield gap is described the right way round', () => {
  assert.match(readingFor('rates', data({ other: [y('US 10Y', 3.1), y('India 10Y', 1.2)] })), /yield gap over the US narrowed by 1\.9 basis points/);
  assert.match(readingFor('rates', data({ other: [y('US 10Y', 0.1), y('India 10Y', 3.4)] })), /yield gap over the US widened by 3\.3 basis points/);
});

test('oil and gold are read as import costs, and a small move is called small', () => {
  assert.match(readingFor('commodities', data({ other: [q('Brent crude', -2.4)] })), /Cheaper crude helps .*refiners.*hurts oil producers/);
  assert.match(readingFor('commodities', data({ other: [q('Brent crude', -0.4), q('Gold', 0.2)] })), /too small to change/);
});

test('a split US session is tied to the Indian sector it reaches', () => {
  assert.match(readingFor('us', data({ other: [q('Nasdaq', -1.08), q('Dow Jones', 0.42)] })), /technology.*Nifty IT/);
});

test('a holiday next to a weekend is counted as days without trading', () => {
  const events = [{ id: 'h', kind: 'holiday', event: 'NSE closed: Christmas', date: '2026-12-25' }, { id: 'e', kind: 'expiry', event: 'Monthly expiry', date: '2026-12-29' }];
  const text = readingFor('due', data({ events }));
  assert.match(text, /three days without trading/);
  assert.match(text, /second session after the break/);
});
