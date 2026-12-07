/**
 * Top-movers tests: constituent list parsing (NSE CSV, S&P CSV, Wikipedia wikitext for Sensex and
 * Nikkei), number parsing, ranking and breadth, the coverage rule, trading windows, Yahoo's stop on a 429,
 * and the publisher refreshing only markets that are due.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { csvFields, parseNseCsv, parseSp500Csv, parseSensexWikitext, parseNikkeiWikitext, loadConstituents, LIST_SOURCES } from '../scripts/lib/home-movers/constituents.js';
import { parseNumber, normalizeTicker, yahooChanges } from '../scripts/lib/home-movers/quotes.js';
import { rankMovers, membersWithQuotes, isTrading, publishHomeMovers } from '../scripts/publish-home-movers.js';

test('list parsers read each source format', () => {
  assert.deepEqual(csvFields('3M,"Saint Paul, Minnesota",x'), ['3M', 'Saint Paul, Minnesota', 'x']);
  assert.deepEqual(parseNseCsv('Company Name,Industry,Symbol,Series,ISIN Code\nReliance Industries Ltd.,Oil,RELIANCE,EQ,INE002A01018\nBad,,<x>,EQ,\n'),
    [{ symbol: 'RELIANCE.NS', name: 'Reliance Industries Ltd.' }]);
  assert.deepEqual(parseSp500Csv('Symbol,Security,GICS Sector\nBRK.B,Berkshire Hathaway,Financials\nMMM,3M,"Industrials, misc"\n').map((m) => m.symbol), ['BRK.B', 'MMM']);
  const sensex = '{| class="wikitable sortable" id="constituents"\n!Company\n!Symbol\n|-\n![[Adani Ports & SEZ]]\n|ADANIPORTS.BO\n|532921\n|-\n![[Asian Paints|Asian Paints Ltd]]\n|ASIANPAINT.BO\n|500820\n';
  assert.deepEqual(parseSensexWikitext(sensex), [{ symbol: 'ADANIPORTS.BO', name: 'Adani Ports & SEZ' }, { symbol: 'ASIANPAINT.BO', name: 'Asian Paints Ltd' }],
    'Sensex members keep their BSE tickers, so the Sensex tab shows BSE prices');
  const nikkei = 'intro *[[Not]] ({{tyo2|1111}})\n==Components==\n*[[Toyota|Toyota Motor]] Corp. ({{tyo2|7203}})\n*\'\'\'[[KDDI]] Corp. ({{TYO|9433}})\'\'\'\n';
  assert.deepEqual(parseNikkeiWikitext(nikkei), [{ symbol: '7203.T', name: 'Toyota Motor Corp.' }, { symbol: '9433.T', name: 'KDDI Corp.' }]);
});

test('parseNumber and normalizeTicker handle Nasdaq formats', () => {
  assert.deepEqual(['$1,234.50', '+1.60%', '-0.919%', '', 'n/a'].map(parseNumber), [1234.5, 1.6, -0.919, null, null]);
  assert.deepEqual(['BRK.B', 'BRK/B', 'brk-b'].map(normalizeTicker), ['BRK-B', 'BRK-B', 'BRK-B']);
});

test('rankMovers gives the top and bottom five with breadth, and no gainers on an all-red day', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ symbol: `S${i}.NS`, name: `Stock ${i}`, price: 100 + i, changePct: i - 6.004 }));
  const ranked = rankMovers(rows);
  assert.deepEqual(ranked.gainers.map((g) => g.symbol), ['S11', 'S10', 'S9', 'S8', 'S7']);
  assert.deepEqual(ranked.losers.map((g) => g.symbol), ['S0', 'S1', 'S2', 'S3', 'S4']);
  assert.equal(ranked.losers[0].changePct, -6);
  assert.deepEqual([ranked.count, ranked.advancers, ranked.decliners], [12, 5, 7]);
  assert.deepEqual(rankMovers(rows.map((r) => ({ ...r, changePct: -1 }))).gainers, []);
});

test('membersWithQuotes needs prices for 80% of members', () => {
  const members = Array.from({ length: 10 }, (_, i) => ({ symbol: `S${i}`, name: `N${i}` }));
  const lookup = (n) => (s) => (Number(s.slice(1)) < n ? { price: 1, changePct: 1 } : undefined);
  assert.equal(membersWithQuotes(members, lookup(8)).length, 8);
  assert.equal(membersWithQuotes(members, lookup(7)), null);
});

test('isTrading follows each market window on weekdays only', () => {
  const at = (iso) => Date.parse(iso);
  assert.equal(isTrading('IN', at('2026-11-23T06:00Z')), true); // Mon 11:30 IST
  assert.equal(isTrading('IN', at('2026-11-23T12:00Z')), false);
  assert.equal(isTrading('JP', at('2026-11-23T02:00Z')), true);
  assert.equal(isTrading('US', at('2026-11-23T15:00Z')), true);
  assert.equal(isTrading('US', at('2026-11-22T15:00Z')), false, 'Sunday');
});

test('yahooChanges stops requesting after a 429', async () => {
  const symbols = Array.from({ length: 20 }, (_, i) => `S${i}.NS`);
  let calls = 0;
  const body = { chart: { result: [{ meta: { regularMarketPrice: 101, chartPreviousClose: 100 } }] } };
  const fetchImpl = async () => {
    calls += 1;
    return calls === 4 ? { ok: false, status: 429 } : { ok: true, status: 200, json: async () => body };
  };
  const { quotes, rateLimited } = await yahooChanges(symbols, { fetchImpl, concurrency: 1 });
  assert.equal(rateLimited, true);
  assert.equal(calls, 4);
  assert.equal(quotes.size, 3);
  assert.ok(Math.abs(quotes.get('S0.NS').changePct - 1) < 1e-9);
});

test('publishHomeMovers refreshes due markets and keeps the rest', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-movers-'));
  const out = path.join(dir, 'movers.json');
  const state = path.join(dir, 'lists.json');
  const now = Date.parse('2026-11-23T15:00Z'); // US open, India and Japan closed
  const sp = Array.from({ length: 500 }, (_, i) => ({ symbol: `T${i}`, name: `Co ${i}` }));
  const fresh = { fetchedAt: now, members: [] };
  fs.writeFileSync(state, JSON.stringify({ sp500: { fetchedAt: now, members: sp }, nifty50: fresh, niftyBank: fresh, sensex: fresh, nikkei225: fresh }));
  const previousNifty = { id: 'nifty50', name: 'Nifty 50', fetchedAt: now - 3600_000, count: 50, gainers: [], losers: [] };
  fs.writeFileSync(out, JSON.stringify({ generatedAt: 0, indices: [previousNifty, { id: 'nikkei225', fetchedAt: now - 3600_000 }, { id: 'sensex', fetchedAt: now - 3600_000 }, { id: 'niftyBank', fetchedAt: now - 3600_000 }] }));
  const screenerRows = sp.map((m, i) => ({ symbol: m.symbol, name: m.name, lastsale: `$${10 + i}`, pctchange: `${(i % 7) - 3}%` }));
  const ndxRows = sp.slice(0, 100).map((m) => ({ symbol: m.symbol, companyName: `${m.name} Common Stock` }));
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes('screener')) return { ok: true, json: async () => ({ data: { rows: screenerRows } }) };
    if (url.includes('nasdaq100')) return { ok: true, json: async () => ({ data: { data: { rows: ndxRows } } }) };
    return { ok: false, status: 500 };
  };
  const result = await publishHomeMovers({ out, state, fetchImpl, now });
  assert.deepEqual(result.due, ['US']);
  assert.deepEqual(result.fresh, ['sp500', 'nasdaq100']);
  assert.ok(!urls.some((u) => u.includes('yahoo')), 'closed markets with a fresh copy make no Yahoo requests');
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(saved.indices.map((i) => i.id), ['nifty50', 'sensex', 'niftyBank', 'sp500', 'nasdaq100', 'nikkei225']);
  assert.deepEqual(saved.indices[0], previousNifty);
  const ndx = saved.indices.find((i) => i.id === 'nasdaq100');
  assert.equal(ndx.count, 100);
  assert.equal(ndx.gainers[0].name, 'Co 6', 'Nasdaq share-class wording is trimmed from names');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('loadConstituents refetches a cached list whose tickers are on the wrong exchange', async () => {
  const now = Date.parse('2026-12-07T05:00Z');
  const nseSensex = { fetchedAt: now - 3600_000, members: [{ symbol: 'RELIANCE.NS', name: 'Reliance' }] };
  const wikitext = '{| id="constituents"\n' + Array.from({ length: 30 }, (_, i) => `|-\n![[Co ${i}]]\n|S${i}.BO\n|5000${i}`).join('\n');
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(url);
    if (url === LIST_SOURCES.sensex) return { ok: true, text: async () => JSON.stringify({ parse: { wikitext } }) };
    return { ok: false, status: 500 };
  };
  const lists = await loadConstituents({ sensex: nseSensex }, { fetchImpl, now });
  assert.ok(fetched.includes(LIST_SOURCES.sensex), 'an NSE-ticker Sensex cache from before the switch is not trusted');
  assert.equal(lists.sensex.members.length, 30);
  assert.ok(lists.sensex.members.every((m) => m.symbol.endsWith('.BO')));

  const failing = async () => ({ ok: false, status: 503 });
  const kept = await loadConstituents({ sensex: nseSensex }, { fetchImpl: failing, now });
  assert.equal(kept.sensex, undefined, 'a wrong-exchange list is dropped rather than priced from NSE again');
});

test('publishHomeMovers prices Sensex members from BSE and Nifty members from NSE', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-movers-bse-'));
  const out = path.join(dir, 'movers.json');
  const state = path.join(dir, 'lists.json');
  const now = Date.parse('2026-12-07T05:00Z'); // India open
  const members = (suffix, n) => Array.from({ length: n }, (_, i) => ({ symbol: `S${i}${suffix}`, name: `Co ${i}` }));
  const list = (m) => ({ fetchedAt: now, members: m });
  fs.writeFileSync(state, JSON.stringify({
    nifty50: list(members('.NS', 50)), niftyBank: list(members('.NS', 12)), sensex: list(members('.BO', 30)),
    sp500: list([]), nikkei225: list([]),
  }));
  fs.writeFileSync(out, JSON.stringify({ generatedAt: 0, indices: ['sp500', 'nasdaq100', 'nikkei225'].map((id) => ({ id, fetchedAt: now })) }));
  const requested = [];
  const fetchImpl = async (url) => {
    const symbol = decodeURIComponent(url.split('/chart/')[1]?.split('?')[0] ?? '');
    requested.push(symbol);
    const i = Number(symbol.match(/^S(\d+)/)?.[1]);
    // BSE and NSE prints differ, as they do in practice: BSE rows are all up, NSE rows all down.
    const close = symbol.endsWith('.BO') ? 101 + i : 99 - i / 100;
    return { ok: true, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: close, chartPreviousClose: 100, regularMarketTime: now / 1000 } }] } }) };
  };
  const result = await publishHomeMovers({ out, state, fetchImpl, now });
  assert.ok(result.fresh.includes('sensex'));
  assert.ok(requested.filter((s) => s.endsWith('.BO')).length === 30, 'every Sensex member is quoted on BSE');
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  const sensex = saved.indices.find((i) => i.id === 'sensex');
  assert.equal(sensex.note, 'BSE prices of the Sensex members');
  assert.equal(sensex.advancers, 30, 'ranked on BSE prices');
  assert.equal(sensex.gainers[0].symbol, 'S29', 'the .BO suffix is not shown');
  assert.equal(saved.indices.find((i) => i.id === 'nifty50').decliners, 50, 'Nifty still ranked on NSE prices');
  fs.rmSync(dir, { recursive: true, force: true });
});
