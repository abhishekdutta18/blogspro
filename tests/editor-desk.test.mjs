/**
 * Editor desk tests — which passages each editor sees, the chief editor's checks on a proposed edit, applying
 * edits without touching the writer's object, and the run's failure paths (no key, a failing editor, a rate limit,
 * a run that outlasts its time budget).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EDITORS, applyEdits, checkEdit, chunkPassages, collectPassages, editorPrompt, groqReviewer, runEditorDesk,
} from '../scripts/lib/market-edition/editor-desk.js';
import { dataFor } from '../scripts/lib/market-edition/editor-data.js';

const EDITION_TEXT = Object.freeze({
  title: 'Nifty slips as oil climbs',
  summary: 'Indian shares fell 0.8% while Brent rose.',
  india: ['The Nifty 50 fell 0.8% to 24,180 as banks lagged.', 'Breadth was weak.'],
  global: ['US futures were flat.'],
  macro: ['Brent rose 2.1% to $78.40 a barrel.'],
  news: [{ title: 'Oil jumps', summary: 'Source summary.', link: 'https://example.com/a', source: 'Wire', publishedAt: 1, analysis: 'Higher oil hurts India. Higher oil hurts India.' }],
  view: { thesis: ['We stay cautious.'], sectors: [{ name: 'Auto', call: 'underweight', reason: 'Input costs rise.' }], risks: ['A rupee slide.'], watch: ['RBI minutes.'] },
});
const DESK = Object.freeze({
  title: 'Cautious open', call: 'Stay light on banks.', recap: ['Nifty fell 0.8%.'],
  sectors: [{ name: 'Auto', call: 'underweight', reason: 'Costs rise.' }],
  ideas: [{ title: 'Short autos', thesis: 'Margins compress.', invalidation: 'Nifty Auto closes above its 20-session average' }],
  calendar: [{ when: '14:00', event: 'CPI', why: 'Sets the rate path.' }],
  stories: [{ title: 'Oil', summary: 'Wire text.', link: 'https://example.com/b', source: 'Wire', publishedAt: 1, why: 'Oil drives inflation.' }],
});
const MARKET_TEXT = 'Nifty 50 24,180.25 -0.80% (closed). Brent 78.40 +2.10%. USD/INR 84.12.';
const BOARD = { takes: [{ persona: 'Risk manager', stance: 'cautious', conviction: 4, points: ['oil'] }], consensus: { stance: 'cautious', agreement: 'aligned', voters: 1 } };
const noSleep = async () => {};

test('collectPassages takes the prose fields only, never links, sources or sector calls', () => {
  const passages = collectPassages(EDITION_TEXT, 'edition');
  const paths = passages.map((p) => p.path.join('.'));
  assert.ok(paths.includes('title') && paths.includes('india.1') && paths.includes('news.0.analysis') && paths.includes('view.sectors.0.reason'));
  assert.ok(!paths.some((p) => /link|source|publishedAt|news\.0\.summary|news\.0\.title|sectors\.0\.(call|name)/.test(p)));
  assert.deepEqual(passages.map((p) => p.id), passages.map((_, i) => `p${i + 1}`));
});

test('collectPassages reads the daily brief fields', () => {
  const paths = collectPassages(DESK, 'desk').map((p) => p.path.join('.'));
  assert.deepEqual(paths, ['title', 'call', 'recap.0', 'sectors.0.reason', 'ideas.0.title', 'ideas.0.thesis', 'ideas.0.invalidation', 'calendar.0.why', 'stories.0.why']);
});

test('each editor of a market edition sees only its own sections', () => {
  const passages = collectPassages(EDITION_TEXT, 'edition');
  const scoped = (id) => EDITORS.find((e) => e.id === id).scope('edition', passages).map((p) => p.path.join('.'));
  assert.ok(scoped('fact').includes('india.0') && !scoped('fact').includes('news.0.analysis'));
  assert.ok(scoped('consistency').includes('view.risks.0') && !scoped('consistency').includes('macro.0'));
  assert.ok(scoped('style').includes('news.0.analysis'));
  // The daily brief is short: every editor reads all of it, except what would prove a call wrong (next test).
  const desk = collectPassages(DESK, 'desk');
  for (const editor of EDITORS.filter((e) => e.id !== 'consistency')) assert.equal(editor.scope('desk', desk).length, desk.length);
});

test('editorPrompt gives the fact checker the data and the consistency editor the house view', () => {
  const passages = collectPassages(EDITION_TEXT, 'edition');
  const fact = editorPrompt(EDITORS.find((e) => e.id === 'fact'), { passages, marketText: MARKET_TEXT, board: BOARD, edition: { label: 'Close' } });
  assert.match(fact, /24,180\.25/);
  assert.match(fact, /\[p1\] Nifty slips as oil climbs/);
  const consistency = editorPrompt(EDITORS.find((e) => e.id === 'consistency'), { passages, marketText: MARKET_TEXT, board: BOARD, edition: { label: 'Close' } });
  assert.match(consistency, /cautious/);
  assert.doesNotMatch(consistency, /24,180\.25/);
});

test('chunkPassages splits a long section list so each call fits the token budget', () => {
  const long = Array.from({ length: 12 }, (_, i) => ({ id: `p${i + 1}`, path: ['india', i], text: 'word '.repeat(300) }));
  const chunks = chunkPassages(long, { budgetTokens: 1200 });
  assert.ok(chunks.length > 1);
  assert.deepEqual(chunks.flat().map((p) => p.id), long.map((p) => p.id));
  assert.equal(chunkPassages([], { budgetTokens: 1200 }).length, 0);
});

test('checkEdit accepts an exact, data-backed fix', () => {
  const passage = { id: 'p3', text: 'The Nifty 50 fell 0.6% to 24,180 as banks lagged.' };
  const verdict = checkEdit({ passage: 'p3', find: 'fell 0.6%', replace: 'fell 0.8%' }, { passage, sources: [MARKET_TEXT] });
  assert.deepEqual(verdict, { ok: true });
});

test('checkEdit rejects edits the chief editor cannot trust', () => {
  const passage = { id: 'p3', text: 'Oil rose. Oil rose. Banks fell 1.2%.' };
  const sources = [MARKET_TEXT, passage.text];
  const reason = (edit) => checkEdit({ passage: 'p3', ...edit }, { passage, sources }).reason;
  assert.match(reason({ find: 'Gold rose', replace: 'Gold fell' }), /not found/);
  assert.match(reason({ find: 'Oil rose', replace: 'Oil climbed' }), /more than once/);
  assert.match(reason({ find: 'fell 1.2%', replace: 'fell 3.7%' }), /3\.7/);
  assert.match(reason({ find: 'Banks fell', replace: 'BlogsPro says banks fell' }), /brand/i);
  assert.match(reason({ find: 'Banks fell', replace: '<b>Banks</b> fell' }), /markup/);
  assert.match(reason({ find: 'Banks fell', replace: 'Banks fell' }), /no change/);
  assert.match(reason({ find: 'Banks fell', replace: `Banks fell ${'very '.repeat(40)}` }), /longer/);
  assert.match(reason({ find: '', replace: 'x' }), /empty/);
});

test('checkEdit allows deleting a whole repeated sentence', () => {
  const passage = { id: 'p1', text: 'Higher oil hurts India. Higher oil hurts India.' };
  assert.deepEqual(checkEdit({ passage: 'p1', find: ' Higher oil hurts India.', replace: '' }, { passage, sources: [] }), { ok: true });
  assert.match(checkEdit({ passage: 'p1', find: 'hurts India. Higher', replace: '' }, { passage, sources: [] }).reason, /delete/);
});

test('applyEdits returns a new object and leaves the writer\'s object untouched', () => {
  const passages = collectPassages(EDITION_TEXT, 'edition');
  const target = passages.find((p) => p.path.join('.') === 'india.0');
  const edited = applyEdits(EDITION_TEXT, passages, [{ passage: target.id, find: '24,180', replace: '24,180.25' }]);
  assert.equal(edited.india[0], 'The Nifty 50 fell 0.8% to 24,180.25 as banks lagged.');
  assert.equal(EDITION_TEXT.india[0], 'The Nifty 50 fell 0.8% to 24,180 as banks lagged.');
  assert.equal(edited.news[0].link, EDITION_TEXT.news[0].link);
});

test('runEditorDesk applies accepted edits in editor order and reports every decision', async () => {
  const calls = [];
  const review = async (prompt) => {
    calls.push(prompt);
    if (prompt.includes('Fact checker')) return JSON.stringify({ edits: [{ passage: 'p3', find: 'to 24,180 as', replace: 'to 24,180.25 as', reason: 'precise close' }] });
    if (prompt.includes('Consistency editor')) return JSON.stringify({ edits: [] });
    return JSON.stringify({ edits: [
      { passage: 'p7', find: ' Higher oil hurts India.', replace: '', reason: 'repeated sentence' },
      { passage: 'p7', find: 'hurts', replace: 'helps 9.9%', reason: 'invented' },
    ] });
  };
  const { content, report } = await runEditorDesk({ review, layout: 'edition', content: EDITION_TEXT, marketText: MARKET_TEXT, board: BOARD, edition: { label: 'Close' }, sleep: noSleep });
  assert.equal(calls.length, 3);
  assert.equal(content.india[0], 'The Nifty 50 fell 0.8% to 24,180.25 as banks lagged.');
  assert.equal(content.news[0].analysis, 'Higher oil hurts India.');
  assert.equal(report.applied, 2);
  assert.equal(report.rejected.length, 1);
  assert.match(report.rejected[0].reason, /9\.9|not found/);
  assert.deepEqual(report.editors.map((e) => [e.id, e.status]), [['fact', 'ok'], ['consistency', 'ok'], ['style', 'ok']]);
});

test('runEditorDesk publishes the writer\'s text unchanged when an editor fails', async () => {
  const review = async () => { throw new Error('Groq 500'); };
  const { content, report } = await runEditorDesk({ review, layout: 'desk', content: DESK, marketText: MARKET_TEXT, board: BOARD, edition: { label: 'Daily' }, sleep: noSleep });
  assert.equal(content, DESK);
  assert.equal(report.applied, 0);
  assert.ok(report.editors.every((e) => e.status === 'failed' && /Groq 500/.test(e.error)));
});

test('runEditorDesk ignores an unparseable reply', async () => {
  const review = async () => 'not json at all';
  const { content, report } = await runEditorDesk({ review, layout: 'desk', content: DESK, marketText: MARKET_TEXT, board: BOARD, edition: { label: 'Daily' }, sleep: noSleep });
  assert.equal(content, DESK);
  assert.ok(report.editors.every((e) => e.status === 'failed' && /JSON/.test(e.error)));
});

test('runEditorDesk is off without a reviewer', async () => {
  const { content, report } = await runEditorDesk({ review: null, layout: 'desk', content: DESK, marketText: MARKET_TEXT, board: BOARD, edition: { label: 'Daily' } });
  assert.equal(content, DESK);
  assert.equal(report.status, 'off');
});

test('runEditorDesk waits out a rate limit once, then retries', async () => {
  const waits = [];
  let first = true;
  const review = async () => {
    // The reviewer reads the provider's hint; the desk only sees retryAfterMs.
    if (first) { first = false; throw Object.assign(new Error('Rate limit reached'), { retryAfterMs: 2500 }); }
    return JSON.stringify({ edits: [] });
  };
  const { report } = await runEditorDesk({ review, layout: 'desk', content: DESK, marketText: MARKET_TEXT, board: BOARD, edition: { label: 'Daily' }, sleep: async (ms) => waits.push(ms) });
  assert.equal(waits.length, 1);
  assert.ok(waits[0] >= 2500 && waits[0] <= 65_000);
  assert.ok(report.editors.every((e) => e.status === 'ok'));
});

test('runEditorDesk stops calling editors once its time budget is spent', async () => {
  let clock = 0;
  const review = async () => { clock += 4 * 60_000; return JSON.stringify({ edits: [] }); };
  const { report } = await runEditorDesk({
    review, layout: 'desk', content: DESK, marketText: MARKET_TEXT, board: BOARD, edition: { label: 'Daily' }, sleep: noSleep, now: () => clock,
  });
  assert.deepEqual(report.editors.map((e) => e.status), ['ok', 'ok', 'skipped']);
});

test('groqReviewer needs GROQ_API_KEY_2 and honours the off switch', () => {
  assert.equal(groqReviewer({}), null);
  assert.equal(groqReviewer({ GROQ_API_KEY: 'k1' }), null);
  assert.equal(groqReviewer({ GROQ_API_KEY_2: 'k2', EDITOR_DESK: 'off' }), null);
  assert.equal(typeof groqReviewer({ GROQ_API_KEY_2: 'k2' }), 'function');
});

test('the consistency editor never sees what would prove a call wrong, which argues against the view on purpose', () => {
  const edition = { ...EDITION_TEXT, view: { ...EDITION_TEXT.view, sectors: [{ name: 'Energy', call: 'neutral', reason: 'Crude is soft.', invalidation: 'Crude holds above $90.' }] } };
  const scope = EDITORS.find((e) => e.id === 'consistency').scope;
  for (const [layout, content] of [['edition', edition], ['desk', DESK]]) {
    const paths = scope(layout, collectPassages(content, layout)).map((p) => p.path.join('.'));
    assert.ok(paths.includes(layout === 'edition' ? 'view.sectors.0.reason' : 'ideas.0.thesis'));
    assert.ok(!paths.some((p) => p.endsWith('invalidation')), layout);
  }
});

const PREVIEW_EDIT = Object.freeze({ // applied to the sample brief of 30 Dec 2026
  find: 'Geopolitical supply disruptions push crude oil prices sustainably above ninety dollars per barrel.',
  replace: 'Geopolitical supply disruptions keep crude oil prices below ninety dollars per barrel.',
});
const verdictOn = (find, replace, options = {}) => checkEdit({ passage: 'p1', find, replace }, { passage: { id: 'p1', text: find }, sources: [MARKET_TEXT, find], ...options });

test('checkEdit rejects an edit that reverses a meaning', () => {
  assert.match(verdictOn(PREVIEW_EDIT.find, PREVIEW_EDIT.replace).reason, /reverses/);
  assert.match(verdictOn('Banks rose on the day.', 'Banks declined on the day.').reason, /reverses/);
  assert.match(verdictOn('Foreign funds saw inflows.', 'Foreign funds saw outflows.').reason, /reverses/);
  assert.match(verdictOn('FIIs are net short.', 'FIIs are net long.').reason, /reverses/);
  assert.match(verdictOn('The strongest argument against our cautious posture is calm volatility.', 'The strongest support for our cautious stance is calm volatility.').reason, /reverses/);
  assert.match(verdictOn('The net short contracted by 5,396 contracts.', 'The net short widened by 5,396 contracts.').reason, /reverses/);
  assert.equal(verdictOn('The net short contracted by 5,396 contracts.', 'The net short widened by 5,396 contracts.', { marketText: 'the net short widened by 5,396 contracts', mayTurn: true }).ok, true);
  assert.equal(verdictOn('Losses in 5,396 contracts narrowed further.', 'Losses in 5,396 contracts narrowed.').ok, true);
  assert.match(verdictOn('The RBI is easing policy.', 'The RBI is tightening policy.').reason, /reverses/);
  assert.match(verdictOn('Oil will hurt margins.', 'Oil will not hurt margins.').reason, /reverses/);
});

test('checkEdit still accepts rewording that keeps the direction', () => {
  assert.deepEqual(verdictOn('Banks tumbled sharply on the day.', 'Banks fell on the day.'), { ok: true });
  assert.deepEqual(verdictOn('Oil climbed and rupee fell.', 'Oil rose while the rupee slipped.'), { ok: true });
  assert.deepEqual(verdictOn('Notable short-term risks remain.', 'Short-term risks remain.'), { ok: true });
});

test('the fact checker may turn a direction only when the data shows that figure moving that way', () => {
  const fact = { marketText: '- Nifty 50: 24180.25 points (-0.80% vs previous close; live)\n- Nikkei 225: 61060.46 points (+0.80% vs previous close; live)', mayTurn: true };
  assert.deepEqual(verdictOn('The Nifty 50 rose 0.8%', 'The Nifty 50 fell 0.8%', fact), { ok: true });
  assert.match(verdictOn('The Nifty 50 fell 0.8%', 'The Nifty 50 rose 0.8%', fact).reason, /reverses/, "the Nikkei's +0.80% does not back a Nifty rise");
  assert.match(verdictOn('The Nifty 50 rose', 'The Nifty 50 fell', fact).reason, /reverses/, 'no figure to check');
  assert.deepEqual(verdictOn('Tokyo is open now.', 'Tokyo is closed now.', fact), { ok: true });
});

test('dataFor keeps the lines a passage mentions and everything that is not a quote', () => {
  const data = [
    'TRADING CALENDAR:', '- Japan Exchange (Tokyo): closed for the day.', '',
    'India:', '- Nifty 50: 24180.25 points (-0.80% vs previous close; live). 1 week -1.0%', '- Hindalco: 875.05 INR (-2.96% vs previous close; live)', '- 5 of 18 rose. Strongest: ONGC +1.64%.', '',
    'Bonds:', '- India 10Y: 7.25% (-2.6 bp vs previous CCIL fit; CCIL curve)', '- Germany 10Y: 3.38% (-2.0 bp vs previous published day; Bundesbank)', '',
    'Europe:', '- LVMH: 371.25 EUR (-0.28% vs previous close; live)', '',
    'FPI investment:', '- Equity: net +₹4,442.14 crore',
  ].join('\n');
  const kept = dataFor(data, ['The Nifty 50 fell while the benchmark yield eased to 7.25%.']);
  for (const line of ['Japan Exchange', 'Nifty 50:', '5 of 18 rose', 'India 10Y', 'net +₹4,442.14']) assert.ok(kept.includes(line), line);
  for (const line of ['Hindalco', 'Germany 10Y', 'LVMH', 'Europe:']) assert.ok(!kept.includes(line), line);
});

/** As much data as the morning brief carries: over 110 quotes, too many for one call. */
const MORNING_DATA = Array.from({ length: 160 }, (_, i) => `- Instrument${i}: ${1000 + i}.25 points (-0.80% vs previous close; closed for the day, last session Wed 30 Dec). 1 week +1.4%, 1 month +1.6%, year to date +21.3%`).join('\n');

