/**
 * The morning edition in its starter layout: published from data alone when the writer fails, and handed back to
 * the standard morning edition (null) when too few instruments have history.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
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

test('the starter is rolled back: the morning edition uses the standard layout', () => {
  assert.equal(MORNING.layout, undefined);
});

test('too few instruments with history hands back to the standard morning edition (null)', async () => {
  const result = await generateStarterEdition({
    askAI: brokenWriter, env: {}, now: NOW, edition: MORNING, timeLabel: '18 Dec 2026, 08:00 IST', fetchImpl: refuseAll, render: noPages,
  });
  assert.equal(result, null);
});

test('a failed writer still publishes the starter from the data alone', async () => {
  const result = await generateStarterEdition({ askAI: brokenWriter, env: {}, now: NOW, edition: MORNING, timeLabel: '18 Dec 2026, 08:00 IST', fetchImpl: fetchWithHistory, render: noPages });
  assert.equal(result.hasCommentary, false);
  assert.match(result.body, /Global markets/);
  assert.match(result.body, /Reading the data/);
  assert.match(result.title, /^Morning starter/);
  assert.equal(result.snapshot.text.title, result.title);
  assert.match(result.renderPage('https://blogspro.in/x.html'), /<html/i);
});

// Weekend: equities last closed on Friday, but currency pairs quote around the clock and end on Sunday night.
const SUNDAY_NOON = Date.UTC(2026, 11, 20, 23, 30);
const FRIDAY_CLOSE = Date.UTC(2026, 11, 18, 21, 0);
const fetchOnAWeekend = async (url) => {
  if (!url.includes('finance.yahoo.com')) return fetchWithHistory(url);
  const isCurrency = decodeURIComponent(url).includes('=X');
  const lastAt = isCurrency ? SUNDAY_NOON : FRIDAY_CLOSE;
  const timestamp = Array.from({ length: 30 }, (_, i) => Math.floor((lastAt - (29 - i) * DAY) / 1000));
  const close = timestamp.map((_, i) => 100 + i);
  const result = { meta: { regularMarketPrice: 129, chartPreviousClose: 128, currency: 'USD' }, timestamp, indicators: { quote: [{ close }] } };
  return { ok: true, json: async () => ({ chart: { result: [result] } }) };
};

test('the title dates the table by the markets\' last close, not by a currency pair that quotes on Sunday', async () => {
  const monday = new Date(Date.UTC(2026, 11, 21, 2, 30));
  const result = await generateStarterEdition({
    askAI: brokenWriter, env: {}, now: monday, edition: MORNING, timeLabel: '21 Dec 2026, 08:00 IST', fetchImpl: fetchOnAWeekend, render: noPages,
  });
  assert.match(result.title, /close of Friday, 18 December 2026$/);
});
