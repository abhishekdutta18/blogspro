/**
 * The code check of quoted prices, moves and directions against the market data, before the AI editors read the text.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkContent, checkText } from '../scripts/lib/market-edition/quote-check.js';
import { runEditorDesk } from '../scripts/lib/market-edition/editor-desk.js';

const quote = (name, price, changePct, extra = {}) => ({ ok: true, name, price, changePct, ...extra });
const QUOTES = Object.freeze([
  quote('Nifty 50', 25078.65, -0.776, { currency: 'INR', dayHigh: 25496.3, trend: { week: 1.21, month: -2.4, ytd: 3.3, average50: 24894.37 } }),
  quote('Brent crude', 85.06, -2.431),
  quote('DAX', 26585.06, 0.345),
  quote('Euro Stoxx 50', 6314.08, 0.2731),
  quote('S&P 500', 7393.47, 0.0009),
  quote('S&P 500 futures', 7458, 0.0402),
  quote('HDFC Bank', 831.8, -2.227),
  quote('HDFC Bank ADR', 27.33, -2.043),
  quote('Financials', 27855.5, -1.464),
  quote('Metal', 11060.25, -2.239),
  quote('Energy', 35647, -1.149),
  quote('USD/INR', 93.675, 0.1154),
  quote('India 10Y', 7.2543, null, { kind: 'yield', changeBp: -2.6 }),
  { ok: false, name: 'Kospi' },
]);
const check = (text) => checkText(text, QUOTES);
const fixed = (text) => check(text).text;
const untouched = (text) => assert.deepEqual(check(text), { text, fixes: [], unresolved: [] });

test('a direction the data contradicts is corrected when the size of the move matches', () => {
  assert.equal(fixed('The Nifty 50 rose 0.78% to close at 25078.65.'), 'The Nifty 50 fell 0.78% to close at 25078.65.');
  assert.equal(fixed('The Euro Stoxx 50 rose 0.27% and the DAX falling 0.35% to 26585.06.'), 'The Euro Stoxx 50 rose 0.27% and the DAX rising 0.35% to 26585.06.');
  assert.equal(fixed('The India 10-year yield rose 2.6 bp to 7.25%.'), 'The India 10-year yield fell 2.6 bp to 7.25%.');
});

test('a wrong price is corrected when the move beside it matches, in the style it was written', () => {
  assert.equal(fixed('Brent crude fell 2.43% to 88.06 USD per barrel.'), 'Brent crude fell 2.43% to 85.06 USD per barrel.');
  assert.equal(fixed('Nifty fell 0.8% to ₹25,978.'), 'Nifty fell 0.8% to ₹25,079.');
});

test('a wrong move is corrected when the price beside it matches', () => {
  assert.equal(fixed('Brent crude fell 4.10% to 85.06.'), 'Brent crude fell 2.43% to 85.06.');
  assert.equal(fixed('Brent crude rose 4.1% to 85.06.'), 'Brent crude fell 2.4% to 85.06.');
});

test('a price stated before its move is checked the same way', () => {
  assert.equal(fixed('The Nifty 50 closed at 25,078.65 points, up 0.78% from the previous close.'), 'The Nifty 50 closed at 25,078.65 points, down 0.78% from the previous close.');
  assert.equal(fixed('Brent crude settled at 88.06 USD per barrel, down 2.43%, while the DAX stands at 26585.06 points up 0.35%.'), 'Brent crude settled at 85.06 USD per barrel, down 2.43%, while the DAX stands at 26585.06 points up 0.35%.');
  untouched('The Nifty 50 closed at 25,078.65 points, down 0.78%, and Metal at 11,060.25, falling 2.24%.');
  untouched('The Nifty 50 closed at 25,078.65 points as midcaps fell 1.90%.');
});

test('when neither figure matches, the text is left alone and reported', () => {
  const text = 'The DAX rose 1.90% to 27,100.';
  const result = check(text);
  assert.equal(result.text, text);
  assert.equal(result.unresolved.length, 1);
  assert.match(result.unresolved[0].data, /DAX.*26585\.06.*\+0\.34%/);
  assert.equal(check('Metal fell 5.10% on the day.').unresolved.length, 1);
  assert.equal(check('The S&P 500 trades flat at 7193.47.').unresolved.length, 1);
});

test('correct sentences are left alone, rounded or not', () => {
  untouched('The Nifty 50 fell 0.78% to close at 25078.65, dragged down by lenders.');
  untouched('Financials falling 1.46% and Metal dropping 2.2%, while USD/INR rose 0.12% to ₹93.68 per USD.');
  untouched('HDFC Bank ADR falling 2.04% to 27.33 USD. The S&P 500 trades flat at 7393.47.');
  untouched('The India 10-year yield fell 2.6 bp to 7.25% on the CCIL curve.');
});

test('figures for another period, level, unit or subject are not mistaken for errors', () => {
  untouched('The Nifty 50 rose 1.21% over the week.');
  untouched('The Nifty 50 rose 1.2% to a firmer footing.');
  untouched('Brent crude fell 2.43% to ₹7,968 a barrel.');
  untouched('HDFC Bank profit rose 11.2% on higher fees.');
  untouched('The Nifty 50, dragged by HDFC Bank, fell 0.78%.');
  untouched('Nifty Midcap 100 fell 0.95% and Adani Energy rose 3.10%.');
  untouched('Nifty 50 and Financials fell 0.78% and 1.46%.');
  untouched('Kospi fell 4.00% to 5000.');
});

test("one session's move is not corrected to the week's in the weekly review", () => { // 27 Nov 2026
  const closes = [25800.6, 25349.65, 25819.25, 25884.95, 25607.2].map((close) => ({ close }));
  const weekly = [quote('Nifty 50', 25607.2, -0.75, { points: closes })];
  const isLeftAlone = (text) => assert.deepEqual(checkText(text, weekly), { text, fixes: [], unresolved: [] });
  isLeftAlone('The Nifty 50 slipped 0.82% to 25,607.20 points.'); // against 25,819.25
  isLeftAlone('The Nifty 50 rose 1.85% to 25,819.25 on Wednesday.');
  isLeftAlone('The Nifty 50 rose 1.85% to 25,822.10 on Wednesday.'); // Wednesday's close as another source gives it
  assert.equal(checkText('The Nifty 50 fell 3.70% to 25,607.20.', weekly).text, 'The Nifty 50 fell 0.75% to 25,607.20.');
});

test('an instrument that only qualifies the subject is not given its figures', () => {
  untouched('The IT sector, a key component of the Nifty 50, rose 1.12% to 32207.55 INR.');
  untouched('Lenders, anchored by a rise in HDFC Bank, also held up, gaining 0.60%.');
});

test('conditional sentences are not checked', () => {
  untouched('If the Nifty 50 rises 0.78%, we would turn positive.');
  untouched('Brent crude could climb 5.00% to 90.');
});

const CONTENT = Object.freeze({
  title: 'Nifty slips', summary: 'Brent crude fell 2.43% to 88.06.', india: ['The Nifty 50 rose 0.78%.'], global: ['The DAX rose 1.90% to 27,100.'], macro: [],
  news: [{ title: 'Oil', analysis: 'Brent crude fell 2.43% to 88.06.' }],
  view: { thesis: [], sectors: [{ name: 'Metal', reason: 'Metal rose 2.24%.', invalidation: 'Metal rose 2.24%.' }], risks: [], watch: [] },
});
const MARKETS = [{ id: 'all', quotes: QUOTES }];

test('checkContent corrects a copy of the brief and skips news stories and invalidations', () => {
  const before = structuredClone(CONTENT);
  const { content, report } = checkContent({ content: CONTENT, layout: 'edition', markets: MARKETS });
  assert.deepEqual(CONTENT, before);
  assert.equal(content.summary, 'Brent crude fell 2.43% to 85.06.');
  assert.equal(content.india[0], 'The Nifty 50 fell 0.78%.');
  assert.equal(content.view.sectors[0].reason, 'Metal fell 2.24%.');
  assert.deepEqual(content.news, CONTENT.news);
  assert.equal(content.view.sectors[0].invalidation, CONTENT.view.sectors[0].invalidation);
  assert.equal(report.fixes.length, 3);
  assert.equal(report.unresolved.length, 1);
});

test('what code could not settle is handed to the fact checker only', async () => {
  const { content, report } = checkContent({ content: CONTENT, layout: 'edition', markets: MARKETS });
  const prompts = [];
  await runEditorDesk({ review: async (p) => { prompts.push(p); return '{"edits":[]}'; }, layout: 'edition', content, marketText: 'DAX 26585.06', findings: report.unresolved, sleep: async () => {} });
  const flagged = prompts.filter((p) => p.includes('rose 1.90% to 27,100" but the data has DAX'));
  assert.equal(flagged.length, 1);
  assert.match(flagged[0], /You are the Fact checker/);
});
