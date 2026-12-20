/**
 * The morning edition in its starter layout: published from data alone when the writer fails, and handed back to
 * the standard morning edition (null) when too few instruments have history.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateMarketEdition } from '../scripts/lib/market-edition/index.js';
import { generateStarterEdition } from '../scripts/lib/market-edition/starter-edition.js';
import { getEdition } from '../scripts/lib/market-edition/editions.js';

const DAY = 86_400_000;
const NOW = new Date(Date.UTC(2026, 11, 18, 2, 30));
const MORNING = getEdition('morning');
const RSS = `<item><title>Markets rally as oil eases</title><link>https://n.example/1</link><pubDate>${new Date().toUTCString()}</pubDate></item>`;

// Yahoo answers every symbol with 30 daily closes ending yesterday; every other feed is refused.
const fetchWithHistory = async (url) => {
  if (url.includes('finance.yahoo.com')) {
    const timestamp = Array.from({ length: 30 }, (_, i) => Math.floor((NOW.getTime() - (30 - i) * DAY) / 1000));
    const close = timestamp.map((_, i) => 100 + i);
    const result = { meta: { regularMarketPrice: 129, chartPreviousClose: 128, currency: 'USD' }, timestamp, indicators: { quote: [{ close }] } };
    return { ok: true, json: async () => ({ chart: { result: [result] } }) };
  }
  if (url.includes('rss') || url.includes('news')) return { ok: true, text: async () => RSS };
  return { ok: false, status: 503 };
};
const refuseAll = async () => ({ ok: false, status: 503 });
// No browser in tests: the aggregator pages come back empty, so those countries are simply left out.
const noPages = async () => '<html></html>';
const brokenWriter = async () => { throw new Error('FLEET_EXHAUSTION_PERMANENT'); };

test('the morning edition asks for the starter layout', () => {
  assert.equal(MORNING.layout, 'starter');
});

test('too few instruments with history hands back to the standard morning edition (null)', async () => {
  const result = await generateStarterEdition({
    askAI: brokenWriter, env: {}, now: NOW, edition: MORNING, timeLabel: '18 Dec 2026, 08:00 IST', fetchImpl: refuseAll, render: noPages,
  });
  assert.equal(result, null);
});

test('a failed writer still publishes the starter from the data alone', async () => {
  const result = await generateMarketEdition({ askAI: brokenWriter, env: {}, now: NOW, editionId: 'morning', fetchImpl: fetchWithHistory, render: noPages });
  assert.equal(result.edition.id, 'morning');
  assert.equal(result.hasCommentary, false);
  assert.match(result.final, /Global markets/);
  assert.match(result.final, /Reading the data/);
  assert.match(result.title, /^Morning starter/);
  assert.equal(result.snapshot.text.title, result.title);
  assert.match(result.renderPage('https://blogspro.in/x.html'), /<html/i);
});
