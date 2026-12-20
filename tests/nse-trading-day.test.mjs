/**
 * Tests for the NSE trading-day check that keeps the daily strategy report from running on exchange holidays
 * (systemd ExecCondition on blogspro-pulse@daily.service runs scripts/nse-trading-day.mjs before each run).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { NSE_HOLIDAYS, istDate, tradingDay } from '../scripts/lib/market-edition/market-holidays.js';

// IST is UTC+05:30.
const ist = (y, mo, d, h = 8, m = 30) => new Date(Date.UTC(y, mo - 1, d, h, m) - 330 * 60_000);

test('the 2026 list is the 15 weekday equity holidays from NSE/FAOP/71777', () => {
  const days = NSE_HOLIDAYS[2026].map((h) => h.date);
  assert.equal(days.length, 15);
  assert.deepEqual([days[0], days.at(-1)], ['2026-01-26', '2026-12-25']);
  assert.ok(days.every((d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())), 'weekday holidays only');
  // Currency-segment-only closures (NSE/CD/71962) are not equity holidays.
  for (const currencyOnly of ['2026-02-19', '2026-03-19', '2026-04-01', '2026-08-26']) assert.ok(!days.includes(currencyOnly), currencyOnly);
});

test('istDate uses the Indian calendar day, not UTC', () => {
  assert.equal(istDate(new Date('2026-12-24T19:00:00Z')), '2026-12-25'); // 00:30 IST on Christmas
});

test('tradingDay: holidays and weekends are off, ordinary weekdays are on', () => {
  assert.deepEqual(tradingDay(ist(2026, 12, 25)), { trading: false, date: '2026-12-25', reason: 'NSE holiday: Christmas' });
  assert.deepEqual(tradingDay(ist(2026, 12, 25, 12, 0)), { trading: false, date: '2026-12-25', reason: 'NSE holiday: Christmas' });
  assert.equal(tradingDay(ist(2026, 12, 5)).reason, 'weekend');
  assert.deepEqual(tradingDay(ist(2026, 12, 2)), { trading: true, date: '2026-12-02', reason: 'trading day' });
});

test('tradingDay fails open for a year whose NSE list is not in the code yet', () => {
  const day = tradingDay(ist(2027, 1, 26));
  assert.equal(day.trading, true);
  assert.match(day.reason, /no NSE holiday list for 2027/);
});

test('the CLI exits 1 (systemd skips the run) only on a non-trading day', () => {
  const run = (iso) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, ['scripts/nse-trading-day.mjs'], { env: { ...process.env, NSE_TRADING_DAY_NOW: iso }, encoding: 'utf8' }) };
    } catch (error) {
      return { code: error.status, out: String(error.stdout) };
    }
  };
  const christmas = run('2026-12-25T03:00:00Z');
  assert.equal(christmas.code, 1);
  assert.match(christmas.out, /Skipping: 2026-12-25 is an NSE holiday: Christmas/);
  assert.equal(run('2026-12-02T03:00:00Z').code, 0);
  assert.equal(run('2027-01-26T03:00:00Z').code, 0, 'unknown year runs');
  assert.equal(run('not a date').code, 0, 'a bad override never blocks a run');
});
