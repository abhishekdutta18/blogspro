/** Yahoo can fall back to an earlier session's quote (NSE sectors, 24 Dec 2026: Wednesday's closes after Thursday's). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marketStatus, isBehindSession } from '../scripts/lib/market-edition/market-data.js';
import { withoutStaleMoves } from '../scripts/lib/market-edition/preopen-edition.js';
import { factBlocks } from '../scripts/lib/market-edition/preopen-sentences.js';

const NOW = Date.UTC(2026, 11, 24, 20, 30); // Fri 25 Dec 02:00 IST, NSE closed for Christmas
const WED = Date.UTC(2026, 11, 23, 10, 0);
const THU = Date.UTC(2026, 11, 24, 10, 11);
const nse = (name, asOf, changePct) => ({ ok: true, name, price: 100, change: changePct, changePct, asOf, exchange: 'NSE', exchangeTz: 'Asia/Kolkata' });

test('a quote behind the last session is labelled with its own day', () => {
  assert.match(marketStatus(nse('Auto', WED, 1), NOW), /Wed 23 Dec/);
  assert.doesNotMatch(marketStatus(nse('Auto', WED, 1), NOW), /last session/);
  assert.equal(marketStatus(nse('Nifty 50', THU, -1), NOW), 'closed today for Christmas, last session Thu 24 Dec');
});

test('only a quote with an exchange can be behind its session', () => {
  assert.equal(isBehindSession(nse('Auto', WED, 1), NOW), true);
  assert.equal(isBehindSession(nse('Nifty 50', THU, 1), NOW), false);
  assert.equal(isBehindSession({ ...nse('Gold', WED, 1), exchange: undefined }, NOW), false);
});

test('a day-old quote in an open market says so', () => {
  const open = Date.UTC(2026, 11, 24, 5, 0);
  assert.equal(marketStatus(nse('Auto', WED, 1), open), 'in session, quote from Wed 23 Dec');
  assert.equal(marketStatus(nse('Auto', Date.UTC(2026, 11, 24, 3, 50), 1), open + 3_600_000), 'in session, quote delayed');
});

test('the note does not compare a stale move with the last session, and says the sectors are missing', () => {
  const markets = withoutStaleMoves([
    { id: 'india', quotes: [nse('Nifty 50', THU, -0.96), nse('India VIX', WED, -2.3)] },
    { id: 'sectors', quotes: [nse('Auto', WED, 0.97), nse('Pharma', WED, 0.6)] },
  ], NOW);
  const blocks = factBlocks({ markets, internals: null, fpi: null, events: [], now: NOW });
  const close = blocks.find((b) => b.key === 'close');
  assert.match(close.facts, /On Thu 24 Dec, the Nifty 50 fell 0\.96%/);
  assert.match(close.facts, /On Wed 23 Dec, India VIX stood at 100\.00/);
  assert.equal(close.reading, '');
  const sectors = blocks.find((b) => b.key === 'sectors');
  assert.equal(sectors.facts, 'The data feed has no NSE sector moves for the last session yet.');
  assert.equal(sectors.reading, '');
});
