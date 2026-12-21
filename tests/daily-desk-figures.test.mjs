/**
 * Daily brief figure discipline: a trade idea may cite only figures the model was given (including KEY LEVELS),
 * an idea built on an invented level is dropped, and the page shows the Nifty IT tile the brief talks about.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { unsupportedNumbers } from '../scripts/lib/market-edition/figure-check.js';
import { DESK_HISTORY_INSTRUMENTS, deskPrompt, keyLevels, levelsToText, parseDesk } from '../scripts/lib/market-edition/daily-desk.js';
import { renderDeskBody } from '../scripts/lib/market-edition/daily-desk-template.js';
import { getEdition } from '../scripts/lib/market-edition/editions.js';

const DAY = 86_400_000;
const history = { symbol: '^NSEBANK', name: 'Nifty Bank', points: Array.from({ length: 25 }, (_, i) => ({ t: (i + 1) * DAY, close: 63_000 + i * 20 })) };
const DATA = `Nifty Bank: 63,436.30 (+0.29%)\n${levelsToText(keyLevels([history]))}`;

test('figure check: exact figures, roundings, years and small counts pass; new figures are flagged', () => {
  assert.deepEqual(unsupportedNumbers('Up 0.29% to 63,436, over 12 sessions in 2026.', DATA), []);
  assert.deepEqual(unsupportedNumbers('Closes below 63,200 or above 64,000.', DATA), [63200, 64000]);
});

test('levelsToText lists each instrument with its low, average and high so cited levels are real', () => {
  const text = levelsToText(keyLevels([history]));
  assert.match(text, /^KEY LEVELS \(closes\):\n- Nifty Bank: last close 63,480; 1-month low 63,000; 20-session average 63,[0-9,.]+; 1-month high 63,480$/);
  assert.equal(levelsToText([]), '');
});

const reply = (ideas) => JSON.stringify({ title: 'Cautious open', call: 'Stay selective.', recap: ['A.'], sectors: [], ideas, calendar: [], stories: [] });
const idea = (title, invalidation) => ({ title, thesis: 'Banks held up while breadth was weak, which supports the index.', invalidation });

test('an idea citing a level that is not in the data is dropped; one citing a given level stays', () => {
  const parsed = parseDesk(reply([
    idea('Long Nifty Bank', 'closes below 63,200'),
    idea('Hold banks', 'Nifty Bank closes below its 20-session average of 63,240'),
    idea('Stay defensive', 'the index closes above its 1-month high of 63,480'),
  ]), { dataText: DATA });
  assert.deepEqual(parsed.ideas.map((i) => i.title), ['Stay defensive']);
});

test('an idea tied to a named level with no number stays; the round levels the writer invented on 21 Dec are dropped', () => {
  const warn = mock.method(console, 'warn', () => {});
  try {
    const parsed = parseDesk(reply([
      idea('Long Nifty Bank while it holds its 20-session average', 'Nifty Bank closes below its 20-session average'),
      idea('Long Nifty Bank if it holds above 63,900', 'Nifty Bank closes below 63,900'),
      idea('Buy IT sector ETFs on pull-back to 32,600', 'Nifty IT falls below 32,000'),
    ]), { dataText: DATA });
    assert.deepEqual(parsed.ideas.map((i) => i.title), ['Long Nifty Bank while it holds its 20-session average']);
  } finally {
    warn.mock.restore();
  }
});

test('when every idea cites an invented level the log says so, rather than only "not valid JSON"', () => {
  const warn = mock.method(console, 'warn', () => {});
  try {
    assert.equal(parseDesk(reply([idea('Long Nifty Bank above 63,900', 'closes below 63,200')]), { dataText: DATA }), null);
    assert.ok(warn.mock.calls.some((c) => /all 1 trade idea\(s\) cited figures not in the data/.test(String(c.arguments[0]))));
  } finally {
    warn.mock.restore();
  }
});

test('deskPrompt forbids price levels in ideas and points to the named KEY LEVELS instead', () => {
  const text = deskPrompt({ edition: getEdition('daily'), dateLabel: 'x', marketText: 'x', headlines: [], board: { consensus: { stance: 'constructive', agreement: 'agrees', voters: 3 }, takes: [] } });
  assert.match(text, /Never write a price level in a trade idea/);
  assert.match(text, /20-session average/);
  for (const { name } of DESK_HISTORY_INSTRUMENTS) assert.ok(text.includes(name), name);
  assert.match(text, /direction or a move given in MARKET DATA/);
  assert.doesNotMatch(text, /any level you cite must appear/);
});

test('with no data text nothing is checked (older callers)', () => {
  assert.equal(parseDesk(reply([idea('Long Nifty Bank', 'closes below 63,200')]), {}).ideas.length, 1);
});

test('the desk page shows the Nifty IT tile when the quote is present', () => {
  const quote = (name, symbol) => ({ ok: true, name, symbol, price: 100, prevClose: 99, change: 1, changePct: 1.01 });
  const markets = [{ id: 'india', title: 'India', quotes: [quote('Nifty 50', '^NSEI'), quote('Nifty IT', '^CNXIT')] }];
  const html = renderDeskBody({ markets, headlines: [], board: {}, histories: [], desk: null, period: getEdition('daily')?.period || { caption: 'x', text: 'x' }, internals: null, fpi: null, moment: { note: '' } });
  assert.match(html, /Nifty IT/);
});
