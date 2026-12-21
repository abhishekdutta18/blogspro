/**
 * The morning starter's writer stage: allowlisted headings, figures must come from the data, causes must cite a
 * headline, style tells are repaired or rewritten once, and a note too thin to publish comes back as null.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeStarter, parseStarter, unsupportedNumbers, checkParagraph, SECTION_HEADINGS } from '../scripts/lib/market-edition/starter-writer.js';

const DATA = 'S&P 500 7,173.04 +2.85%. Nifty 50 25,819.25 -0.30%. Brent 74.20 +1.76%. US 10-year 4.35 +8 bp.';
const HEADLINES = [
  { title: 'Fed holds rates and signals two cuts next year', source: 'Reuters', summary: '' },
  { title: 'OPEC+ extends output cuts', source: 'Mint', summary: '' },
];
const ctx = { dateLabel: 'Friday, 18 December 2026', dataText: DATA, readings: [], headlines: HEADLINES };
const para = (text, sources = []) => ({ text, sources });
const reply = (sections, extra = {}) => JSON.stringify({ title: 'Wall Street rallies into the Indian open', summary: 'Two sentences.', sections, ...extra });
const good = [
  { heading: 'What moved', paragraphs: [para('The S&P 500 closed at 7,173.04, up 2.85%. The Nifty 50 slipped 0.30% to 25,819.25.')] },
  { heading: 'What drove it', paragraphs: [para('The Fed held rates and signalled cuts next year, which supported US equities.', [1])] },
  { heading: 'Commodities', paragraphs: [para('Brent rose 1.76% to 74.20 after OPEC+ extended output cuts.', [2])] },
];

test('numbers: figures from the data pass, rounded forms pass, new figures are flagged', () => {
  assert.deepEqual(unsupportedNumbers('Up 2.85%, near 7,173 and 4.35%.', DATA), []);
  assert.deepEqual(unsupportedNumbers('Up 3.10% to 7,200.', DATA), [3.1, 7200]);
  assert.deepEqual(unsupportedNumbers('In 2026, over 12 months, a 52-week range.', DATA), []);
});

test('parse: unknown and repeated headings are dropped, bad source numbers are ignored', () => {
  const parsed = parseStarter(reply([
    { heading: 'What moved', paragraphs: [para('A.', [1, 9])] },
    { heading: 'What moved', paragraphs: [para('Repeat.')] },
    { heading: 'Hot takes', paragraphs: [para('No.')] },
  ]), { headlineCount: 2 });
  assert.deepEqual(parsed.sections.map((s) => s.heading), ['What moved']);
  assert.deepEqual(parsed.sections[0].paragraphs[0].sources, [1]);
  assert.ok(SECTION_HEADINGS.includes(parsed.sections[0].heading));
});

test('a cause without a cited headline is rejected; with one it passes', () => {
  assert.match(checkParagraph(para('Brent rose because of supply fears.'), DATA).problem, /names a cause/);
  assert.ok(checkParagraph(para('Brent rose because OPEC+ extended cuts.', [2]), DATA).ok);
});

test('a clean reply is published as written', async () => {
  const note = await writeStarter({ ...ctx, askAI: async () => reply(good) });
  assert.equal(note.sections.length, 3);
  assert.equal(note.dropped.length, 0);
});

test('an invented figure triggers one rewrite, and the corrected reply wins', async () => {
  const bad = [{ heading: 'What moved', paragraphs: [para('The S&P 500 rose 9.99%.')] }, ...good.slice(1)];
  const prompts = [];
  const note = await writeStarter({ ...ctx, askAI: async (p) => { prompts.push(p); return reply(prompts.length === 1 ? bad : good); } });
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /not in the data: 9\.99/);
  assert.equal(note.dropped.length, 0);
  assert.equal(note.sections[0].paragraphs[0].text.includes('9.99'), false);
});

test('paragraphs still failing after the rewrite are dropped, not published', async () => {
  const bad = [{ heading: 'What moved', paragraphs: [para('The S&P 500 rose 9.99%.'), para('The Nifty 50 fell 0.30%.')] }, ...good.slice(1)];
  const note = await writeStarter({ ...ctx, askAI: async () => reply(bad) });
  const texts = note.sections.flatMap((s) => s.paragraphs.map((p) => p.text));
  assert.equal(texts.some((t) => t.includes('9.99')), false);
  assert.equal(note.dropped.length, 1);
});

test('a repairable tell (em dash) is fixed in place without a second call', async () => {
  const dash = [{ heading: 'What moved', paragraphs: [para('The S&P 500 rose 2.85% \u2014 to 7,173.04.')] }, ...good.slice(1)];
  let calls = 0;
  const note = await writeStarter({ ...ctx, askAI: async () => { calls += 1; return reply(dash); } });
  assert.equal(calls, 1);
  assert.doesNotMatch(note.sections[0].paragraphs[0].text, /\u2014/);
});

test('a hype verb cannot be repaired, so it is sent back once with the phrase named', async () => {
  const hype = [{ heading: 'What moved', paragraphs: [para('The S&P 500 is skyrocketing, up 2.85% to 7,173.04.')] }, ...good.slice(1)];
  const prompts = [];
  const note = await writeStarter({ ...ctx, askAI: async (p) => { prompts.push(p); return reply(prompts.length === 1 ? hype : good); } });
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /without these phrases: "skyrocketing"/);
  assert.equal(note.dropped.length, 0);
});

test('too few surviving paragraphs, or a failing model, returns null', async () => {
  assert.equal(await writeStarter({ ...ctx, askAI: async () => reply(good.slice(0, 1)) }), null);
  assert.equal(await writeStarter({ ...ctx, askAI: async () => { throw new Error('quota'); } }), null);
  assert.equal(await writeStarter({ ...ctx, askAI: async () => 'not json' }), null);
});
