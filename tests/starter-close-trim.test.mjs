/** A session still in progress when the page is built must not pass as a close. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trimToCommonClose } from '../scripts/lib/market-edition/starter-page.js';

const at = (day, hour = 12) => Date.UTC(2026, 11, day, hour);
const series = (symbol, ...days) => ({ symbol, points: days.map((d, i) => ({ t: at(d), close: 100 + i })) });

test('drops a point dated after the day most markets last closed (Sydney mid-session on Monday)', () => {
  const histories = [series('^GSPC', 17, 18), series('^FTSE', 17, 18), series('^N225', 17, 18), series('^AXJO', 17, 18, 20)];
  const trimmed = trimToCommonClose(histories);
  assert.deepEqual(trimmed.find((h) => h.symbol === '^AXJO').points.map((p) => p.t), [at(17), at(18)]);
});

test('leaves every series alone when they already end on the same day', () => {
  const histories = [series('^GSPC', 17, 18), series('^AXJO', 17, 18)];
  assert.deepEqual(trimToCommonClose(histories), histories);
});

test('does not mutate its input', () => {
  const histories = [series('^GSPC', 18), series('^FTSE', 18), series('^AXJO', 18, 20)];
  trimToCommonClose(histories);
  assert.equal(histories[2].points.length, 2);
});
