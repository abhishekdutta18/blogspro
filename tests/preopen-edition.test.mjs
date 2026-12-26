/**
 * The pre-open layout: factual sentences written by code from the data, interpretation from the model, on top of the
 * data panel. Without a publishable note it hands back to the standard edition (null).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPreopen } from '../scripts/lib/market-edition/preopen-edition.js';
import { getEdition } from '../scripts/lib/market-edition/editions.js';
import { factBlocks } from '../scripts/lib/market-edition/preopen-sentences.js';

const NOW = new Date(Date.UTC(2026, 11, 21, 2, 30));
const FRIDAY_CLOSE = Date.UTC(2026, 11, 18, 10, 0);
const edition = getEdition('morning');
const quote = (name, price, change, changePct, extra = {}) => ({ ok: true, name, symbol: name, price, change, changePct, asOf: FRIDAY_CLOSE, exchange: 'NSE', exchangeTz: 'Asia/Kolkata', ...extra });
const markets = [
  { id: 'india', title: 'India', quotes: [quote('Nifty 50', 25728.55, -68.3, -0.27), quote('Sensex', 83654.4, 67.85, 0.08)] },
  { id: 'sectors', title: 'NSE sectors', quotes: [quote('PSU Bank', 9575.1, 290.55, 3.13), quote('Realty', 929.7, -17.35, -1.83), quote('Pharma', 31693.9, 462.4, 1.48), quote('Financials', 30212.45, null, null)] },
  { id: 'global', title: 'Global equities', quotes: [quote('S&P 500', 7301.33, 104.73, 1.46, { exchange: 'NYSE', exchangeTz: 'America/New_York', asOf: Date.UTC(2026, 11, 18, 21, 0) })] },
  { id: 'commodities', title: 'Commodities', quotes: [quote('Gold', 3632.3, -3.6, -0.1, { exchange: undefined, asOf: NOW.getTime() })] },
];
const internals = { session: '2026-12-18', breadth: { advances: 769, declines: 2028, unchanged: 24 }, futures: { FII: { net: -100089 }, DII: { net: 13169 } } };
const fpi = { reportingDate: '2026-12-18', equity: { net: 10426.67 }, debt: { net: -555.71 }, total: { net: 9975.44 } };
const events = [
  { id: 'a', kind: 'rbi', event: 'RBI monetary policy decision', date: '2026-12-21', time: '10:00 IST', at: Date.UTC(2026, 11, 21, 4, 30) },
];
const marketText = '- Nifty 50: 25,728.55 points (-0.27% vs previous close)\n- Gold: 3632.30 USD (-0.10% vs previous close; live)';

const SECTOR_CALLS = [{ name: 'PSU Bank', call: 'overweight' }, { name: 'Realty', call: 'underweight' }, { name: 'Pharma', call: 'neutral' }];
const headlines = [
  { title: 'Rupee steadies', source: 'Mint', link: 'https://example.com/a', summary: 'The rupee held.' },
  { title: 'Steel duty proposed', source: 'Mint', link: 'https://example.com/b', summary: 'A duty on steel imports is proposed.' },
];
const STORIES = [{ id: '1', analysis: 'Importers of machinery can price orders with more certainty.' }, { id: '2', analysis: 'A duty would shield domestic steel makers from cheaper imports.' }];
const note = (extra = {}) => JSON.stringify({ sectors: SECTOR_CALLS, stories: STORIES, ...extra });
const PERSONA = JSON.stringify({ stance: 'neutral', conviction: 3, points: ['Breadth is narrow.', 'The S&P 500 jumped 9.99% overnight.'] });
/** An askAI that answers the board's persona calls itself and records the writer's prompts. */
const writer = (...replies) => writerWith(() => '{"wrong":[]}', ...replies);
/** The same, with `check` answering the fact check. */
const writerWith = (check, ...replies) => {
  const prompts = [];
  const checks = [];
  const askAI = async (prompt) => {
    if (/^You are the /.test(prompt)) return PERSONA;
    if (/^You are fact-checking/.test(prompt)) { checks.push(prompt); return check(prompt, checks.length); }
    prompts.push(prompt);
    return replies[Math.min(prompts.length - 1, replies.length - 1)] ?? note();
  };
  return { prompts, checks, askAI };
};
const args = (askAI) => ({ askAI, env: {}, now: NOW, edition, timeLabel: '21 Dec 2026, 08:00 IST', markets, histories: [], headlines, internals, fpi, marketText, events });
const build = (...replies) => buildPreopen(args(writer(...replies).askAI));

test('code writes the moves, levels, flows and dates', async () => {
  const { final: body } = await build(note());
  assert.match(body, /On Fri 18 Dec, the Nifty 50 fell 0\.27% to 25,728\.55 and the Sensex rose 0\.08% to 83,654\.40\./);
  assert.match(body, /769 advances to 2,028 declines/);
  assert.match(body, /FIIs were net short 1,00,089 contracts and DIIs were net long 13,169 contracts/);
  assert.match(body, /net buyers of ₹10,426\.67 crore of equity and net sellers of ₹555\.71 crore of debt; across all investment they were net buyers of ₹9,975\.44 crore/);
  assert.match(body, /In live trading, gold is down 0\.10% at \$3,632\.30 an ounce\./);
  assert.match(body, /RBI monetary policy decision \(Today 10:00 IST\)/);
});

