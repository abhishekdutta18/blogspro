/** The figures code works out for the 08:00 brief so the writer does not have to: votes, index drivers, sector limits, cash flows, the Fed's decision. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { boardData, scorePersona } from '../scripts/lib/market-edition/board-score.js';
import { cashFlowsNote, fetchCashFlows, parseCashFlows } from '../scripts/lib/market-edition/cash-flows.js';
import { contributionNote, fetchIndexDrivers, parseWeights, sessionPathNote } from '../scripts/lib/market-edition/index-drivers.js';
import { limitText, sectorBands, twoWeekMove } from '../scripts/lib/market-edition/sector-bands.js';
import { explainMinutes, fetchFedDecision, parseStatement } from '../scripts/lib/market-edition/fed-decision.js';
import { foExpiries, upcomingEvents } from '../scripts/lib/market-edition/event-calendar.js';
import { parseRss, selectHeadlines } from '../scripts/lib/market-edition/news-feed.js';
import { trendText } from '../scripts/lib/market-edition/market-trends.js';
import { parseBrief } from '../scripts/lib/market-edition/brief-writer.js';

const NOW = new Date(Date.UTC(2026, 11, 30, 2, 30)); // Wed 30 Dec 2026, 08:00 IST
const refuse = async () => { throw new Error('refused'); };

/* ---- votes ---- */
const nifty = (over = {}) => ({ price: 95, dayLow: 95, dayHigh: 100, trend: { average50: 100, average200: 100, month: -4 }, ...over });

test('a vote follows the signals and does not move with a small change in price', () => {
  const data = { nifty: nifty(), breadth: { advances: 500, declines: 1500 } };
  const vote = scorePersona('momentum', data);
  assert.deepEqual([vote.stance, vote.conviction, vote.signals.length], ['bearish', 5, 5]);
  const nudged = scorePersona('momentum', { ...data, nifty: nifty({ price: 95.1 }) });
  assert.deepEqual([nudged.stance, nudged.conviction], ['bearish', 5]);
});

test('a missing input is left out of the vote, not counted as neutral', () => {
  assert.equal(scorePersona('momentum', {}), null);
  assert.equal(scorePersona('macro', { cash: { fii: 4731 } }), null, 'one signal is too few to vote on');
  assert.equal(scorePersona('risk', { indiaVix: { price: 13.4 }, eventSoon: true }), null);
  const noRange = scorePersona('momentum', { nifty: nifty({ dayLow: null, dayHigh: null }) });
  assert.equal(noRange.signals.length, 3);
  assert.equal(scorePersona('unknown', {}), null);
});

test('the board reads its inputs from the edition data', () => {
  const quote = (symbol, price) => ({ ok: true, symbol, price });
  const data = boardData({ markets: [{ quotes: [quote('IN10Y', 7.28), quote('^TNX', 5.06)] }], internals: null, cash: null, events: upcomingEvents(NOW), now: NOW });
  assert.equal(Math.round(data.yieldGapBp), 222);
  assert.equal(data.eventSoon, true, 'Fed minutes are due within two days');
  assert.equal(boardData({ markets: [], events: [], now: NOW }).yieldGapBp, undefined);
});

/* ---- cash flows ---- */
const item = (title, source = 'CNBC TV18') => ({ title, source });
const BUY = item('FIIs buy ₹4,731 crore worth of equities, DIIs sell ₹2,094 crore on December 29');

test('cash flows come only from a headline that names the session and both amounts', () => {
  assert.deepEqual(parseCashFlows([BUY], '2026-12-29'), { session: '2026-12-29', fii: 4731, dii: -2094, source: 'CNBC TV18' });
  assert.equal(parseCashFlows([BUY], '2026-12-28'), null, 'another day\'s figures');
  assert.equal(parseCashFlows([item('FIIs buy ₹4,731 crore on December 29')], '2026-12-29'), null);
  assert.equal(parseCashFlows([{ ...BUY, source: 'LinkedIn' }], '2026-12-29'), null);
  const other = item('FIIs sell ₹900 crore, DIIs buy ₹2,094 crore on 29 December', 'Mint');
  assert.equal(parseCashFlows([BUY, other], '2026-12-29'), null, 'headlines that disagree give nothing');
});

