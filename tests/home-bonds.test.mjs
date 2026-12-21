/**
 * CCIL bond data tests: the tenorwise and ZCYC tables parsed from saved copies of the real pages, the NSS
 * curve maths, history accumulation, and the publisher keeping its last good file when CCIL fails.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseTenorwise, parseZcyc, bucketYears, nssYield, zcycCurve, isoDay, CCIL_SOURCES } from '../scripts/lib/home-bonds/ccil.js';
import { parseWorldGovBonds, parseStampDay, parseMaturity, WGB_SOURCE } from '../scripts/lib/home-bonds/worldgovbonds.js';
import { publishHomeBonds, mergeHistory, HISTORY_DAYS } from '../scripts/publish-home-bonds.js';

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const TENORWISE = fixture('ccil-tenorwise-indicative-yields.html');
const ZCYC = fixture('ccil-zcyc-parameters.html');
const WGB_RENDERED = fixture('worldgovbonds-india-rendered.html');
const WGB_UNRENDERED = fixture('worldgovbonds-india-unrendered.html');
const noBrowser = async () => { throw new Error('no browser in this test'); };

test('bucketYears turns CCIL buckets into representative maturities', () => {
  assert.deepEqual(['91D', '364D', '1Y-2Y', '9Y-10Y', '28Y-30Y', '10Y', 'odd'].map(bucketYears), [0.25, 1, 1.5, 9.5, 29, 10, null]);
});

test('parseTenorwise reads the latest G-Sec and SGS yields from the real table', () => {
  const t = parseTenorwise(TENORWISE);
  assert.equal(t.asOn, '2026-11-20');
  assert.deepEqual(t.gsec.map((r) => r.bucket), ['91D', '182D', '364D', '1Y-2Y', '4Y-5Y', '9Y-10Y', '13Y-15Y', '28Y-30Y']);
  assert.deepEqual(t.gsec.find((r) => r.bucket === '9Y-10Y'), { bucket: '9Y-10Y', years: 9.5, security: '6.94% GS 2036', yield: 7.2116 });
  assert.deepEqual(t.sgs.map((r) => [r.years, r.yield]), [[5, 7.61], [10, 7.82], [15, 7.97]]);
  assert.equal(parseTenorwise('<html>maintenance</html>'), null);
});

test('isoDay accepts both date styles CCIL serves', () => {
  assert.deepEqual([isoDay('2026-11-20 00:00:00.0'), isoDay('20-11-2026'), isoDay('20/11/2026')], ['2026-11-20', '2026-11-20', null]);
  const dmy = ZCYC.replace(/(\d{4})-(\d{2})-(\d{2}) 00:00:00\.0/g, '$3-$2-$1');
  assert.deepEqual(parseZcyc(dmy).map((r) => r.date), ['2026-11-20', '2026-11-19']);
});

test('parseZcyc reads both fits, newest first', () => {
  const rows = parseZcyc(ZCYC);
  assert.deepEqual(rows.map((r) => r.date), ['2026-11-20', '2026-11-19']);
  assert.deepEqual(rows[0].params, { b0: 8.0339, b1: -2.5862, b2: 2.4008, b3: 2.6396, t1: 13.5924, t2: 2.0055 });
  assert.deepEqual(parseZcyc('<table><tr><td>2026-11-20 00:00:00.0</td><td>x</td></tr></table>'), []);
});

test('nssYield gives a curve close to the traded benchmarks', () => {
  const { params } = parseZcyc(ZCYC)[0];
  assert.ok(Math.abs(nssYield(params, 10) - 7.26) < 0.01, '10-year zero rate is ~7.26%, near the 7.21% 9-10Y par yield');
  assert.ok(nssYield(params, 0.25) < nssYield(params, 10), 'upward sloping');
  const curve = zcycCurve(params);
  assert.deepEqual(curve[0][0], 0.25);
  assert.deepEqual(curve.at(-1)[0], 40);
});

test('mergeHistory keeps one fit per date, oldest first, capped', () => {
  const fits = parseZcyc(ZCYC);
  const once = mergeHistory([], fits);
  assert.deepEqual(once.map((h) => h.date), ['2026-11-19', '2026-11-20']);
  assert.equal(once[1].y10, Math.round(nssYield(fits[0].params, 10) * 10_000) / 10_000);
  assert.deepEqual(mergeHistory(once, fits).length, 2, 'a repeat run adds nothing');
  const long = Array.from({ length: HISTORY_DAYS + 5 }, (_, i) => ({ date: `2025-01-${String(i).padStart(3, '0')}`, params: {}, y10: 7 }));
  assert.equal(mergeHistory(long, fits).length, HISTORY_DAYS);
});

test('publishHomeBonds writes the curve and keeps the last good file when CCIL fails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-bonds-'));
  const out = path.join(dir, 'bonds.json');
  const pages = { [CCIL_SOURCES.tenorwise]: TENORWISE, [CCIL_SOURCES.zcyc]: ZCYC };
  const okFetch = async (url) => ({ ok: true, text: async () => pages[url] });
  const first = await publishHomeBonds({ out, fetchImpl: okFetch, render: noBrowser, now: 1 });
  assert.deepEqual(first.fresh, ['tenors', 'zcyc']);
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(saved.zcyc.latest.date, '2026-11-20');
  assert.equal(saved.zcyc.previous.date, '2026-11-19');
  assert.equal(saved.tenors.gsec.length, 8);
  assert.equal(saved.history.length, 2);

  const second = await publishHomeBonds({ out, fetchImpl: async () => ({ ok: false, status: 503 }), render: noBrowser, now: 2 });
  assert.equal(second.written, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), saved);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('publishHomeBonds requests CCIL with a browser User-Agent (CCIL answers 403 to a bot-style one)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-bonds-'));
  const pages = { [CCIL_SOURCES.tenorwise]: TENORWISE, [CCIL_SOURCES.zcyc]: ZCYC };
  const agents = [];
  const fetchImpl = async (url, init) => {
    agents.push(init.headers['User-Agent']);
    return { ok: true, text: async () => pages[url] };
  };
  await publishHomeBonds({ out: path.join(dir, 'bonds.json'), fetchImpl, render: noBrowser, now: 1 });
  assert.equal(agents.length, 2);
  agents.forEach((ua) => assert.match(ua, /^Mozilla\/5\.0 \(Macintosh; .*Chrome\/\d+/));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('parseWorldGovBonds reads the dated yield table of the rendered page', () => {
  const parsed = parseWorldGovBonds(WGB_RENDERED);
  assert.equal(parsed.asOn, '2026-12-15');
  assert.equal(parsed.gsec.length, 21);
  assert.deepEqual(parsed.gsec[0], { bucket: '3M', years: 0.25, security: 'Benchmark yield (worldgovernmentbonds.com)', yield: 6.1 });
  const ten = parsed.gsec.find((t) => t.bucket === '10Y');
  assert.deepEqual([ten.years, ten.yield], [10, 7.192]);
  assert.deepEqual(parsed.gsec.map((t) => t.years), [...parsed.gsec.map((t) => t.years)].sort((a, b) => a - b));
  assert.deepEqual(parsed.sgs, []);
});

test('parseWorldGovBonds returns null for the un-rendered page, a missing stamp or table, and junk yields', () => {
  assert.equal(parseWorldGovBonds(WGB_UNRENDERED), null);
  assert.equal(parseWorldGovBonds(WGB_RENDERED.replace('Last Update:', 'Updated:')), null, 'no stamp, so no date');
  assert.equal(parseWorldGovBonds(WGB_RENDERED.replace('id="table-curve"', 'id="other"')), null);
  const junk = WGB_RENDERED.replace(/\d\.\d{3}%/g, '99.000%');
  assert.equal(parseWorldGovBonds(junk), null, 'yields of 30% or more are parse errors');
  assert.equal(parseWorldGovBonds(''), null);
});

test('parseStampDay and parseMaturity handle the page formats', () => {
  assert.equal(parseStampDay('<span>Last Update: <span>5 Jan 2027, 6:15</span> GMT+0</span>'), '2027-01-05');
  assert.equal(parseStampDay('Last Update: 15 Sept 2026'), '2026-09-15');
  assert.equal(parseStampDay('Last Update: 15 Foo 2026'), null);
  assert.deepEqual(['3 months', '1 month', '1 year', '30 years', '0 years', 'n.a.', ''].map(parseMaturity), [
    { bucket: '3M', years: 0.25 }, { bucket: '1M', years: 0.08 }, { bucket: '1Y', years: 1 }, { bucket: '30Y', years: 30 }, null, null, null,
  ]);
});

function sourceFetch({ ccil = true }) {
  const pages = { [CCIL_SOURCES.tenorwise]: TENORWISE, [CCIL_SOURCES.zcyc]: ZCYC };
  return async (url) => (ccil ? { ok: true, text: async () => pages[url] } : { ok: false, status: 403 });
}

test('publishHomeBonds reads CCIL through headless Chrome when the plain fetch is refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-bonds-'));
  const out = path.join(dir, 'bonds.json');
  const pages = { [CCIL_SOURCES.tenorwise]: TENORWISE, [CCIL_SOURCES.zcyc]: ZCYC };
  const rendered = [];
  const render = async (url) => { rendered.push(url); return pages[url]; };
  const result = await publishHomeBonds({ out, fetchImpl: sourceFetch({ ccil: false }), render, now: 1 });
  assert.deepEqual(result.fresh, ['tenors', 'zcyc']);
  assert.deepEqual(rendered, [CCIL_SOURCES.tenorwise, CCIL_SOURCES.zcyc], 'one page at a time, in order');
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(saved.tenorsSource, 'ccil');
  assert.equal(saved.zcyc.latest.date, '2026-11-20');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('publishHomeBonds falls back to worldgovernmentbonds.com for tenors and keeps the curve from the last good file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-bonds-'));
  const out = path.join(dir, 'bonds.json');
  await publishHomeBonds({ out, fetchImpl: sourceFetch({ ccil: true }), render: noBrowser, now: 1 });
  const before = JSON.parse(fs.readFileSync(out, 'utf8'));

  const render = async (url) => {
    if (url === WGB_SOURCE) return WGB_RENDERED;
    throw new Error('CCIL refuses the browser too');
  };
  const result = await publishHomeBonds({ out, fetchImpl: sourceFetch({ ccil: false }), render, now: 2 });
  assert.deepEqual(result.fresh, ['tenors']);
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(saved.tenorsSource, 'worldgovernmentbonds');
  assert.equal(saved.tenors.asOn, '2026-12-15');
  assert.equal(saved.tenors.gsec.length, 21);
  assert.deepEqual(saved.zcyc, before.zcyc, 'the fitted curve has no second source, so the last good one stays');
  assert.deepEqual(saved.history, before.history);
  assert.equal(saved.generatedAt, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('publishHomeBonds does not take the un-rendered worldgovernmentbonds page for data, and leaves the file alone when every source fails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-bonds-'));
  const out = path.join(dir, 'bonds.json');
  const render = async (url) => {
    if (url === WGB_SOURCE) return WGB_UNRENDERED;
    throw new Error('CCIL refuses the browser too');
  };
  const result = await publishHomeBonds({ out, fetchImpl: sourceFetch({ ccil: false }), render, now: 1 });
  assert.equal(result.written, false);
  assert.equal(fs.existsSync(out), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('publishHomeBonds keeps the old tenors and their source label when only the curve refreshes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-bonds-'));
  const out = path.join(dir, 'bonds.json');
  const wgbOnly = async (url) => {
    if (url === WGB_SOURCE) return WGB_RENDERED;
    throw new Error('CCIL refuses the browser too');
  };
  await publishHomeBonds({ out, fetchImpl: sourceFetch({ ccil: false }), render: wgbOnly, now: 1 });
  const first = JSON.parse(fs.readFileSync(out, 'utf8'));

  // Second run: CCIL answers the curve page only, and the aggregator page comes back without its table.
  const curveOnly = async (url) => (url === CCIL_SOURCES.zcyc ? { ok: true, text: async () => ZCYC } : { ok: false, status: 403 });
  const emptyAggregator = async (url) => {
    if (url === WGB_SOURCE) return WGB_UNRENDERED;
    throw new Error('CCIL refuses the browser too');
  };
  const second = await publishHomeBonds({ out, fetchImpl: curveOnly, render: emptyAggregator, now: 2 });
  assert.deepEqual(second.fresh, ['zcyc']);
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(saved.tenors, first.tenors);
  assert.equal(saved.tenorsSource, 'worldgovernmentbonds');
  assert.equal(saved.zcyc.latest.date, '2026-11-20');
  fs.rmSync(dir, { recursive: true, force: true });
});