test('a sector without a change is left out of the tally and given no direction', () => {
  const sectors = factBlocks({ markets, internals: null, fpi: null, events: [], now: NOW.getTime() }).find((b) => b.key === 'sectors');
  assert.match(sectors.facts, /Of the 3 NSE sector indices with a reading, 2 rose and 1 fell/);
  assert.doesNotMatch(sectors.facts, /Financials/);
});

test('the reading worked out by code follows the facts in the same paragraph', async () => {
  const { final: body } = await build(note());
  assert.match(body, /net buyers of ₹9,975\.44 crore\. Foreign investors bought shares while net short index futures, so the two positions partly offset each other\./);
});

test('the view lists the evidence on both sides and what would change it', async () => {
  const { final: body } = await build(note());
  assert.match(body, /Against the market: 2\.6 stocks fell for each one that rose and foreign investors are net short index futures\./);
  assert.match(body, /In its favour: foreign investors were net buyers of shares and the S&amp;P 500 closed higher\./);
  assert.match(body, /A more positive view would need to see more stocks rise than fall and foreign investors cut their index futures short position\./);
});

test('watch items carry the level to check against', async () => {
  const { final: body } = await build(note());
  assert.match(body, /Nifty 50 against its last close of 25,728\.55: the US lead points up/);
  assert.match(body, /769 to 2,028 last session/);
});

test('a sector call is explained by its gap to the index, and one that contradicts it is asked for again', async () => {
  const good = await build(note());
  assert.match(good.final, /Moved \+3\.13%, 3\.40 percentage points better than the Nifty 50/);
  const { prompts, askAI } = writer(note({ sectors: [{ name: 'PSU Bank', call: 'underweight' }, ...SECTOR_CALLS.slice(1)] }), note());
  const result = await buildPreopen(args(askAI));
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /goes against the data/);
  assert.match(result.final, /call overweight/);
});

test('an unknown sector is never printed', async () => {
  const result = await build(note({ sectors: [...SECTOR_CALLS, { name: 'Nifty Cement', call: 'neutral' }] }));
  assert.doesNotMatch(result.final, /Cement/);
});

test('model text with a figure or a stock phrase is dropped and asked for again', async () => {
  const bad = note({ stories: [{ id: '1', analysis: 'It sets the tone near 25,800.' }, STORIES[1]] });
  const { prompts, askAI } = writer(bad, note());
  const result = await buildPreopen(args(askAI));
  assert.equal(prompts.length, 2);
  assert.doesNotMatch(result.final, /sets the tone/);
});

test('stories are linked, and one that is not in the list is ignored', async () => {
  const result = await build(note({ stories: [...STORIES, { id: '9', analysis: 'No such story.' }] }));
  assert.match(result.final, /href="https:\/\/example\.com\/a"/);
  assert.doesNotMatch(result.final, /No such story/);
  assert.ok(result.wordCount <= 2000);
});

const flag = (needle) => (prompt) => JSON.stringify({ wrong: [...prompt.matchAll(/^(\d+)\. (.*)$/gm)]
  .filter((m) => m[2].includes(needle)).map((m) => ({ n: Number(m[1]), why: 'The facts say the opposite.' })) });

test('a story the fact check rejects is replaced by the next attempt', async () => {
  const wrong = note({ stories: [{ id: '1', analysis: 'Steel makers sink further.' }, STORIES[1]] });
  const { prompts, askAI } = writerWith(flag('sink'), wrong, note());
  const result = await buildPreopen(args(askAI));
  assert.match(prompts[1], /The facts say the opposite\./);
  assert.doesNotMatch(result.final + result.title, /sink/);
  assert.match(result.final, /Importers of machinery/);
});

test('a fact check that cannot run leaves the rule-checked text in place', async () => {
  const { askAI } = writerWith(() => { throw new Error('quota'); }, note());
  assert.match((await buildPreopen(args(askAI))).final, /shield domestic steel makers/);
});

test('without any model the note still stands on its data', async () => {
  const result = await buildPreopen(args(async () => { throw new Error('boom'); }));
  assert.match(result.title, /^Nifty 50 down 0\.27% at its last close; US higher$/);
  assert.match(result.final, /Against the market:/);
  assert.match(result.final, /<h2>What to watch<\/h2>/);
});

test('without an Indian close there is no note (null)', async () => {
  assert.equal(await buildPreopen({ ...args(writer(note()).askAI), markets: markets.slice(1) }), null);
});

test('the board keeps every vote and loses its figures', async () => {
  const result = await build(note());
  assert.doesNotMatch(result.final, /9\.99/);
  assert.match(result.final, /Breadth is narrow\./);
  assert.equal(result.snapshot.board.takes.length, 3);
  assert.equal(result.stance, 'neutral');
});

test('the layout is off for the morning edition until it is switched on', () => {
  assert.equal(edition.layout, undefined);
});
