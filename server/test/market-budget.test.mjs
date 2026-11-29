import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBudget } from '../src/market/budget.js';

function harness() {
  const clock = { time: 1_000_000 };
  const budget = createBudget({ now: () => clock.time });
  /** Takes `count` calls, 250 per minute so only the 30-minute limit can bite. */
  const spend = (count, priority) => {
    let granted = 0;
    for (let i = 0; i < count; i += 1) {
      if (i && i % 250 === 0) clock.time += 60_000;
      clock.time += 40; // 25 a second, so the per-second limit cannot bite
      if (budget.take(priority)) granted += 1;
    }
    return granted;
  };
  return { budget, clock, spend };
}

test('at most 300 calls in any minute', () => {
  const { budget, clock } = harness();
  const start = clock.time;
  for (let i = 0; i < 300; i += 1) {
    assert.equal(budget.take(true), true);
    clock.time += 40;
  }
  assert.equal(budget.take(true), false);
  clock.time = start + 59_999;
  assert.equal(budget.take(true), false);
  clock.time = start + 60_000;
  assert.equal(budget.take(true), true);
});

test('at most 25 calls in any second, half of what Upstox allows', () => {
  const { budget, clock } = harness();
  for (let i = 0; i < 25; i += 1) assert.equal(budget.take(false), true);
  assert.equal(budget.take(true), false);
  clock.time += 999;
  assert.equal(budget.take(false), false);
  clock.time += 1;
  assert.equal(budget.take(false), true);
});

test('300 of the 30-minute allowance stay for priority symbols', () => {
  const { budget, clock, spend } = harness();
  assert.equal(spend(1200, false), 1200);
  assert.equal(budget.take(false), false);
  clock.time += 60_000;
  assert.equal(spend(300, true), 300);
  clock.time += 60_000;
  assert.equal(budget.take(true), false);
});

test('priority calls do not shrink the share open to other symbols', () => {
  const { budget, clock, spend } = harness();
  assert.equal(spend(300, true), 300);
  clock.time += 60_000;
  assert.equal(spend(1200, false), 1200);
  assert.equal(budget.take(false), false);
});

test('calls older than 30 minutes free their allowance', () => {
  const { budget, clock, spend } = harness();
  spend(1200, false);
  clock.time += 1_800_000;
  assert.equal(budget.take(false), true);
});

test('pause refuses everything until it elapses', () => {
  const { budget, clock } = harness();
  budget.pause(60_000);
  assert.equal(budget.take(true), false);
  assert.equal(budget.take(false), false);
  clock.time += 60_000;
  assert.equal(budget.take(false), true);
});
