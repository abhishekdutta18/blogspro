/** A quote's day move as text: basis points for a yield, a signed percent for everything else. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveText, isYieldQuote } from '../scripts/lib/market-edition/market-data.js';
import { cleanText } from '../scripts/lib/market-edition/json-reply.js';

test('a yield move reads in basis points, not as a percent change of the yield', () => {
  const tnx = { symbol: '^TNX', price: 4.9, change: 0.08, changePct: 1.66 };
  assert.equal(isYieldQuote(tnx), true);
  assert.equal(moveText(tnx), '+8 bp');
  assert.equal(moveText({ ...tnx, change: -0.125, changePct: -2.5 }), '-13 bp');
});

test('other quotes read as a signed percent, and an unknown change is null', () => {
  assert.equal(moveText({ symbol: '^GSPC', price: 7000, change: 70, changePct: 1 }), '+1.00%');
  assert.equal(moveText({ symbol: 'GC=F', price: 3700, change: -37, changePct: -0.999 }), '-1.00%');
  assert.equal(moveText({ symbol: '^GSPC', price: 7000, change: null, changePct: null }), null);
});

test('model text is repaired on the way in: hype verbs, em dashes and AI vocabulary go, figures stay', () => {
  assert.equal(cleanText('Nvidia surged 8.5% — the data underscores the rally.'), 'Nvidia rose 8.5%, the data shows the rally.');
});
