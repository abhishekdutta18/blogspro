/**
 * Which extended instruments are worth a Yahoo request right now: markets that trade, plus a catch-up for
 * any instrument that has no row yet or whose last fetch is over 20 hours old.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isOpen, selectDue, CATCH_UP_MS } from '../scripts/lib/market-edition/home-markets-schedule.js';

const at = (iso) => Date.parse(`${iso}Z`);
const TUE_NOON = at('2026-12-15T12:00:00'); // only Europe, FX, futures and crypto are open
const TUE_US = at('2026-12-15T16:40:00');
const SAT = at('2026-12-19T12:00:00');

test('regional equity markets are open only inside their weekday window (UTC)', () => {
  assert.deepEqual(['US', 'EU', 'IN', 'JP', 'CN', 'BR'].map((m) => isOpen(m, TUE_NOON)), [false, true, false, false, false, false]);
  assert.deepEqual(['US', 'EU', 'IN', 'JP', 'CN', 'BR'].map((m) => isOpen(m, TUE_US)), [true, false, false, false, false, true]);
  assert.deepEqual(['US', 'EU', 'IN', 'JP', 'CN', 'BR'].map((m) => isOpen(m, SAT)), [false, false, false, false, false, false]);
});

test('FX and futures run from Sunday 22:00 UTC to Friday 22:00 UTC', () => {
  assert.equal(isOpen('WEEK', at('2026-12-18T21:59:00')), true, 'Friday before the close');
  assert.equal(isOpen('WEEK', at('2026-12-18T22:30:00')), false, 'Friday after the close');
  assert.equal(isOpen('WEEK', SAT), false);
  assert.equal(isOpen('WEEK', at('2026-12-20T21:00:00')), false, 'Sunday before the open');
  assert.equal(isOpen('WEEK', at('2026-12-20T22:30:00')), true, 'Sunday after the open');
  assert.equal(isOpen('WEEK', TUE_NOON), true);
});

test('crypto is always open', () => {
  assert.equal(isOpen('ALWAYS', SAT), true);
  assert.equal(isOpen('ALWAYS', TUE_NOON), true);
});

test('an unknown market is treated as open rather than silently never refreshed', () => {
  assert.equal(isOpen('MOON', TUE_NOON), true);
});

const inst = (symbol, hours) => ({ symbol, yahoo: symbol, hours });

test('selectDue picks open markets, rows with no history, and rows not fetched for 20 hours', () => {
  const instruments = [inst('DAX', 'EU'), inst('SSEC', 'CN'), inst('TSX', 'US'), inst('NEW', 'CN'), inst('OLD', 'CN')];
  const previous = {
    items: [
      { symbol: 'DAX', fetchedAt: TUE_NOON - 900_000 },
      { symbol: 'SSEC', fetchedAt: TUE_NOON - 3600_000 },
      { symbol: 'TSX', fetchedAt: TUE_NOON - 3600_000 },
      { symbol: 'OLD', fetchedAt: TUE_NOON - CATCH_UP_MS - 1 },
    ],
  };
  assert.deepEqual(selectDue(instruments, previous, TUE_NOON).map((i) => i.symbol), ['DAX', 'NEW', 'OLD']);
});

test('a row written before fetchedAt existed counts as needing a catch-up', () => {
  assert.deepEqual(selectDue([inst('SSEC', 'CN')], { items: [{ symbol: 'SSEC' }] }, TUE_NOON).map((i) => i.symbol), ['SSEC']);
});

test('with no previous file everything is due', () => {
  assert.equal(selectDue([inst('A', 'CN'), inst('B', 'US')], null, SAT).length, 2);
});
