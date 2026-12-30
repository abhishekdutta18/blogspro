/**
 * The 08:00 IST brief's data follows the markets open while it is written: which indices it quotes, how each is
 * labelled (live, lunch break, holiday), where its day change comes from, and which news it searches for.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASIA_GROUP, MORNING_GROUPS, MORNING_HISTORY, morningFeeds, moversNote, sessionNotes, withSessionNotes,
} from '../scripts/lib/market-edition/morning-markets.js';
import { EXCHANGES, exchangeStatus } from '../scripts/lib/market-edition/exchange-calendar.js';
import {
  fetchMarketSnapshot, INSTRUMENT_GROUPS, marketStatus, quoteUnit, snapshotToText,
} from '../scripts/lib/market-edition/market-data.js';
import { fetchBondMarket } from '../scripts/lib/market-edition/bond-market.js';
import { fetchTaiwanFlows } from '../scripts/lib/market-edition/taiwan-flows.js';
import { fetchHeadlines, mixHeadlines } from '../scripts/lib/market-edition/news-feed.js';
import { renderEditionBody } from '../scripts/lib/market-edition/edition-template.js';
import { getEdition } from '../scripts/lib/market-edition/editions.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const ist = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) - 330 * MIN;
const EIGHT = ist(2026, 12, 30, 8);
const NEW_YEAR = ist(2027, 1, 1, 8);

const asiaQuotes = (asOf) => ASIA_GROUP.instruments.map((i) => ({ ...i, ok: true, price: 100, change: 1, changePct: 1, asOf }));

test('at 08:00 IST on a trading day Asia is in session except Tokyo, which has just gone to lunch', () => {
  const states = Object.fromEntries(ASIA_GROUP.instruments.map((i) => [i.exchange, exchangeStatus(i.exchange, EIGHT).state]));
  assert.deepEqual(states, { JPX: 'lunch', KRX: 'open', SSE: 'open', HKEX: 'open', TWSE: 'open', ASX: 'open' });
});

test('a lunch-break price from this morning is not labelled as the previous session', () => {
  const nikkei = { exchange: 'JPX', asOf: EIGHT - MIN, exchangeTz: 'Asia/Tokyo' };
  assert.equal(marketStatus(nikkei, EIGHT), "lunch break, price from this morning's session");
  assert.equal(marketStatus({ ...nikkei, asOf: ist(2026, 12, 29, 12) }, EIGHT), 'lunch break, last session Tue 29 Dec');
});

test('an open market whose quote is from an earlier day says which session the price is from', () => {
  const kospi = { exchange: 'KRX', exchangeTz: 'Asia/Seoul' };
  assert.equal(marketStatus({ ...kospi, asOf: EIGHT - 5 * MIN }, EIGHT), 'live');
  assert.equal(marketStatus({ ...kospi, asOf: EIGHT - 100 * MIN }, EIGHT), 'in session, quote delayed');
  assert.equal(marketStatus({ ...kospi, asOf: ist(2026, 12, 29, 12) }, EIGHT), 'in session, but this quote is from the Tue 29 Dec session');
});

test('session notes name the open markets, the lunch breaks and why the rest are shut', () => {
  assert.deepEqual(sessionNotes({ quotes: asiaQuotes(EIGHT - 2 * MIN) }, EIGHT), [
    'Trading at 08:00 IST: Kospi, Shanghai Composite, Hang Seng, Taiwan Taiex, S&P/ASX 200.',
    "On a lunch break after this morning's session: Nikkei 225.",
  ]);
  const holiday = sessionNotes({ quotes: asiaQuotes(ist(2026, 12, 31, 12)) }, NEW_YEAR);
  assert.equal(holiday.length, ASIA_GROUP.instruments.length);
  assert.equal(holiday[0], "Nikkei 225: closed today for New Year's Day, last session Wed 30 Dec.");
  assert.deepEqual(sessionNotes({ quotes: [{ name: 'Kospi', ok: false }] }, EIGHT), [], 'a failed quote is never called open');
});

test('the morning groups add Asia and US futures without listing any instrument twice', () => {
  const symbols = MORNING_GROUPS.flatMap((g) => g.instruments).map((i) => i.symbol);
  assert.equal(new Set(symbols).size, symbols.length);
  for (const { symbol } of INSTRUMENT_GROUPS.flatMap((g) => g.instruments)) assert.ok(symbols.includes(symbol), `${symbol} was lost`);
  for (const i of ASIA_GROUP.instruments) assert.ok(EXCHANGES[i.exchange], `${i.symbol} has no exchange`);
  assert.equal(quoteUnit({ ...ASIA_GROUP.instruments[2], currency: 'CNY' }), 'points', 'an index level is never a currency');
});

test('the ASX change is measured from its daily bars, not from the previous close Yahoo reports', async () => {
  // Yahoo's reply on 30 Dec 2026: chartPreviousClose 9,096.5 although the 29 Dec bar closed at 9,078.0.
  const open = Date.UTC(2026, 11, 28, 23) / 1000;
  const chart = {
    meta: { regularMarketPrice: 9065.2, chartPreviousClose: 9096.5, regularMarketTime: EIGHT / 1000, exchangeTimezoneName: 'Australia/Sydney' },
    timestamp: [open, open + DAY / 1000, EIGHT / 1000],
    indicators: { quote: [{ close: [9078.0, null, 9065.2] }] },
  };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ chart: { result: [chart] } }) });
  const [asia] = await fetchMarketSnapshot({ fetchImpl, groups: [ASIA_GROUP] });
  const asx = asia.quotes.find((q) => q.symbol === '^AXJO');
  assert.equal(asx.prevClose, 9078.0);
  assert.equal(asx.changePct.toFixed(2), '-0.14');
});

test('the prompt carries the open markets and the calendar of every exchange quoted', () => {
  const groups = withSessionNotes([{ id: 'asia', title: 'Asia-Pacific', quotes: asiaQuotes(EIGHT - MIN) }], EIGHT);
  const text = snapshotToText(groups, EIGHT);
  assert.match(text, /- Korea Exchange: open now, closes 12:00 IST/);
  assert.match(text, /- Trading at 08:00 IST: Kospi/);
  assert.match(text, /- Nikkei 225: 100\.00 points \(\+1\.00% vs previous close; lunch break, price from this morning's session\)/);
  assert.doesNotMatch(snapshotToText([], EIGHT), /Korea Exchange/, 'editions that do not quote Seoul are not told its hours');
});

test('the page shows the Asia table with its notes and a separate chart', () => {
  const markets = withSessionNotes([{ id: 'asia', title: 'Asia-Pacific', quotes: asiaQuotes(EIGHT - MIN) }], EIGHT);
  const html = renderEditionBody({ markets, headlines: [], text: null, board: null });
  assert.match(html, /Asia-Pacific indices/);
  assert.match(html, /<li>Trading at 08:00 IST: Kospi, .*S&amp;P\/ASX 200\.<\/li>/);
});

test('only the morning brief follows the open markets', () => {
  assert.equal(getEdition('morning').openMarkets, true);
  for (const id of ['close', 'evening', 'daily', 'weekly']) assert.ok(!getEdition(id).openMarkets, id);
});

test('the Asia news search covers only markets in session, and is dropped when none is', () => {
  const query = (feed) => new URL(feed.url).searchParams.get('q');
  const [india, west, oil, ...asia] = morningFeeds(EIGHT).filter((f) => f.aggregated).map(query);
  assert.match(oil, /"Brent"\) -intitle:palm/);
  assert.match(west, /"Wall Street".*"European stocks"\) when:12h$/);
  assert.match(india, /"GIFT Nifty".*when:12h$/);
  assert.match(asia[0], /"Asian markets".*"Nikkei 225".*"Kospi"\) when:12h$/);
  assert.match(asia[1], /"Hang Seng".*"Shanghai Composite".*"Taiex".*"ASX 200"\) when:12h$/);
  const yearEnd = morningFeeds(ist(2026, 12, 31, 8)).filter((f) => f.aggregated).slice(3).map(query).join(' '); // Tokyo and Seoul are shut on 31 Dec
  assert.doesNotMatch(yearEnd, /Kospi|Nikkei/);
  assert.match(yearEnd, /"Hang Seng"/);
  assert.equal(morningFeeds(NEW_YEAR).filter((f) => f.aggregated).length, 3);
});

test('no search combines more titles than Google News answers', () => {
  for (const { url } of morningFeeds(EIGHT).filter((f) => f.aggregated)) assert.ok(url.match(/(?<!-)intitle/g).length <= 4, url);
});

const story = (title, minutesAgo) => ({ title, publishedAt: EIGHT - minutesAgo * MIN });

test('a search with a quota keeps its places among busy general feeds and cannot take more', () => {
  const general = Array.from({ length: 30 }, (_, i) => story(`General market story number ${i}`, i));
  const asia = Array.from({ length: 9 }, (_, i) => story(`Kospi story number ${i}`, 100 + i));
  const mixed = mixHeadlines([{ feed: { quota: 5 }, items: asia }, { feed: {}, items: general }], { now: EIGHT });
  assert.equal(mixed.length, 15);
  assert.deepEqual(mixed.filter((i) => i.title.startsWith('Kospi')).map((i) => i.title), asia.slice(0, 5).map((i) => i.title));
  const times = mixed.map((i) => i.publishedAt);
  assert.deepEqual(times, [...times].sort((a, b) => b - a), 'newest first');
});

test('a story found by both a search and a general feed appears once', () => {
  const mixed = mixHeadlines([
    { feed: { quota: 5 }, items: [story('Kospi falls as chip stocks slide', 30)] },
    { feed: {}, items: [story('Kospi Falls as Chip Stocks Slide!', 10), story('Rupee opens weaker', 20)] },
  ], { now: EIGHT });
  assert.equal(mixed.length, 2);
});

test('fetchHeadlines keeps the other feeds when a search fails', async () => {
  const xml = `<item><title>Nifty set for a flat open today</title><link>https://n.example/1</link><pubDate>${new Date(EIGHT).toUTCString()}</pubDate></item>`;
  const feeds = [{ source: 'Search', url: 'https://bad.example', quota: 5 }, { source: 'General', url: 'https://ok.example' }];
  const fetchImpl = async (url) => (url.includes('bad') ? { ok: false, status: 503 } : { ok: true, text: async () => xml });
  const headlines = await fetchHeadlines({ fetchImpl, now: EIGHT, feeds });
  assert.deepEqual(headlines.map((h) => h.source), ['General']);
});

const moved = (symbol, name, changePct, price = 100) => ({ symbol, name, changePct, change: changePct, price, ok: true });

test('a group of sectors or companies is summed up by how many rose, the best and the worst', () => {
  const quotes = [moved('a', 'US Energy', 1.26), moved('b', 'US Technology', -0.67), moved('c', 'US Communication Services', -1.16), { symbol: 'd', name: 'US Utilities', ok: false }];
  assert.equal(moversNote({ quotes }), '1 of 3 rose. Strongest: US Energy +1.26%. Weakest: US Communication Services -1.16%.');
  assert.equal(moversNote({ quotes: quotes.slice(0, 1) }), null);
});

test('US breadth and volatility and Taiwan foreign flows are stated as notes', () => {
  const groups = [
    { id: 'global', quotes: [moved('^GSPC', 'S&P 500', -0.4)] },
    { id: 'us-risk', quotes: [moved('^SPXEW', 'Equal weight', 0.2), moved('^VIX', 'VIX', 3, 15.9), moved('^VIX3M', '3-month VIX', 1, 18.2)] },
    { id: 'asia-depth', quotes: [moved('^KQ11', 'Kosdaq', 1)] },
  ];
  const [, risk, depth] = withSessionNotes(groups, EIGHT, { taiwanFlows: { date: '2026-12-29', net: 22_444_260_643 } });
  assert.deepEqual(risk.notes, ['Equal-weight S&P 500 +0.20% against -0.40% for the index.', 'VIX 15.90 against 18.20 for the 3-month VIX.']);
  assert.deepEqual(depth.notes, ['Taiwan: foreign investors net bought TWD 22.44 billion of shares in the Tue 29 Dec session (TWSE).']);
  assert.equal(withSessionNotes(groups, EIGHT)[2].notes, undefined, 'no figures, no note');
});

test('each region has a one-month chart', () => {
  assert.deepEqual(MORNING_HISTORY.map((i) => i.symbol), ['^NSEI', '^GSPC', '^N225', '^HSI', '^KS11', '^STOXX50E']);
});

test('the snapshot keeps every group in order while limiting how many requests are in flight', async () => {
  let inFlight = 0;
  let most = 0;
  const fetchImpl = async () => {
    inFlight += 1;
    most = Math.max(most, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    inFlight -= 1;
    return { ok: false, status: 503 };
  };
  const snapshot = await fetchMarketSnapshot({ fetchImpl, groups: MORNING_GROUPS, concurrency: 8 });
  assert.equal(most, 8);
  assert.deepEqual(snapshot.map((g) => g.quotes.map((q) => q.symbol)), MORNING_GROUPS.map((g) => g.instruments.map((i) => i.symbol)));
});

const TWSE = { stat: 'OK', date: '20261229', fields: ['Item', 'Total Buy', 'Total Sell', 'Difference'], data: [['Dealers', '5', '6', '-1'], ['Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)', '30', '20', '-1,234,000,000']] };

test('Taiwan flows are read from the foreign investors row, and any other answer gives null', async () => {
  const respond = (json) => async () => ({ ok: true, json: async () => json });
  assert.deepEqual(await fetchTaiwanFlows({ fetchImpl: respond(TWSE), now: EIGHT }), { date: '2026-12-29', net: -1_234_000_000 });
  for (const bad of [{ stat: 'no data' }, { ...TWSE, fields: ['Item'] }, { ...TWSE, date: '20261101' }, { ...TWSE, data: [['Foreign Investors', '1', '1', '--']] }]) {
    assert.equal(await fetchTaiwanFlows({ fetchImpl: respond(bad), now: EIGHT }), null);
  }
  assert.equal(await fetchTaiwanFlows({ fetchImpl: async () => { throw new Error('refused'); }, now: EIGHT }), null);
});

test('overseas 10-year yields join the bond group only when asked for, dated to the publisher\'s day', async () => {
  const boe = 'DATE,IUDMNPY\n24 Dec 2026,4.6000\n29 Dec 2026,4.6500\n';
  const fetchImpl = async (url) => (/bankofengland/.test(url) ? { ok: true, text: async () => boe, json: async () => ({}) } : { ok: false, status: 503, text: async () => '' });
  const options = { fetchImpl, env: {}, now: EIGHT, readFile: () => { throw new Error('none'); } };
  const uk = (group) => group?.quotes.find((q) => q.symbol === 'GOV:UK');
  assert.equal(uk(await fetchBondMarket(options)), undefined);
  const row = uk(await fetchBondMarket({ ...options, overseas: true }));
  assert.deepEqual([row.name, row.price, row.changeBp, row.status], ['UK 10Y', 4.65, 5, 'Bank of England yield of Tue 29 Dec']);
});

test('the detail tables follow the commentary, and the headline tables lead', () => {
  const group = (id, title) => ({ id, title, quotes: [moved(`^${id}`, `${title} index`, 1)] });
  const text = { india: ['India text.'], global: [], macro: [], news: [], view: { thesis: ['Thesis.'], watch: ['Watch this.'] } };
  const body = renderEditionBody({ markets: [group('asia', 'Asia-Pacific'), { ...group('us-sectors', 'US sector'), title: 'US sector table' }, group('india', 'India')], headlines: [], text, board: null });
  const at = (needle) => body.indexOf(needle);
  assert.ok(at('Asia-Pacific index') < at('What happened') && at('India index') < at('What happened'));
  assert.ok(at('What to watch') < at('Market detail') && at('Market detail') < body.indexOf('US sector table'));
  assert.ok(!renderEditionBody({ markets: [group('india', 'India')], headlines: [], text, board: null }).includes('Market detail'));
});

test("BusinessLine's places go only to stories from its markets section", async () => {
  const now = ist(2026, 12, 30, 20);
  const item = (path, title, minutesAgo) => `<item><title>${title}</title><description>Details of the story.</description><link>https://www.thehindubusinessline.com/${path}/article1.ece</link><pubDate>${new Date(now - minutesAgo * 60_000).toUTCString()}</pubDate></item>`;
  const xml = `<rss><channel>${[
    item('economy/agri-business/tilapia', 'Tilapia exports to US may get a boost', 5),
    item('gold-rate-today/delhi', 'Gold rate today in Delhi and Mumbai', 10),
    item('companies/markets/stake', 'Honasa to take control of Fang Oral', 15),
    item('markets/sensex', 'Sensex falls 636 points on late selling', 60),
    item('markets/forex/rupee', 'Rupee falls 5 paise against US dollar', 90),
  ].join('')}</channel></rss>`;
  const feeds = morningFeeds(now).filter((f) => f.source === 'BusinessLine');

  const headlines = await fetchHeadlines({ feeds, now, fetchImpl: async () => new Response(xml) });

  assert.deepEqual(headlines.map((h) => h.title), ['Sensex falls 636 points on late selling', 'Rupee falls 5 paise against US dollar']);
});
