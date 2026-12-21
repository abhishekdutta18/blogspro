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

// Currency pairs are the exception: their latest quote is the useful number before the Indian open.
import { commonCloseCutoff } from '../scripts/lib/market-edition/starter-page.js';
import { roundupTable } from '../scripts/lib/market-edition/starter-visuals.js';

test('keeps the Sunday quote for currency pairs while trimming equities', () => {
  const histories = [series('^GSPC', 17, 18), series('^FTSE', 17, 18), series('^N225', 17, 18), series('^AXJO', 17, 18, 20), series('USDINR=X', 17, 18, 20)];
  const bySymbol = new Map(trimToCommonClose(histories).map((h) => [h.symbol, h.points.length]));
  assert.equal(bySymbol.get('^AXJO'), 2);
  assert.equal(bySymbol.get('USDINR=X'), 3);
});

test('the cutoff is the end of the common close day', () => {
  const histories = [series('^GSPC', 17, 18), series('^FTSE', 17, 18), series('USDINR=X', 17, 18, 20)];
  assert.equal(commonCloseCutoff(histories), Date.UTC(2026, 11, 19));
});

const fxGroup = (asOf) => [{ id: 'currencies', title: 'Currencies', rows: [{ id: 'usdinr', name: 'USD/INR', kind: 'pct', level: 92.29, day: 0.1, month: 0.2, year: 1.1, asOf }] }];

test('a quote after the cutoff is labelled live with its time; an earlier one is not', () => {
  const closes = new Map([['usdinr', [91, 92]]]);
  const live = roundupTable(fxGroup(Date.UTC(2026, 11, 20, 16, 22)), closes, new Map(), Date.UTC(2026, 11, 19));
  assert.match(live, /USD\/INR[^<]*<span class="live"[^>]*>live Sun 16:22 UTC<\/span>/);
  const settled = roundupTable(fxGroup(Date.UTC(2026, 11, 18, 21)), closes, new Map(), Date.UTC(2026, 11, 19));
  assert.doesNotMatch(settled, /class="live"/);
});
