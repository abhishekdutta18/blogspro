/** The 08:00 brief: its one-call writer (brief-writer.js), the comparison with the last brief, and the data notes it relies on. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { completeHeadlines, parseBrief, withoutHeadlineTalk, writeBrief } from '../scripts/lib/market-edition/brief-writer.js';
import { changesSince } from '../scripts/lib/market-edition/brief-state.js';
import { readPreviousSnapshot, saveEditionSnapshot } from '../scripts/lib/market-edition/snapshot.js';
import { upcomingEvents } from '../scripts/lib/market-edition/event-calendar.js';
import { internalsToText } from '../scripts/lib/market-edition/nse-internals.js';
import { indiaRangeNotes, morningEdition, rupeeCrudeNote } from '../scripts/lib/market-edition/morning-markets.js';
import { getEdition } from '../scripts/lib/market-edition/editions.js';
import { renderEditionBody, voteTally } from '../scripts/lib/market-edition/edition-template.js';

const NOW = Date.UTC(2026, 11, 30, 2, 30); // Wed 30 Dec 2026, 08:00 IST
const LONG = 'State refiners now buy most of their dollars in the open market, which adds steady demand for dollars while foreign inflows are weak and so weighs on the rupee.';
const HEADLINES = [{ title: 'Refiners return to open market', source: 'Reuters', link: 'https://x.test' }];
const reply = (over = {}) => ({
  title: 'Metals lead the fall', summary: 'S.', india: ['India paragraph.'], global: ['G.'], macro: ['M.'],
  stories: [{ id: 1, analysis: LONG }], thesis: ['Thesis.'],
  sectors: [{ name: 'Metal', call: 'underweight', reason: 'Steel fell 2.93%.', invalidation: 'Metal closes above 11,053.' }],
  risks: ['R.'], watch: ['Nifty 24,895.', 'Nifty 19,999.'], ...over,
});
const options = { headlines: HEADLINES, sectorNames: ['Metal'], dataText: 'Steel -2.93% Metal 11,053 average 24,895' };

test('sentences about the headline are removed, and a story with nothing else left is published as a plain link', () => {
  assert.equal(withoutHeadlineTalk(`The headline does not say why. ${LONG}`), LONG);
  assert.equal(withoutHeadlineTalk('The headline gives no detail. Watch this.'), '');
  const { news } = parseBrief(JSON.stringify(reply({ stories: [{ id: 1, analysis: 'The headline is cut off there.' }] })), options);
  assert.deepEqual(news.map((n) => [n.title, n.analysis]), [[HEADLINES[0].title, '']]);
});

test('titles the feed cut short are not offered to the writer', () => {
  const titles = ['Dixon cuts losses; firm says growth plans...', 'Oil falls…', 'Oil falls'].map((title) => ({ title }));
  assert.deepEqual(completeHeadlines(titles).map((h) => h.title), ['Oil falls']);
});

test('a sector call needs a way to be proved wrong, and figures that are in the data', () => {
  const brief = parseBrief(JSON.stringify(reply()), options);
  assert.equal(brief.view.sectors[0].invalidation, 'Metal closes above 11,053.');
  assert.deepEqual(brief.view.watch, ['Nifty 24,895.'], 'a level that is not in the data is dropped');
  const bad = (sector) => parseBrief(JSON.stringify(reply({ sectors: [{ ...reply().sectors[0], ...sector }] })), options);
  assert.equal(bad({ invalidation: '' }), null);
  assert.equal(bad({ reason: 'Steel fell 7.77%.' }), null);
  assert.equal(bad({ name: 'Unknown' }), null);
});

test('paragraphs the writer wrapped in objects are kept', () => { // the brief of 30 Dec 2026 lost both risks this way
  const risksOf = (risks) => parseBrief(JSON.stringify(reply({ risks })), options).view.risks;
  assert.deepEqual(risksOf([{ 'paragraph 1 of 2': 'Fed risk.' }, { 'paragraph 2 of 2': 'Support breaks.' }]), ['Fed risk.', 'Support breaks.']);
  assert.deepEqual(risksOf([{ 'paragraph 1 of 2': 'Fed risk.', 'paragraph 2 of 2': 'Support breaks.' }]), ['Fed risk.', 'Support breaks.']);
  assert.deepEqual(risksOf({ 'paragraph 1 of 2': 'Fed risk.', 'paragraph 2 of 2': 'Support breaks.' }), ['Fed risk.', 'Support breaks.']);
  assert.deepEqual(risksOf(['Fed risk.', { text: 'Support breaks.' }]), ['Fed risk.', 'Support breaks.']);
});

test('a section that comes back in an unusable form is logged, not lost in silence', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(parseBrief(JSON.stringify(reply({ risks: [{ level: 24700, tags: ['a'] }] })), options).view.risks, []);
  assert.match(warn.mock.calls.map((c) => c.arguments[0]).join(), /risks/);
  warn.mock.resetCalls();
  parseBrief(JSON.stringify(reply({ risks: [] })), options);
  assert.equal(warn.mock.callCount(), 0);
});

test('the brief is one call that sees the calendar and the last brief, and is retried once when unusable', async () => {
  const prompts = [];
  const askAI = async (prompt) => { prompts.push(prompt); return prompts.length === 1 ? 'not json' : JSON.stringify(reply()); };
  const { text, replies } = await writeBrief({
    askAI, edition: getEdition('morning'), dateLabel: 'd', marketText: options.dataText, board: null, headlines: HEADLINES,
    sectorNames: ['Metal'], now: new Date(NOW), previousText: 'Last brief: Tue 29 Dec.',
  });
  assert.equal(text.title, 'Metals lead the fall');
  assert.equal(replies.length, 2);
  assert.match(prompts[0], /Tomorrow 00:30 IST: US Fed meeting minutes/);
  assert.match(prompts[0], /Last brief: Tue 29 Dec/);
});

test('Fed minutes fall three weeks after the decision, at 14:00 New York time', () => {
  const minutes = upcomingEvents(new Date(NOW)).find((e) => e.event === 'US Fed meeting minutes');
  assert.deepEqual([minutes.date, minutes.time], ['2026-12-31', '00:30 IST']);
});

const snapshot = (over = {}) => ({
  edition: 'morning', at: new Date(NOW - 86_400_000).toISOString(), board: { consensus: { stance: 'neutral' } },
  internals: { session: '2026-12-28', futures: { FII: { net: -116003 } } },
  markets: [{ quotes: [{ ok: true, symbol: '^NSEI', price: 25274.85 }, { ok: true, symbol: 'BZ=F', price: 86.25 }] }], ...over,
});

test('the last brief is compared on stance, FII futures and the drivers that moved', () => {
  const current = snapshot({ board: { consensus: { stance: 'cautious' } }, internals: { session: '2026-12-29', futures: { FII: { net: -85217 } } }, markets: [{ quotes: [{ ok: true, symbol: '^NSEI', price: 25129.1 }, { ok: true, symbol: 'BZ=F', price: 86.25 }] }] });
  assert.deepEqual(changesSince(snapshot(), current), {
    since: 'Tue 29 Dec',
    lines: ['Stance moved from neutral to cautious', 'FII index futures net short 1,16,003 to net short 85,217 contracts', 'Nifty 50 25274.85 to 25129.10'],
  });
  const metal = (price, over) => snapshot({ markets: [{ id: 'sectors', quotes: [{ ok: true, name: 'Metal', price }] }], text: { view: { sectors: [{ name: 'Metal', call: 'underweight' }] } }, ...over });
  assert.deepEqual(changesSince(metal(200), metal(190)).lines, ['Stance unchanged: neutral', 'Sector calls since: Metal (underweight) -5.00%']);
  assert.equal(changesSince(null, current), null);
});

test('the previous snapshot is the newest one of that edition from an earlier day, and a missing folder is no error', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-'));
  const now = Date.now();
  const at = (hours) => new Date(now - hours * 3_600_000).toISOString();
  saveEditionSnapshot(snapshot({ at: at(1) }), 'rerun', { dir });
  saveEditionSnapshot(snapshot({ at: at(24) }), 'yesterday', { dir });
  saveEditionSnapshot(snapshot({ at: at(16), edition: 'close' }), 'close', { dir });
  assert.equal(readPreviousSnapshot('morning', now, { dir })?.at, at(24));
  assert.equal(readPreviousSnapshot('morning', now, { dir: path.join(dir, 'none') }), null);
  fs.rmSync(dir, { recursive: true });
});

test('an expiry session warns that delivery and open interest are distorted, and gives no put-call ratio', () => {
  const internals = { session: '2026-12-29', previousSession: '2026-12-28', delivery: { pct: 41.05, previousPct: 38.04 }, futures: null, pcr: { expiry: '2026-12-29', near: 0.68, all: 0.77 } };
  const text = internalsToText(internals);
  assert.match(text, /Expiry session/);
  assert.doesNotMatch(text, /put-call/);
  assert.match(internalsToText({ ...internals, session: '2026-12-28' }), /put-call ratio/);
});

test('a reversal inside the session is spelled out for the main Indian indices', () => {
  const nifty = { ok: true, symbol: '^NSEI', name: 'Nifty 50', price: 25103.75, prevClose: 25274.85, dayHigh: 25496.3, dayLow: 25059.9 };
  assert.deepEqual(indiaRangeNotes({ quotes: [nifty, { ...nifty, symbol: '^CNXIT' }, { ...nifty, dayHigh: null }] }), [
    'Nifty 50 session range: high 25496.30 (+0.88%), low 25059.90 (-0.85%); last is 393 points below the high.',
  ]);
});

test('crude is also given in rupees, combining both moves', () => {
  const quotes = [{ ok: true, symbol: 'BZ=F', price: 86.25, changePct: -1.07 }, { ok: true, symbol: 'USDINR=X', price: 93.74, changePct: 0.18 }];
  assert.equal(rupeeCrudeNote({ quotes }), 'Brent in rupees: ₹8,085 a barrel (-0.89% after the move in USD/INR).');
  assert.equal(rupeeCrudeNote({ quotes: quotes.slice(0, 1) }), null);
});

test('a run while India trades is not framed as a pre-market brief', () => {
  const morning = getEdition('morning');
  assert.equal(morningEdition(morning, NOW), morning);
  assert.equal(morningEdition(morning, Date.UTC(2026, 11, 30, 9, 2)).label, 'Market brief');
});

test('the view shows the real vote count and a "Wrong if" column', () => {
  const takes = ['cautious', 'cautious', 'neutral'].map((stance, i) => ({ persona: `P${i}`, stance, conviction: 3, points: [] }));
  assert.equal(voteTally(takes), '2 cautious, 1 neutral');
  const html = renderEditionBody({ markets: [], headlines: [], text: parseBrief(JSON.stringify(reply()), options), board: { takes, consensus: { stance: 'cautious', agreement: 'aligned', voters: 3 } } });
  assert.match(html, /Analyst votes: 2 cautious, 1 neutral/);
  assert.match(html, /Wrong if<\/th>.*Metal closes above 11,053/s);
});