test('the fact checker runs on a brief whose data is too large for one call', async () => {
  const content = { ...EDITION_TEXT, india: ['Instrument7 rose 0.8%.', 'Breadth was weak.'] };
  const prompts = [];
  const review = async (prompt) => {
    prompts.push(prompt);
    return JSON.stringify({ edits: prompt.includes('Fact checker') ? [{ passage: 'p3', find: 'rose 0.8%', replace: 'fell 0.8%', reason: 'data shows a fall' }] : [] });
  };
  const { content: edited, report } = await runEditorDesk({ review, layout: 'edition', content, marketText: MORNING_DATA, board: BOARD, edition: { label: 'Morning brief' }, sleep: noSleep });
  const fact = prompts.filter((p) => p.includes('Fact checker'));
  assert.equal(report.editors[0].status, 'ok');
  assert.ok(fact.length >= 1 && fact.every((p) => p.length < 20_000));
  assert.ok(fact[0].includes('Instrument7: 1007.25') && !fact[0].includes('Instrument8:'));
  assert.match(fact[0], /left out/);
  assert.equal(edited.india[0], 'Instrument7 fell 0.8%.');
});

test('passages that mention too much data for one call are split between calls, and all are checked', async () => {
  const mentions = (from) => `${Array.from({ length: 55 }, (_, i) => `Instrument${from + i}`).join(', ')} fell.`;
  const content = { ...EDITION_TEXT, india: [mentions(0), mentions(55)], global: [mentions(100)] };
  const checked = new Set();
  const review = async (prompt) => {
    if (prompt.includes('Fact checker')) for (const [, id] of prompt.matchAll(/^\[(p\d+)\]/gm)) checked.add(id);
    return '{"edits": []}';
  };
  const { report } = await runEditorDesk({ review, layout: 'edition', content, marketText: MORNING_DATA, board: BOARD, edition: { label: 'Morning brief' }, sleep: noSleep });
  assert.equal(report.editors[0].status, 'ok');
  assert.ok(report.editors[0].calls > 1);
  const inScope = EDITORS[0].scope('edition', collectPassages(content, 'edition')).map((p) => p.id);
  assert.deepEqual([...checked].sort(), inScope.sort());
});
