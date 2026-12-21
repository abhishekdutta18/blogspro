/** Starter note plumbing: the table as model input, and the note as HTML with cited sources and escaped text. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundupToText, renderStarterNote } from '../scripts/lib/market-edition/starter-note.js';
import { unsupportedNumbers } from '../scripts/lib/market-edition/starter-writer.js';

const groups = [
  { id: 'equities', title: 'Equities', rows: [{ id: 'sp500', name: 'S&P 500', kind: 'pct', level: 7173.04, day: 2.85, month: -2.28, year: null }] },
  { id: 'yields', title: '10-year yield', rows: [{ id: 'us10y', name: 'US 10-year', kind: 'yield', level: 4.35, day: 8, month: -12.4, year: 30 }] },
];

test('roundupToText prints each row as the table does, with n/a for a missing change', () => {
  const text = roundupToText(groups);
  assert.match(text, /S&P 500: 7,173\.04; 1 day \+2\.85%; 1 month -2\.28%; 1 year n\/a/);
  assert.match(text, /US 10-year: 4\.350; 1 day \+8 bp; 1 month -12 bp; 1 year \+30 bp/);
});

test('every figure the table shows is supported when the text is the writer\'s data', () => {
  assert.deepEqual(unsupportedNumbers('The S&P 500 rose 2.85% to 7,173.04 and the yield rose 8 bp to 4.35.', roundupToText(groups)), []);
});

test('the note renders headings, escaped text and the sources a paragraph cites', () => {
  const note = { sections: [{ heading: 'What moved', paragraphs: [{ text: 'Brent <rose>.', sources: [2, 2, 1] }, { text: 'No source here.', sources: [] }] }] };
  const html = renderStarterNote(note, [{ source: 'Reuters' }, { source: 'Mint' }]);
  assert.match(html, /<h2>What moved<\/h2>/);
  assert.match(html, /Brent &lt;rose&gt;\. <span class="cite">\(Mint, Reuters\)<\/span>/);
  assert.match(html, /<p>No source here\.<\/p>/);
});

test('currency pairs keep four decimals, as the table shows them, and a move that rounds to zero has no sign', () => {
  const fx = [{ id: 'currencies', title: 'Currencies', rows: [
    { id: 'eurusd', name: 'EUR/USD', kind: 'pct', level: 1.0677, day: -0.45, month: 0.2, year: 1.1 },
    { id: 'usdinr', name: 'USD/INR', kind: 'pct', level: 92.295, day: -0.001, month: 0, year: 2 },
  ] }];
  const text = roundupToText(fx);
  assert.match(text, /EUR\/USD: 1\.0677; 1 day -0\.45%/);
  assert.match(text, /USD\/INR: 92\.30; 1 day 0\.00%/);
  assert.doesNotMatch(text, /-0\.00%/);
});
