/**
 * Everything else in the RBI homepage "Current Rates" box beyond the policy rates: the fixed reverse repo rate,
 * FBIL reference exchange rates, lending and deposit rate ranges, and the call money range. The fixture is the
 * box's text as it read on 7 Dec 2026.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRbiRates, parseRbiReference } from '../scripts/lib/home-policy/rbi.js';

const CURRENT_RATES = `<div class="current-rates"><h3>Policy Rates</h3>
  <p>Policy Repo Rate : 6.00%</p><p>Standing Deposit Facility Rate : 5.75%</p><p>Marginal Standing Facility Rate : 6.25%</p>
  <p>Bank Rate : 6.25%</p><p>Fixed Reverse Repo Rate : 3.35%</p>
  <h3>Reserve Ratios</h3><p>CRR : 3.00%</p><p>SLR : 18.00%</p>
  <h3>Exchange Rates</h3><p>INR / 1 USD : 93.0431</p><p>INR / 1 GBP : 120.4666</p><p>INR / 1 EUR : 100.5678</p>
  <p>INR / 100 JPY : 57.8600</p><p>INR / 1 AED : 25.3327</p><p>INR / 10000 IDR : 50.4999</p><p>INR / 1 RUB* : 1.1198</p>
  <p>(As at 1.00pm of December 04, 2026) *(As at 3.00pm of December 04, 2026) (Source : FBIL)</p>
  <h3>Lending / Deposit Rates</h3><p>Base Rate : 8.40% - 10.00%</p><p>MCLR (Overnight) : 7.85% - 8.10%</p>
  <p>Savings Deposit Rate : 2.50%</p><p>Term Deposit Rate &gt; 1 Year : 6.00% - 6.80%</p>
  <h3>Market Trends</h3><p>Money Market Call Rates : 4.30% - 5.70% *</p><p>* as on December 03, 2026</p>
  <h3>Government Securities Market</h3><p>6.20% GS 2029 : 6.9706% #</p><p># as on December 03, 2026</p></div>`;

test('parseRbiRates also reads the fixed reverse repo rate, after the bank rate', () => {
  const { rates } = parseRbiRates(CURRENT_RATES);
  assert.deepEqual(rates.map((r) => [r.key, r.value]),
    [['repo', 6], ['sdf', 5.75], ['msf', 6.25], ['bank', 6.25], ['reverseRepo', 3.35], ['crr', 3], ['slr', 18]]);
  assert.equal(rates.find((r) => r.key === 'reverseRepo').label, 'Fixed reverse repo rate');
});

test('parseRbiReference reads every FBIL reference rate with its unit and date', () => {
  const { fx } = parseRbiReference(CURRENT_RATES);
  assert.deepEqual(fx.rates, [
    { currency: 'USD', label: 'US dollar', per: 1, value: 93.0431 },
    { currency: 'GBP', label: 'Pound sterling', per: 1, value: 120.4666 },
    { currency: 'EUR', label: 'Euro', per: 1, value: 100.5678 },
    { currency: 'JPY', label: 'Japanese yen', per: 100, value: 57.86 },
    { currency: 'AED', label: 'UAE dirham', per: 1, value: 25.3327 },
    { currency: 'IDR', label: 'Indonesian rupiah', per: 10000, value: 50.4999 },
    { currency: 'RUB', label: 'Russian rouble', per: 1, value: 1.1198 },
  ]);
  assert.equal(fx.asOn, Date.UTC(2026, 11, 4));
});

test('parseRbiReference reads lending and deposit ranges and the call money range', () => {
  const { lending, callMoney } = parseRbiReference(CURRENT_RATES);
  assert.deepEqual(lending, [
    { key: 'baseRate', label: 'Base rate', low: 8.4, high: 10 },
    { key: 'mclr', label: 'MCLR (overnight)', low: 7.85, high: 8.1 },
    { key: 'savings', label: 'Savings deposit rate', low: 2.5, high: 2.5 },
    { key: 'termDeposit', label: 'Term deposit rate, over 1 year', low: 6, high: 6.8 },
  ]);
  assert.deepEqual(callMoney, { low: 4.3, high: 5.7, asOn: Date.UTC(2026, 11, 3) });
});

test('parseRbiReference drops implausible or inverted values and returns null with nothing usable', () => {
  const broken = CURRENT_RATES
    .replace('INR / 1 GBP : 120.4666', 'INR / 1 GBP : 99999.1')
    .replace('Base Rate : 8.40% - 10.00%', 'Base Rate : 10.00% - 8.40%')
    .replace('Money Market Call Rates : 4.30% - 5.70%', 'Money Market Call Rates : 43.0% - 57.0%');
  const reference = parseRbiReference(broken);
  assert.ok(!reference.fx.rates.some((r) => r.currency === 'GBP'));
  assert.ok(!reference.lending.some((l) => l.key === 'baseRate'));
  assert.equal(reference.callMoney, null);
  assert.equal(parseRbiReference('<html>maintenance</html>'), null);
});
