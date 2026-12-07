/**
 * Tests for the homepage Wickline loader (frontend/src/lib/wickline.js). /data/wickline.json is network data,
 * so malformed sectors, stocks and releases are dropped, and the calendar falls back to Forex Factory when
 * Wickline's copy is missing, empty or stale.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWickline, toneOf, pickCalendar, formatReleaseValue, WICKLINE_CALENDAR_MAX_AGE_MS } from '../frontend/src/lib/wickline.js';

const NOW = Date.UTC(2026, 11, 7, 6, 0);
const stock = (over = {}) => ({ symbol: 'HDFCBANK', name: 'HDFC Bank Limited', price: 862.1, change: 0.5, cap: 13e12, ...over });
const sector = (over = {}) => ({ name: 'Financial Services', cap: 9e13, change: 0.78, count: 91, stocks: [stock()], ...over });
const release = (over = {}) => ({
  time: NOW + 3_600_000, country: 'IN', name: 'WPI Inflation YoY', period: 'Nov', tier: 2,
  actual: null, forecast: 0.4, prior: 0.13, isTimeConfirmed: true, ...over,
});
const file = (over = {}) => ({
  generatedAt: NOW,
  heatmap: { fetchedAt: NOW, market: 'IN', name: 'India · NSE', currency: 'INR', updated: NOW, breadth: { advancers: 300, decliners: 190, unchanged: 10 }, sectors: [sector()] },
  calendar: { fetchedAt: NOW, events: [release()] },
  ...over,
});

test('parseWickline keeps a valid heatmap and calendar', () => {
  const data = parseWickline(file());
  assert.equal(data.heatmap.sectors[0].name, 'Financial Services');
  assert.equal(data.heatmap.sectors[0].stocks[0].symbol, 'HDFCBANK');
  assert.deepEqual(data.heatmap.breadth, { advancers: 300, decliners: 190, unchanged: 10 });
  assert.equal(data.calendar.events[0].name, 'WPI Inflation YoY');
});

test('parseWickline drops implausible sectors, stocks and releases', () => {
  const data = parseWickline(file({
    heatmap: {
      fetchedAt: NOW, currency: 'INR',
      sectors: [
        sector({ stocks: [stock(), stock({ symbol: 'bad symbol!' }), stock({ change: 400 }), stock({ cap: -1 })] }),
        sector({ name: '', cap: 1 }),
        sector({ name: 'Energy', change: Number.NaN }),
        sector({ name: 'Utilities', cap: 0 }),
      ],
    },
    calendar: { fetchedAt: NOW, events: [release(), release({ country: 'India' }), release({ time: 'soon' }), release({ tier: 9 }), release({ forecast: '0.4%' })] },
  }));
  assert.deepEqual(data.heatmap.sectors.map((s) => s.name), ['Financial Services']);
  assert.deepEqual(data.heatmap.sectors[0].stocks.map((s) => s.symbol), ['HDFCBANK']);
  assert.equal(data.heatmap.breadth, null, 'missing breadth is null, not zeros');
  assert.equal(data.calendar.events.length, 2, 'a bad country, time or tier drops the release');
  assert.equal(data.calendar.events[1].forecast, null, 'a non-numeric value becomes a missing value');
});

test('parseWickline returns null when nothing is usable, and one bad section does not hide the other', () => {
  assert.equal(parseWickline(null), null);
  assert.equal(parseWickline({ heatmap: { sectors: [] }, calendar: { events: [] } }), null);
  const onlyCalendar = parseWickline(file({ heatmap: { fetchedAt: NOW, sectors: 'x' } }));
  assert.equal(onlyCalendar.heatmap, null);
  assert.equal(onlyCalendar.calendar.events.length, 1);
});

test('toneOf buckets a change so colour intensity follows the size of the move', () => {
  assert.equal(toneOf(0.04), 'flat');
  assert.equal(toneOf(-0.04), 'flat');
  assert.equal(toneOf(0.6), 'up-1');
  assert.equal(toneOf(1.4), 'up-2');
  assert.equal(toneOf(3.2), 'up-3');
  assert.equal(toneOf(-0.6), 'down-1');
  assert.equal(toneOf(-1.4), 'down-2');
  assert.equal(toneOf(-5), 'down-3');
});

test('pickCalendar prefers a fresh Wickline calendar and maps both feeds to one row shape', () => {
  const wickline = { fetchedAt: NOW, events: [release({ actual: 0.52 })] };
  const forexFactory = { fetchedAt: NOW, events: [{ title: 'CPI m/m', country: 'USD', time: NOW, forecast: '0.3%', previous: '0.4%' }] };
  const picked = pickCalendar({ wickline, forexFactory, now: NOW });
  assert.equal(picked.source, 'wickline');
  assert.deepEqual(picked.rows[0], {
    time: NOW + 3_600_000, country: 'IN', title: 'WPI Inflation YoY', period: 'Nov', isKey: false, isTimeConfirmed: true,
    actual: '0.52', forecast: '0.4', previous: '0.13',
  });

  const stale = pickCalendar({ wickline: { ...wickline, fetchedAt: NOW - WICKLINE_CALENDAR_MAX_AGE_MS - 1 }, forexFactory, now: NOW });
  assert.equal(stale.source, 'forexfactory');
  assert.deepEqual(stale.rows[0], {
    time: NOW, country: 'USD', title: 'CPI m/m', period: '', isKey: true, isTimeConfirmed: true, actual: '—', forecast: '0.3%', previous: '0.4%',
  });
  assert.equal(pickCalendar({ wickline: { fetchedAt: NOW, events: [] }, forexFactory, now: NOW }).source, 'forexfactory');
  assert.equal(pickCalendar({ wickline: null, forexFactory: null, now: NOW }), null);
});

test('formatReleaseValue shows a dash for a missing print and trims long decimals', () => {
  assert.equal(formatReleaseValue(null), '—');
  assert.equal(formatReleaseValue(49.4712), '49.47');
  assert.equal(formatReleaseValue(-0.5), '-0.5');
  assert.equal(formatReleaseValue(150000), '1,50,000', 'Indian digit grouping, like the rest of the page');
});