test('the cash flow note names the day and the source, and a failed search is no error', async () => {
  assert.equal(cashFlowsNote(parseCashFlows([BUY], '2026-12-29')), 'FIIs net bought ₹4,731 crore and DIIs net sold ₹2,094 crore in cash shares on Tue 29 Dec (provisional, via CNBC TV18).');
  assert.equal(cashFlowsNote(null), null);
  assert.equal(await fetchCashFlows({ fetchImpl: refuse, session: '2026-12-29' }), null);
});

/* ---- index drivers ---- */
const NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const CSV = ['SYMBOL,SECURITY,WEIGHTAGE(%)', ...NAMES.map((n) => `${n},${n} LTD.,5`)].join('\n');
const index = { ok: true, symbol: '^NSEI', price: 9900, prevClose: 10000 };
const members = NAMES.map((n, i) => ({ ok: true, symbol: `${n}.NS`, name: n, changePct: [-4, 2][i] ?? 0 }));

test('index points are weight times move, and need most of the largest members', () => {
  const weights = parseWeights(CSV);
  assert.equal(weights.length, 8);
  assert.equal(contributionNote(weights, [index, ...members]), 'Nifty 50 points from its 8 largest members (40% of the index, -10 together): biggest drags A -20; biggest lifts B +10.');
  assert.equal(contributionNote(weights, [index, ...members.slice(2)]), null);
  assert.deepEqual(parseWeights('<html>Access denied</html>'), []);
});

test('the session clock gives the high, the low and when the index turned', () => {
  const open = Date.UTC(2026, 11, 30, 3, 45); // 09:15 IST
  const bars = Array.from({ length: 12 }, (_, i) => ({ t: open + i * 300_000, high: i === 1 ? 10100 : 10020, low: i === 9 ? 9850 : 9990, close: i < 6 ? 10010 : 9900 }));
  assert.equal(sessionPathNote(bars, index), 'Nifty 50 session clock (IST): high at 09:20, low at 10:00; below the previous close since 09:45.');
  assert.match(sessionPathNote(bars.map((b) => ({ ...b, close: 9900 })), index), /below the previous close all session/);
  assert.equal(sessionPathNote(bars.slice(0, 5), index), null);
});

test('refused sources leave the drivers empty', async () => {
  assert.deepEqual(await fetchIndexDrivers({ fetchImpl: refuse, weightDays: ['2026-12-29'] }), { weights: [], bars: [] });
});

/* ---- sector limits ---- */
test('every sector\'s limit is its own two-week move, on the side that hurts the call', () => {
  const points = Array.from({ length: 21 }, (_, i) => ({ t: i * 86_400_000, close: i % 2 ? 101 : 100 }));
  const move = twoWeekMove(points);
  assert.ok(Math.abs(move - 0.0323) < 0.0002, String(move));
  assert.equal(twoWeekMove(points.slice(1)), null);
  const bands = sectorBands([{ ok: true, symbol: 'IT', name: 'Nifty IT', price: 100, asOf: points.at(-1).t }, { ok: true, symbol: 'X', name: 'X', price: 1 }], [{ symbol: 'IT', points }]);
  assert.deepEqual([...bands.keys()], ['Nifty IT']);
  const band = { low: 30178, high: 33736, pct: 5.6 };
  assert.equal(limitText('overweight', band), 'Closes below 30,178 (−5.6%)');
  assert.equal(limitText('underweight', band), 'Closes above 33,736 (+5.6%)');
  assert.equal(limitText('neutral', band), 'Closes outside 30,178 to 33,736 (±5.6%)');
  assert.equal(limitText('neutral', undefined), '');
});

