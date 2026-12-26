/** What a figure check cannot see: the wrong direction for a move. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factProblem } from '../scripts/lib/market-edition/preopen-facts.js';

const DATA = [
  '- Nifty 50: 25562.55 points (-0.65% vs previous close; not open yet today, last session Mon 21 Dec)',
  '- Nifty IT: 32741.80 points (+0.15% vs previous close; not open yet today)',
  '- Metal: 11450.30 points (-1.61% vs previous close; not open yet today)',
  '- Financials: 30212.45 points (change n/a; not open yet today)',
  '- USD/INR: 92.36 INR per USD (0.00% vs previous close; closed)',
  '- Brent crude: 88.73 USD per barrel (+0.16% vs previous close; live)',
  '- Gold: 3632.30 USD per troy ounce (-0.10% vs previous close; live)',
  '- US 10Y: 5.01% (+3.1 bp vs previous close; closed for the day)',
].join('\n');

const wrong = [
  'The Financials index stood at 30,212.45 points with no change.',
  'The Metal index was flat.',
  'European markets opened modestly higher.',
  'Oil and gold prices stayed modestly higher.',
  'Gold rose to $3,632.30 an ounce.',
  'The Nifty 50 closed at 25,562.55, up 0.65% on Monday.',
  'Brent crude rose while the Metal index gained.',
  'The rupee was weaker as USD/INR climbed to 92.36.',
  'The US 10‑year yield fell to 5.01%.',
];
const right = [
  'Brent\'s slight uptick and gold\'s modest dip keep cost pressure mixed.',
  'Brent\'s marginal rise and gold\'s slight decline matter for the import bill.',
  'USD/INR was unchanged at 92.36.',
  'The London Stock Exchange opens at 13:30 IST.',
  'Brent crude rose 0.16% and gold fell 0.10%.',
  'The Nifty 50 closed at 25,562.55, down 0.65%, while the Nifty IT edged up 0.15%.',
  'A higher oil price raises input costs.',
  'If gold rises further, the import bill would grow.',
  'The US 10‑year yield rose to 5.01%.',
  'Financials were little changed with no move in the data.',
];

for (const sentence of wrong) test(`rejected: ${sentence}`, () => assert.ok(factProblem(sentence, DATA)));
for (const sentence of right) test(`accepted: ${sentence}`, () => assert.equal(factProblem(sentence, DATA), null));
