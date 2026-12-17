import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeMoves } from '../scripts/lib/market-edition/starter-facts.js';
import { findTells } from '../scripts/lib/market-edition/humanize.js';
import { changeCell, sparkline, rangeBar, rebasedChart, roundupTable, miniTile, levelDecimals } from '../scripts/lib/market-edition/starter-visuals.js';

const row = (id, name, level, day, kind = 'pct', extra = {}) => ({ id, name, kind, level, day, month: 1, year: 2, ...extra });
const groups = (equities, rest = []) => [{ id: 'equities', title: 'Equities', rows: equities }, ...rest];

test('describeMoves names the leader and laggard when equities are mixed', () => {
  const [first] = describeMoves(groups([row('a', 'Alpha', 100, 1.5), row('b', 'Beta', 200, -0.7)]));
  assert.equal(first, 'Equity benchmarks were mixed. Alpha gained most (+1.50%) and Beta fell most (−0.70%).');
});

test('describeMoves says so when every benchmark closed the same way', () => {
  assert.match(describeMoves(groups([row('a', 'Alpha', 1, 1), row('b', 'Beta', 1, 0.2)]))[0], /^All 2 equity benchmarks closed higher\. Alpha led/);
  assert.match(describeMoves(groups([row('a', 'Alpha', 1, -1), row('b', 'Beta', 1, -0.2)]))[0], /closed lower\. Alpha fell most/);
});

test('describeMoves puts the Nifty against its 52-week high and calls the rupee by the USD/INR move', () => {
  const rest = [{ id: 'currencies', title: 'Currencies', rows: [row('usdinr', 'USD/INR', 92.28, 0.3)] }];
  const g = groups([row('nifty', 'Nifty 50', 90, -0.9)], rest);
  const lines = describeMoves(g, new Map([['nifty', [80, 100, 90]]]));
  assert.ok(lines.some((l) => l.includes('10.0% below its 52-week high')));
  assert.ok(lines.some((l) => l.includes('a weaker rupee')));
});

test('describeMoves skips what the data cannot support and never uses a styled phrase', () => {
  assert.deepEqual(describeMoves([]), []);
  const lines = describeMoves(groups([row('nifty', 'Nifty 50', 90, 0.01), row('b', 'B', 1, 0.5)]), new Map());
  assert.ok(lines.every((l) => findTells(l).length === 0));
  assert.ok(lines.some((l) => l.includes('was little changed')));
});

test('changeCell shows sign and arrow, units for yields, and n/a for a missing change', () => {
  assert.match(changeCell(1.234, 'pct', 'day'), /▲<\/span> \+1\.23%/);
  assert.match(changeCell(-0.5, 'pct', 'day'), /▼<\/span> −0\.50%/);
  assert.match(changeCell(8, 'yield', 'day'), /\+8 bp/);
  assert.equal(changeCell(null, 'pct', 'day'), '<td class="chg na">n/a</td>');
});

test('sparkline and rangeBar return nothing for too little data', () => {
  assert.equal(sparkline([1]), '');
  assert.equal(rangeBar([]), '');
  assert.match(sparkline([1, 2, 3]), /<svg/);
});

test('rangeBar puts the marker at the right end when the latest close is the high', () => {
  const svg = rangeBar([1, 2, 3, 4]);
  assert.match(svg, /100% of the way/);
});

test('rebasedChart labels each line at its end with a rebased change and skips empty series', () => {
  const t = (d) => Date.UTC(2026, 0, d);
  const svg = rebasedChart([
    { name: 'A', points: [{ t: t(1), close: 100 }, { t: t(30), close: 110 }] },
    { name: 'B', points: [] },
  ]);
  assert.match(svg, /A \+10\.0%/);
  assert.equal(svg.includes('>B '), false);
  assert.equal(rebasedChart([]), '');
});

test('roundupTable escapes names and miniTile returns nothing without closes', () => {
  const g = [{ id: 'x', title: 'T<script>', rows: [row('a', 'A&B', 1.5, 1)] }];
  const html = roundupTable(g, new Map([['a', [1, 2]]]));
  assert.ok(html.includes('A&amp;B') && html.includes('T&lt;script&gt;'));
  assert.equal(miniTile({ name: 'x', level: 1, kind: 'pct', year: 1, closes: [] }), '');
  assert.equal(levelDecimals(1.07, 'pct'), 4);
  assert.equal(levelDecimals(4.9, 'yield'), 3);
});
