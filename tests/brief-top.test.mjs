/** The top of the 08:00 brief: the pre-open tape, the verdict, the section links, and the page's share metadata. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstSentence, renderBriefTop, sessionTag } from '../scripts/lib/market-edition/brief-top.js';
import { renderEditionBody, renderEditionPage } from '../scripts/lib/market-edition/edition-template.js';

const EIGHT = Date.UTC(2026, 11, 30, 2, 30); // 08:00 IST
const live = (symbol, name, changePct = 1, extra = {}) => ({ symbol, name, ok: true, price: 100, change: changePct, changePct, asOf: EIGHT - 60_000, ...extra });
const markets = [
  { id: 'asia', title: 'Asia-Pacific', quotes: [live('^N225', 'Nikkei 225', 1, { exchange: 'JPX', exchangeTz: 'Asia/Tokyo' }), live('^HSI', 'Hang Seng', -1, { exchange: 'HKEX', exchangeTz: 'Asia/Hong_Kong' })] },
  { id: 'macro', title: 'Macro', quotes: [live('USDINR=X', 'USD/INR'), { symbol: 'BZ=F', name: 'Brent crude', ok: false }] },
  { id: 'bonds', title: 'Yields', kind: 'yield', quotes: [{ symbol: '^TNX', name: 'US 10Y', kind: 'yield', ok: true, price: 4.2, change: 0.03, changePct: 0.7, changeBp: 3, asOf: EIGHT - 6 * 3_600_000 }] },
];
const board = { consensus: { stance: 'cautious', agreement: 'aligned', voters: 2 }, takes: [{ persona: 'Macro <b>', stance: 'cautious', conviction: 4, points: ['x'] }, { persona: 'Risk', stance: 'neutral', conviction: 2, points: ['y'] }] };
const text = { india: ['Nifty fell 1.2% to 25,819.4. More detail.'], global: ['Asia is mixed. Rest.'], macro: ['Oil slipped. Rest.'], news: [], view: { thesis: ['Hold.'], watch: ['CPI.'] } };

test('the tape shows only the drivers that loaded, with their session, and does not colour currencies or yields', () => {
  const html = renderBriefTop({ markets, text, board, now: EIGHT });
  assert.match(html, /Nikkei 225<\/span>.*?\+1\.00%.*?<small>Lunch</s);
  assert.match(html, /Hang Seng<\/span><b>100\.00<\/b> <span class="down">−1\.00%<\/span><small>Live/);
  assert.match(html, /USD\/INR<\/span><b>100\.00<\/b> <span class="flat">/);
  assert.match(html, /US 10Y<\/span><b>4\.20%<\/b> <span class="flat">\+3\.0 bp/);
  assert.doesNotMatch(html, /Brent/);
});

test('the verdict gives the stance and every vote, escaped, and repeats no sentence from the commentary', () => {
  const html = renderBriefTop({ markets, text, board, now: EIGHT });
  assert.match(html, /cautious/);
  assert.match(html, /Macro &lt;b&gt;.*cautious 4\/5/);
  for (const [first] of [text.india, text.global, text.macro]) assert.ok(!html.includes(firstSentence(first)));
});

test('the verdict prints the Nifty averages, what changed and the next dated events, and drops "Before the bell" once India trades', () => {
  const nifty = { ...live('^NSEI', 'Nifty 50'), price: 25129.1, trend: { average50: 24895.4, average200: 24027.2 } };
  const facts = {
    markets: [{ id: 'india', title: 'India', quotes: [nifty] }], text, board,
    changes: { since: 'Tue 29 Dec', lines: ['Stance <moved>'] },
    events: [{ event: 'US Fed meeting minutes', at: new Date('2026-12-30T19:00:00Z'), date: '2026-12-31', time: '00:30 IST' }],
  };
  const early = renderBriefTop({ ...facts, now: EIGHT });
  assert.match(early, /Before the bell/);
  assert.match(early, /last 25,129, 50-day average 24,895, 200-day average 24,027/);
  assert.match(early, /Since Tue 29 Dec:<\/strong> Stance &lt;moved&gt;/);
  assert.match(early, /Tomorrow 00:30 IST: US Fed meeting minutes/);
  assert.match(renderBriefTop({ ...facts, now: Date.UTC(2026, 11, 30, 9, 2) }), /At a glance/);
});

test('a decimal or an abbreviation does not end the first sentence', () => {
  assert.equal(firstSentence('U.S. Treasury yields rose 3.5 bp. Then more.'), 'U.S. Treasury yields rose 3.5 bp.');
  assert.equal(firstSentence('No full stop'), 'No full stop');
  assert.equal(firstSentence(undefined), '');
});

test('session tags separate a live price from a lunch break and an old close', () => {
  assert.equal(sessionTag(live('ES=F', 'x'), EIGHT), 'Live');
  assert.equal(sessionTag({ ...live('^NSEI', 'x'), exchange: 'NSE', exchangeTz: 'Asia/Kolkata', asOf: EIGHT - 16 * 3_600_000 }, EIGHT), 'Last close');
  assert.equal(sessionTag(live('x', 'x'), undefined), '');
});

test('every section link has a section to land on, including when the commentary is missing', () => {
  for (const words of [text, null]) {
    const body = renderEditionBody({ markets, headlines: [], text: words, board, interactive: true, now: EIGHT });
    const links = [...body.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    assert.ok(links.includes('markets'));
    for (const id of links) assert.ok(body.includes(`id="${id}"`), id);
  }
});

test('the page describes itself for shares and search, and a title cannot break out of the JSON', () => {
  const title = 'A </script><script>alert(1)</script>';
  const page = renderEditionPage({ edition: { label: 'Morning brief' }, title, summary: 'S', timeLabel: 't', body: '', canonicalUrl: 'https://blogspro.in/x', now: new Date(EIGHT) });
  assert.match(page, /property="og:type" content="article"/);
  assert.match(page, /property="og:url" content="https:\/\/blogspro\.in\/x"/);
  assert.match(page, /name="twitter:card" content="summary"/);
  const json = JSON.parse(page.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
  assert.equal(json['@type'], 'NewsArticle');
  assert.equal(json.headline, title);
  assert.equal(json.datePublished, '2026-12-30T02:30:00.000Z');
  assert.doesNotMatch(page, /<script>alert/);
});
