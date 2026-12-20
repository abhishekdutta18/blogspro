/**
 * Intraday chart points between sessions: when Yahoo's one-day window holds no bars (FX pairs after the day
 * rolls), the publisher draws the latest session found in the five-day window instead of an empty chart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { latestSessionBars, FIVE_DAY_BARS } from '../scripts/lib/market-edition/home-markets.js';
import { publishHomeMarkets } from '../scripts/publish-home-markets.js';

const at = (iso, close) => ({ t: Date.parse(iso), open: close, high: close, low: close, close });

test('latestSessionBars keeps only the newest day that has at least two bars', () => {
  const bars = [at('2026-12-14T10:00:00Z', 90), at('2026-12-15T09:00:00Z', 91), at('2026-12-15T09:05:00Z', 92), at('2026-12-16T00:00:00Z', 93)];
  assert.deepEqual(latestSessionBars(bars).map((b) => b.close), [91, 92], 'a single bar is not a session');
  assert.deepEqual(latestSessionBars([]), []);
});

test('the publisher gives an instrument with an empty one-day window the latest five-day session as points', async () => {
  const chart = (stamps) => ({
    chart: { result: [{
      meta: { regularMarketPrice: 92, chartPreviousClose: 91, previousClose: 91, regularMarketTime: Date.parse('2026-12-15T12:00:00Z') / 1000 },
      timestamp: stamps.map((s) => Date.parse(s) / 1000),
      indicators: { quote: [{ open: stamps.map(() => 92), high: stamps.map(() => 92), low: stamps.map(() => 92), close: stamps.map(() => 92) }] },
    }] },
  });
  const fetchImpl = async (url) => {
    const u = decodeURIComponent(String(url));
    const body = u.includes(FIVE_DAY_BARS) ? chart(['2026-12-15T09:00:00Z', '2026-12-15T09:05:00Z'])
      : u.includes('interval=1d') ? chart(['2026-12-14T00:00:00Z', '2026-12-15T00:00:00Z'])
        : chart([]);
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'markets-')), 'markets.json');
  await publishHomeMarkets({ out, fetchImpl, now: Date.parse('2026-12-16T01:00:00Z') });
  const usdinr = JSON.parse(fs.readFileSync(out, 'utf8')).items.find((i) => i.symbol === 'USDINR');
  assert.equal(usdinr.points.length, 2);
});
