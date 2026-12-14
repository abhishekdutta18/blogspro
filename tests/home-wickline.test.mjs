/**
 * Homepage Wickline data tests: the sector heatmap shaped from Wickline's /api/heatmap?market=IN (500 NSE
 * stocks with sector, price, change and market cap), India and key global releases from /api/calendar
 * (times in seconds, actual prints filled in after release), the authenticated client, and the publisher
 * that merges both into data/wickline.json, keeping each section's last good copy when Wickline fails.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shapeHeatmap } from '../scripts/lib/home-wickline/heatmap.js';
import { shapeCalendar } from '../scripts/lib/home-wickline/calendar.js';
import { wicklineConfig, wicklineGet } from '../scripts/lib/home-wickline/client.js';
import { publishHomeWickline } from '../scripts/publish-home-wickline.js';

const NOW = Date.UTC(2026, 11, 7, 6, 0);
const SEC = (ms) => Math.floor(ms / 1000);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const row = (s, sec, c, m, over = {}) => ({ s, n: `${s} Ltd`, sec, p: 100, c, m, y1: 1, r1w: 0, r1m: 0, r3m: 0, ...over });
const HEATMAP = {
  updated: NOW - 60_000,
  market: 'IN',
  name: 'India · NSE',
  cur: 'INR',
  capCur: 'INR',
  grouping: 'sector',
  rows: [
    row('RELIANCE.NS', 'Energy', 1, 300),
    row('ONGC.NS', 'Energy', -1, 100),
    row('HDFCBANK.NS', 'Financial Services', 2, 400),
    row('ICICIBANK.NS', 'Financial Services', 0, 300),
    row('SBIN.NS', 'Financial Services', -0.5, 200),
    row('BAD.NS', 'Energy', 'x', 50), // non-numeric change: dropped
    row('NOCAP.NS', 'Energy', 1, 0), // no market cap: dropped
    row('<b>.NS', 'Technology', 1, 10, { n: '<script>alert(1)</script>' }),
  ],
};

const econ = (c, name, tOffsetMs, tier, over = {}) => ({ c, name, period: 'Nov', t: SEC(NOW + tOffsetMs), tier, actual: null, forecast: null, prior: 1.5, ...over });
const CALENDAR = {
  updated: NOW,
  econ: [
    econ('IN', 'WPI Inflation YoY', 2 * HOUR, 2, { forecast: 0.4, prior: 0.13 }),
    econ('IN', 'Exports - USD', -3 * HOUR, 2, { actual: 41.2, prior: 49.47 }),
    econ('US', 'Non Farm Payrolls', 3 * DAY, 3, { forecast: 150, prior: 119 }),
    econ('US', 'Redbook YoY', DAY, 1), // minor US release: dropped
    econ('NA', 'Inflation Rate YoY', DAY, 3), // key release, but not a market we cover: dropped
    econ('IN', 'M3 Money Supply YoY', -3 * DAY, 1), // older than a day: dropped
    econ('IN', 'Bank Loan Growth', 9 * DAY, 1), // beyond the week: dropped
    econ('IN', 'x'.repeat(200), HOUR, 2), // absurd name: dropped
    econ('IN', 'Foreign Exchange Reserves', HOUR, 1, { tbc: true, prior: 'lots' }),
  ],
  earnings: [],
};

test('shapeHeatmap groups stocks into sectors by market cap with a cap-weighted change', () => {
  const heatmap = shapeHeatmap(HEATMAP);
  assert.equal(heatmap.market, 'IN');
  assert.equal(heatmap.currency, 'INR');
  assert.equal(heatmap.updated, HEATMAP.updated);
  assert.deepEqual(heatmap.sectors.map((s) => s.name), ['Financial Services', 'Energy', 'Technology']);
  const financials = heatmap.sectors[0];
  assert.equal(financials.cap, 900);
  assert.equal(financials.count, 3);
  // (2*400 + 0*300 - 0.5*200) / 900
  assert.ok(Math.abs(financials.change - 700 / 900) < 1e-9);
  assert.deepEqual(financials.stocks.map((s) => s.symbol), ['HDFCBANK', 'ICICIBANK', 'SBIN']);
  assert.deepEqual(heatmap.breadth, { advancers: 4, decliners: 2, unchanged: 1 });
});

test('shapeHeatmap keeps the largest stocks per sector and passes names through as plain data', () => {
  const heatmap = shapeHeatmap(HEATMAP, { stocksPerSector: 1 });
  assert.deepEqual(heatmap.sectors[0].stocks.map((s) => s.symbol), ['HDFCBANK']);
  assert.equal(heatmap.sectors[0].count, 3, 'count still covers the whole sector');
  const tech = heatmap.sectors.find((s) => s.name === 'Technology');
  assert.equal(tech.stocks[0].name, '<script>alert(1)</script>', 'rendering escapes it, not the publisher');
});

test('shapeHeatmap returns null for anything that is not a heatmap', () => {
  assert.equal(shapeHeatmap(null), null);
  assert.equal(shapeHeatmap({ rows: 'nope' }), null);
  assert.equal(shapeHeatmap({ ...HEATMAP, rows: [] }), null);
  assert.equal(shapeHeatmap('<html>Sign in</html>'), null);
});

test('shapeCalendar keeps India and key global releases from yesterday to a week ahead, in ms, oldest first', () => {
  const events = shapeCalendar(CALENDAR, { now: NOW });
  assert.deepEqual(events.map((e) => e.name), ['Exports - USD', 'Foreign Exchange Reserves', 'WPI Inflation YoY', 'Non Farm Payrolls']);
  const exports = events[0];
  assert.deepEqual(exports, {
    time: NOW - 3 * HOUR, country: 'IN', name: 'Exports - USD', period: 'Nov', tier: 2,
    actual: 41.2, forecast: null, prior: 49.47, isTimeConfirmed: true,
  });
  const reserves = events[1];
  assert.equal(reserves.isTimeConfirmed, false);
  assert.equal(reserves.prior, null, 'non-numeric values are dropped, not shown');
});

test('shapeCalendar caps the list and survives a malformed feed', () => {
  const many = { econ: Array.from({ length: 80 }, (_, i) => econ('IN', `Release ${i}`, i * 60_000, 2)) };
  assert.equal(shapeCalendar(many, { now: NOW, limit: 25 }).length, 25);
  assert.deepEqual(shapeCalendar({ econ: null }, { now: NOW }), []);
  assert.deepEqual(shapeCalendar(undefined, { now: NOW }), []);
});

test('wicklineConfig needs WICKLINE_URL over https (or a private http address) and an optional token', () => {
  assert.equal(wicklineConfig({}), null);
  assert.throws(() => wicklineConfig({ WICKLINE_URL: 'http://wickline.blogspro.in' }), /https/);
  assert.throws(() => wicklineConfig({ WICKLINE_URL: 'not a url' }), /WICKLINE_URL/);
  assert.deepEqual(wicklineConfig({ WICKLINE_URL: 'https://wickline.blogspro.in/', WICKLINE_TOKEN: ' t0k ' }), {
    baseUrl: 'https://wickline.blogspro.in', token: 't0k',
  });
  assert.deepEqual(wicklineConfig({ WICKLINE_URL: 'http://10.0.0.12:8080' }), { baseUrl: 'http://10.0.0.12:8080', token: null });
});

function fakeFetch(routes, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    const route = routes[new URL(url).pathname + new URL(url).search];
    if (!route) return new Response('missing', { status: 404 });
    if (route instanceof Error) throw route;
    return route();
  };
}
const json = (body) => () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

test('wicklineGet sends the bearer token, refuses redirects to the sign-in page, and rejects HTML', async () => {
  const calls = [];
  const config = { baseUrl: 'https://w.example', token: 'secret' };
  const ok = fakeFetch({ '/api/calendar': json({ econ: [] }) }, calls);
  assert.deepEqual(await wicklineGet(config, '/api/calendar', ok), { econ: [] });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer secret');
  assert.equal(calls[0].init.redirect, 'manual');

  const login = fakeFetch({ '/api/calendar': () => new Response('', { status: 302, headers: { location: 'https://auth.example/' } }) });
  await assert.rejects(wicklineGet(config, '/api/calendar', login), /sign-in|WICKLINE_TOKEN/);
  const html = fakeFetch({ '/api/calendar': () => new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } }) });
  await assert.rejects(wicklineGet(config, '/api/calendar', html), /JSON/);
  const noToken = [];
  await wicklineGet({ baseUrl: 'https://w.example', token: null }, '/api/calendar', fakeFetch({ '/api/calendar': json({}) }, noToken));
  assert.equal(noToken[0].init.headers.Authorization, undefined);
});

const tempOut = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wickline-')), 'data', 'wickline.json');
const CONFIG = { baseUrl: 'https://w.example', token: 't' };

test('publishHomeWickline writes both sections with their fetch times', async () => {
  const out = tempOut();
  const fetchImpl = fakeFetch({ '/api/heatmap?market=IN': json(HEATMAP), '/api/calendar': json(CALENDAR) });
  const result = await publishHomeWickline({ out, config: CONFIG, fetchImpl, now: NOW });
  assert.deepEqual(result, { written: true, fresh: ['heatmap', 'calendar'], out });
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(file.generatedAt, NOW);
  assert.equal(file.heatmap.fetchedAt, NOW);
  assert.equal(file.heatmap.sectors[0].name, 'Financial Services');
  assert.equal(file.calendar.fetchedAt, NOW);
  assert.equal(file.calendar.events.length, 4);
});

test('publishHomeWickline keeps the last good section when one endpoint fails', async () => {
  const out = tempOut();
  await publishHomeWickline({ out, config: CONFIG, fetchImpl: fakeFetch({ '/api/heatmap?market=IN': json(HEATMAP), '/api/calendar': json(CALENDAR) }), now: NOW });
  const later = NOW + HOUR;
  const result = await publishHomeWickline({ out, config: CONFIG, fetchImpl: fakeFetch({ '/api/calendar': json(CALENDAR) }), now: later });
  assert.deepEqual(result.fresh, ['calendar']);
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(file.heatmap.fetchedAt, NOW, 'heatmap kept from the earlier run');
  assert.equal(file.calendar.fetchedAt, later);
});

test('publishHomeWickline leaves the file alone when nothing answers or nothing is configured', async () => {
  const out = tempOut();
  const down = fakeFetch({ '/api/heatmap?market=IN': new TypeError('fetch failed'), '/api/calendar': new TypeError('fetch failed') });
  assert.deepEqual(await publishHomeWickline({ out, config: CONFIG, fetchImpl: down, now: NOW }), { written: false, fresh: [], out });
  assert.equal(fs.existsSync(out), false);
  await assert.rejects(publishHomeWickline({ out, config: null, now: NOW }), /WICKLINE_URL/);
});
