/**
 * The 08:00 brief's interactive Markets section: region tabs, heatmap tiles and the chart picker. It must lose no
 * quote compared with the plain body, need no script, and escape everything.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MORNING_GROUPS } from '../scripts/lib/market-edition/morning-markets.js';
import { escapeHtml, renderEditionBody } from '../scripts/lib/market-edition/edition-template.js';
import { heatLevel, renderMarketExplorer } from '../scripts/lib/market-edition/market-explorer.js';

const quote = (i, changePct = 1) => ({ ...i, ok: true, price: 100, change: changePct, changePct, asOf: Date.UTC(2026, 11, 30, 2) });
const morning = () => MORNING_GROUPS.map((g) => ({ id: g.id, title: g.title, quotes: g.instruments.map((i) => quote(i)) }));
const bonds = { id: 'bonds', title: 'Government bond yields', kind: 'yield', notes: ['India pays 2.40 points more.'], quotes: [{ name: 'India 10-year', ok: true, price: 6.5, changeBp: 1.2 }] };
const month = (symbol, name) => ({ symbol, name, points: [1, 2, 3].map((d) => ({ t: Date.UTC(2026, 11, d), close: 100 + d })) });
const labels = (html) => [...html.matchAll(/<label for="mk-[^"]+">([^<]+)</g)].map((m) => m[1]);

test('every quote of the morning brief is on the page, under a tab for its region', () => {
  const markets = [...morning(), bonds];
  const html = renderMarketExplorer({ markets });
  assert.deepEqual(labels(html), ['Overview', 'India', 'Asia', 'US', 'Europe', 'Currencies & commodities'.replace('&', '&amp;'), 'Bonds']);
  for (const q of markets.flatMap((g) => g.quotes)) assert.ok(html.includes(escapeHtml(q.name)), q.name);
  assert.match(html, /India pays 2\.40 points more\./);
  assert.doesNotMatch(html, /<script/);
});

test('a group no region claims still gets a tab, and a region without data gets none', () => {
  const html = renderMarketExplorer({ markets: [{ id: 'asia', title: 'Asia-Pacific', quotes: [quote({ name: 'Kospi', symbol: '^KS11' })] }, { id: 'new-thing', title: 'New thing', quotes: [quote({ name: 'Newcomer', symbol: 'N' })] }] });
  assert.deepEqual(labels(html), ['Overview', 'Asia', 'Other']);
  assert.match(html, /Newcomer/);
});

test('exactly one tab of each set starts selected and every id is unique', () => {
  const html = renderMarketExplorer({ markets: morning(), histories: [month('^NSEI', 'Nifty 50'), month('^GSPC', 'S&P 500')] });
  assert.equal((html.match(/ checked/g) || []).length, 2, 'one region and one chart');
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal((html.match(/<svg/g) || []).length, 2);
  assert.match(html, /<text class="tip"[^>]*>2 Dec: 102<\/text>/, 'values show on hover without a script');
});

test('tiles carry the signed move as text, not only colour, and say when a quote is missing', () => {
  const sectors = { id: 'us-sectors', title: 'S&P 500 sectors', quotes: [quote({ name: 'Energy', symbol: 'E' }, -2.4), quote({ name: 'Utilities', symbol: 'U' }, 0.1), { name: 'Banks', symbol: 'B', ok: false }] };
  const html = renderMarketExplorer({ markets: [sectors] });
  assert.match(html, /<li class="tile down h4"[^>]*><span>Energy<\/span><b>−2\.40%<\/b>/);
  assert.match(html, /<li class="tile up h1"[^>]*><span>Utilities<\/span>/);
  assert.match(html, /<span>Banks<\/span><b>Unavailable<\/b>/);
});

test('heat levels rise with the size of the move and ignore its sign', () => {
  assert.deepEqual([null, 0, 0.2, -0.5, 1.5, -2, 9].map(heatLevel), [0, 0, 1, 2, 3, 4, 4]);
});

test('names from feeds are escaped', () => {
  const evil = '<img src=x onerror=1>';
  const html = renderMarketExplorer({ markets: [{ id: 'us-stocks', title: evil, quotes: [quote({ name: evil, symbol: 'X' })] }], histories: [month('X', evil)] });
  assert.doesNotMatch(html, /<img/);
});

test('the stored copy stays plain; only the page copy has tabs, and it drops the separate detail section', () => {
  const input = { markets: morning(), headlines: [], text: null, board: null };
  const plain = renderEditionBody(input);
  const page = renderEditionBody({ ...input, interactive: true });
  assert.doesNotMatch(plain, /<input|class="tile/);
  assert.match(plain, /Market detail/);
  assert.match(page, /type="radio"/);
  assert.doesNotMatch(page, /Market detail/);
});

test('a volatility index is not shaded as if a rise were a gain', () => {
  const html = renderMarketExplorer({ markets: [{ id: 'india', title: 'India', quotes: [quote({ name: 'India VIX', symbol: '^INDIAVIX' }, 5)] }] });
  assert.match(html, /<li class="tile flat h0"><span>India VIX<\/span><b>\+5\.00%/);
});
