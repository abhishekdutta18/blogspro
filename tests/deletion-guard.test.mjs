/**
 * Deletion guard tests: an editor may remove what the page says twice, and nothing it says only once.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { losesContent } from '../scripts/lib/market-edition/deletion-guard.js';
import { checkEdit, runEditorDesk } from '../scripts/lib/market-edition/editor-desk.js';

const COUNTER = 'The primary argument against the cautious stance is resilient cash market buying, with domestic institutions adding 4,120 crore. That support could limit further falls.';
const lost = (text, find, replace = '', others = []) => losesContent({ find, replace }, { text, others });

test('a sentence the page says only once cannot be deleted', () => {
  assert.match(lost('Banks fell 1.2%. Oil rose 2.1% on supply fears.', ' Oil rose 2.1% on supply fears.'), /only here/);
  assert.match(lost(COUNTER, 'That support could limit further falls.'), /only here/);
});

test('a repeated sentence can be deleted, word for word or slightly reworded, in the passage or elsewhere', () => {
  assert.equal(lost('Higher oil hurts India. Higher oil hurts India.', ' Higher oil hurts India.'), null);
  assert.equal(lost('Higher oil prices hurt Indian importers. Higher oil prices also hurt Indian importers.', ' Higher oil prices also hurt Indian importers.'), null);
  assert.equal(lost('Banks lagged. The rupee slid to 84.12 a dollar.', ' The rupee slid to 84.12 a dollar.', '', ['The rupee slid to 84.12 a dollar on Tuesday.']), null);
});

test('a similar sentence with another figure or the opposite direction is not a repeat', () => {
  assert.match(lost('The Nifty Bank index fell 1.2% today. The Nifty Bank index fell 3.4% this week.', ' The Nifty Bank index fell 3.4% this week.'), /only here/);
  assert.match(lost('Foreign investors sold Indian bank shares heavily. Domestic investors bought Indian bank shares heavily.', ' Domestic investors bought Indian bank shares heavily.'), /only here/);
});

test('a repeat an editor really found is recognised (hourly edition, December 2026)', () => {
  const near = 'The data shows that on Thursday the Nifty 50 fell 0.96% to 25,280.40 and the Sensex slipped 0.99% to 82,141.19, while the US 10-year Treasury yield held at 5.03%.';
  const find = 'The drop in Nifty aligns with the Thursday close where the Nifty 50 fell 0.96% to 25,280.40 and the Sensex fell 0.99% to 82,141.19.';
  assert.equal(lost(`Asia was mixed. ${find}`, find, '', [near]), null);
});

test('only the fact checker may delete a point made once, and only when the data lacks its figure', () => {
  const text = 'Banks lagged. The index dropped 4.30% on selling pressure.';
  const edit = { passage: 'p1', find: ' The index dropped 4.30% on selling pressure.', replace: '' };
  const verdict = (marketText, mayTurn) => checkEdit(edit, { passage: { id: 'p1', text }, sources: [], marketText, mayTurn });
  assert.deepEqual(verdict('Nifty Bank 54,100 -0.31%', true), { ok: true });
  assert.match(verdict('Nifty Bank 54,100 -4.30%', true).reason, /only here/, 'the data supports it');
  assert.match(verdict('Nifty Bank 54,100 -0.31%', false).reason, /only here/, 'other editors never see the data');
  assert.match(verdict('', true).reason, /only here/, 'no data proves nothing');
});

test('a passage is never emptied, even when its text is repeated elsewhere', () => {
  assert.match(lost('Oil hurts India.', 'Oil hurts India.', '', ['Oil hurts India.']), /empty/);
  assert.match(lost(COUNTER, COUNTER, ' '), /empty/);
});

test('swapping whole sentences for a short phrase counts as deleting them; tightening does not', () => {
  assert.match(lost(COUNTER, COUNTER, 'We stay cautious.'), /drops/);
  assert.equal(lost(COUNTER, 'That support could limit further falls.', 'That could limit further falls.'), null);
  assert.equal(lost('The Nifty fell 0.6% as banks lagged.', 'fell 0.6%', 'fell 0.8%'), null);
});

test('a passage cannot be swapped for one of its own sentences', () => {
  const [first, second] = [COUNTER.slice(0, COUNTER.indexOf(' That support')), 'That support could limit further falls.'];
  const padded = `${second.slice(0, -1)} and may draw patient long-term investors back into the largest private banks.`;
  assert.match(lost(`${first} ${padded}`, `${first} ${padded}`, padded), /drops/);
  assert.match(lost(COUNTER, COUNTER, first), /drops/);
});

test('words one kept sentence uses do not vouch for another that was dropped', () => {
  const text = 'The Nifty Bank index fell 1.2% today. The Nifty Bank index fell 3.4% this week.';
  assert.match(lost(text, text, 'The Nifty Bank index fell 1.2% today.'), /drops/);
  assert.equal(lost(text, text, 'The Nifty Bank index fell 1.2% today and 3.4% this week.'), null, 'merging keeps both');
});

test('a sentence cannot be swapped for a different one of similar length', () => {
  assert.match(lost('Banks lagged. Cheaper crude would help Indian importers.', 'Cheaper crude would help Indian importers.', 'We stay cautious until breadth improves.'), /drops/);
});

test('leaving off the full stop or starting mid-sentence does not hide a dropped sentence', () => {
  const swap = 'We stay cautious until breadth improves.';
  assert.match(lost(COUNTER, 'That support could limit further falls', swap.slice(0, -1)), /drops/);
  assert.match(lost(COUNTER, 'adding 4,120 crore. That support could limit further falls.', 'adding 4,120 crore. We stay cautious.'), /drops/);
});

test('a duplicate may be dropped while its twin is rewritten', () => {
  const text = 'Higher oil prices hurt Indian importers. Higher oil prices also hurt Indian importers.';
  assert.equal(lost(text, text, 'Higher oil prices hurt Indian importers.'), null);
});

test('correcting a figure and its direction in a short sentence is not a deletion', () => {
  const edit = { passage: 'p1', find: 'Oil rose 2.1%.', replace: 'Oil fell 1.9%.' };
  const marketText = 'Brent crude 71.20 -1.9%\nGold 2,650 +2.1%';
  assert.equal(losesContent(edit, { text: 'Banks lagged. Oil rose 2.1%.', data: marketText }), null);
});

test('one unsupported figure does not let the fact checker delete the sentences around it', () => {
  const text = 'Banks lagged. The index dropped 4.30% on selling pressure. Cheaper crude would help importers.';
  const find = ' The index dropped 4.30% on selling pressure. Cheaper crude would help importers.';
  assert.match(losesContent({ find, replace: '' }, { text, data: 'Nifty Bank 54,100 -0.31%' }), /only here/);
});

test('the desk keeps the counter-argument an editor tries to delete, and reports why', async () => {
  const content = { title: 'Nifty slips', summary: 'Shares fell.', india: [], global: [], macro: [], news: [], view: { thesis: ['We stay cautious on Indian shares.', COUNTER], sectors: [], risks: [], watch: [] } };
  const review = async (prompt) => {
    const id = prompt.includes('Consistency editor') && prompt.match(/\[(p\d+)\] The primary argument/)?.[1];
    return JSON.stringify({ edits: id ? [{ passage: id, find: COUNTER, replace: '', reason: 'Removes contradictory argument to maintain cautious stance' }] : [] });
  };
  const board = { takes: [], consensus: { stance: 'cautious', agreement: 'aligned', voters: 1 } };
  const { content: edited, report } = await runEditorDesk({ review, layout: 'edition', content, marketText: '', board, edition: { label: 'Close' }, sleep: async () => {} });
  assert.deepEqual(edited.view.thesis, content.view.thesis);
  assert.equal(report.applied, 0);
  assert.match(report.rejected[0].reason, /empty/);
});
