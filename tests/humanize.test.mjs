import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findTells, tellDensity, humanize, rewriteInstruction, STYLE_RULES } from '../scripts/lib/market-edition/humanize.js';

const ids = (text) => [...new Set(findTells(text).map((t) => t.id))];

test('findTells flags hype, filler, chatbot leftovers and em dashes', () => {
  assert.deepEqual(ids('Stocks plunged in a wild ride.').sort(), ['hype-verb', 'market-cliche']);
  assert.ok(ids('Great question! In order to see this, note the gap — it widened.').includes('chatbot'));
  assert.ok(ids('a gap — widened').includes('em-dash'));
});

test('findTells leaves plain desk prose alone', () => {
  const text = 'The S&P 500 fell 0.4% to 6,012.3. The dollar index rose 0.2%. Brent held near $73.';
  assert.deepEqual(findTells(text), []);
  assert.equal(tellDensity(text), 0);
});

test('humanize repairs safe tells and never changes a number', () => {
  const input = 'Additionally, the index serves as a gauge — in order to read it, use 6,012.3 “close”.';
  const { text, fixed } = humanize(input);
  assert.equal(text, 'The index is a gauge, to read it, use 6,012.3 "close".');
  assert.ok(text.includes('6,012.3'));
  assert.ok(fixed.includes('em-dash') && fixed.includes('filler') && fixed.includes('opener'));
});

test('humanize reports what it cannot repair', () => {
  const { remaining } = humanize('Shares soared and the future looks bright.');
  assert.deepEqual([...new Set(remaining.map((t) => t.id))].sort(), ['generic-close', 'hype-verb']);
});

test('tellDensity counts per 100 words', () => {
  const text = `${'word '.repeat(98)} soared soared`;
  assert.equal(Math.round(tellDensity(text)), 2);
});

test('rewriteInstruction names the phrases and keeps numbers fixed', () => {
  const line = rewriteInstruction(findTells('Stocks soared.'));
  assert.ok(line.includes('"soared"') && line.includes('Keep every number'));
});

test('the writer rules forbid what the checker flags', () => {
  for (const word of ['surge', 'em dashes', 'advice']) assert.ok(STYLE_RULES.toLowerCase().includes(word.split(' ')[0]));
});
