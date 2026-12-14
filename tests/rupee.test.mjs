import test from 'node:test';
import assert from 'node:assert/strict';

import { withRupeeSign } from '../scripts/lib/market-edition/rupee.js';
import { cleanText } from '../scripts/lib/market-edition/json-reply.js';

test('Rs and INR before an amount become the rupee sign', () => {
  assert.equal(withRupeeSign('Ashv Holdings, a Rs 300-crore fund'), 'Ashv Holdings, a ₹300-crore fund');
  assert.equal(withRupeeSign('inflows of +Rs 3141.62 crore'), 'inflows of +₹3,141.62 crore');
  assert.equal(withRupeeSign('a Rs. 1,500 crore issue'), 'a ₹1,500 crore issue');
  assert.equal(withRupeeSign('INR 500 crore of bonds'), '₹500 crore of bonds');
});

test('a currency word after the amount moves in front as the rupee sign', () => {
  assert.equal(withRupeeSign('net inflow of 3141.62 crore INR, equivalent'), 'net inflow of ₹3,141.62 crore, equivalent');
  assert.equal(withRupeeSign('at 130192.00 INR per 10 grams'), 'at ₹1,30,192.00 per 10 grams');
  assert.equal(withRupeeSign('USD/INR stood at 92.53 INR per USD'), 'USD/INR stood at ₹92.53 per USD');
  assert.equal(withRupeeSign('a 2.5 lakh crore rupees outlay'), 'a ₹2.5 lakh crore outlay');
  assert.equal(withRupeeSign('worth 500 rupees each'), 'worth ₹500 each');
});

test('existing rupee amounts get Indian digit grouping and lose stray spaces', () => {
  assert.equal(withRupeeSign('OI ₹ 414358.84 cr'), 'OI ₹4,14,358.84 cr');
  assert.equal(withRupeeSign('₹3,141.62 crore stays'), '₹3,141.62 crore stays');
  assert.equal(withRupeeSign('₹999 and ₹1000'), '₹999 and ₹1,000');
});

test('text with no rupee amount is unchanged', () => {
  const untouched = [
    'USD/INR fell 0.20%, so the rupee strengthened.',
    'USD/INR 92.53, down 0.20%',
    'quoted at 92.53 INR/USD',
    'The Nifty 50 closed at 25,819.25 points.',
    'INR-denominated debt and the Rs-to-dollar debate',
    'FPIs bought 1430.50 crore in index futures',
    '2 crore shares changed hands',
    'Brs 300 is not a rupee amount, nor is ARS 300',
  ];
  for (const text of untouched) assert.equal(withRupeeSign(text), text);
});

test('cleanText applies the rupee sign to model prose', () => {
  assert.equal(cleanText('Debt saw a net outflow of 272.53 crore INR.'), 'Debt saw a net outflow of ₹272.53 crore.');
});