/* ---- the Fed ---- */
test('a Fed statement is read for the decision, and the minutes event says what it was', async () => {
  assert.equal(parseStatement('<p>the Committee decided to raise the target range for the federal funds rate by 1/4 percentage point, to 4 to 4‑1/4 percent.</p>'), 'raised rates 25 bp to 4.00%-4.25%');
  assert.equal(parseStatement('decided to maintain the target range for the federal funds rate at 3-1/2 to 3-3/4 percent'), 'held rates at 3.50%-3.75%');
  assert.equal(parseStatement('<h1>Page not found</h1>'), null);
  const decision = await fetchFedDecision({ now: NOW, fetchImpl: refuse });
  const minutes = explainMinutes(upcomingEvents(NOW), decision).find((e) => e.id.startsWith('fomc-minutes-'));
  assert.equal(minutes.event, 'US Fed minutes of the 8 Dec to 9 Dec meeting, which raised rates 25 bp to 4.00%-4.25%, unanimously');
  const events = upcomingEvents(NOW);
  assert.equal(explainMinutes(events, null), events);
});

/* ---- calendar, news, averages ---- */
test('the Sensex monthly expiry is the last Thursday, and weekly ones are not listed', () => {
  assert.deepEqual(foExpiries(2026, 12, 4).filter((e) => e.monthly).map((e) => e.date), ['2026-12-31']);
  const bse = upcomingEvents(NOW).filter((e) => e.id.startsWith('expiry-bse-'));
  assert.deepEqual(bse.map((e) => [e.date, e.time]), [['2026-12-31', '15:30 IST']]);
});

test('the copy of a story that has a summary is kept, and ".com" is dropped from its source', () => {
  const copies = [{ title: 'Oil falls on stock build', publishedAt: 2 }, { title: 'Oil falls on stock build', publishedAt: 1, summary: 'API says 8.5m barrels.' }];
  assert.deepEqual(selectHeadlines(copies, { now: 3 }).map((h) => h.summary), ['API says 8.5m barrels.']);
  const [story] = parseRss('<rss><item><title>Oil falls on a stock build - Investing.com</title><link>https://x.test/a</link><pubDate>Wed, 30 Dec 2026 02:00:00 GMT</pubDate></item></rss>', 'Google News', { aggregated: true });
  assert.equal(story.source, 'Investing');
});

test('a market within half a percent of its average is at it, not above or below', () => {
  const trend = { week: 1, month: 1, ytd: 1, fromHigh: -2, average50: 7394, average200: 7399, above50: false, above200: false };
  const text = trendText(trend, 7393.4);
  assert.match(text, /50-day average 7394\.00 \(last is at it, neither above nor below\)/);
  assert.match(text, /50-day average is below the 200-day/);
  assert.doesNotMatch(trendText(trend), /NaN/);
});

/* ---- what the writer may keep ---- */
const reply = JSON.stringify({
  title: 'T', summary: 'S.', india: ['I.'], thesis: ['V.'], stories: [{ id: 1, analysis: 'The central bank stops supplying dollars directly, so state refiners return to the spot market and the rupee loses the support it had since October.' }],
  sectors: [{ name: 'Nifty IT', call: 'overweight', reason: 'Dollar revenue.', invalidation: 'A close below its 50-day average.' }],
});
const headline = { title: 'RBI story', source: 'BusinessLine', link: 'https://x.test' };
const parse = (h) => parseBrief(reply, { headlines: [h], sectorNames: ['Nifty IT'], dataText: '50', bands: new Map([['Nifty IT', { low: 30178, high: 33736, pct: 5.6 }]]) });

test('a story keeps its analysis only when the feed explained it, and the price limit replaces a moving-average one', () => {
  assert.equal(parse(headline).news[0].analysis, '');
  const brief = parse({ ...headline, summary: 'The RBI ended the direct dollar window it had opened for state refiners in October, two sources said.' });
  assert.match(brief.news[0].analysis, /^The central bank stops/);
  assert.deepEqual([brief.view.sectors[0].limit, brief.view.sectors[0].invalidation], ['Closes below 30,178 (−5.6%)', '']);
});
