import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSentence } from '../scripts/lib/market-edition/preopen-checks.js';

const DATA = '- USD/INR: 92.36 (change n/a)\n- US 10-year yield: 5.01% (bp +3.1)\n- India 10-year yield: 7.23% (bp +1.2)';
const problem = (line) => checkSentence(line, DATA).problem;

test('a spread may not be called widening or narrowing, however many words come between', () => {
  assert.ok(problem('A widening India\u2011US yield spread could keep inflows cautious.'));
  assert.ok(problem('The narrowing gap between the two yields matters for flows.'));
  assert.ok(problem('The yield differential has been widening for Indian borrowers.'));
});

test('the rupee may not be described as firmer or weaker as though it had moved', () => {
  assert.ok(problem('A firmer rupee could keep foreign inflows cautious.'));
  assert.ok(problem('The weaker rupee adds to import costs.'));
});

test('a condition about the rupee or the spread is still allowed', () => {
  assert.equal(problem('If the rupee turns weaker, import costs would rise.'), undefined);
  assert.equal(problem('The yield spread matters for the cost of capital.'), undefined);
});

test('the model may not place an event in a week or month: the facts carry the dates', () => {
  assert.ok(problem('The monthly expiry later in the week may influence positioning.'));
  assert.ok(problem('Flows next week depend on the dollar.'));
});

test('stock phrases that fit any day are rejected', () => {
  assert.ok(problem('US indices provide a mixed backdrop for Indian equities.'));
  assert.ok(problem('Market participants will watch the spread for clues.'));
  assert.equal(problem('Airlines and paint makers gain from cheaper crude before the index does.'), undefined);
});
