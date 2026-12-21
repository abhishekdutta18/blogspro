/**
 * Tests for the daily strategy report's dashboard brief: computed key levels, the single brief writer call
 * (call, recap, sector calls, ideas, calendar, story notes), the dashboard body and the 05:30 pipeline wiring.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { DESK_HISTORY_INSTRUMENTS, DESK_MOMENTS, deskMoment, deskPrompt, deskWords, keyLevels, parseDesk } from '../scripts/lib/market-edition/daily-desk.js';
import { DESK_STYLES, renderDeskBody } from '../scripts/lib/market-edition/daily-desk-template.js';
import { getEdition } from '../scripts/lib/market-edition/editions.js';
import { upcomingEvents } from '../scripts/lib/market-edition/event-calendar.js';
import { generateMarketEdition } from '../scripts/lib/market-edition/index.js';
import { readFileSync } from 'node:fs';
import { parseNsdlLatest } from '../scripts/lib/market-edition/fpi-flows.js';

// Pipeline progress lines go to stdout, which the test runner also uses for its own event stream; they landed
// mid-frame and crashed the file ("Unable to deserialize cloned data"). Same fix as market-edition.test.mjs.
mock.method(console, 'log', () => {});

const DAY = 86_400_000;
const DEC_2 = new Date('2026-12-02T08:30:00+05:30');
const RBI_EVENT = upcomingEvents(DEC_2).find((e) => e.id === 'rbi-2026-12-04');
const series = (closes) => closes.map((close, i) => ({ t: (i + 1) * DAY, close }));

const quote = (name, changePct, extra = {}) => ({ ok: true, name, symbol: extra.symbol || name, price: 100, change: changePct, changePct, ...extra });
const MARKETS = [
  { id: 'india', title: 'India', quotes: [quote('Nifty 50', 1.2, { symbol: '^NSEI' }), quote('India VIX', -3, { symbol: '^INDIAVIX' })] },
  { id: 'sectors', title: 'NSE sectors', quotes: [quote('Auto', 2), quote('Metal', -1), quote('Pharma', 0.1)] },
  { id: 'global', title: 'Global', quotes: [quote('S&P 500', 0.5, { symbol: '^GSPC' })] },
  { id: 'macro', title: 'Macro', quotes: [quote('USD/INR', 0.3, { symbol: 'USDINR=X' })] },
];
const HEADLINES = [
  { title: 'Oil eases as supply worries fade', source: 'Wire', link: 'https://n.example/1' },
  { title: 'RBI holds rates, keeps stance', source: 'Mint', link: 'javascript:alert(1)' },
];
const BOARD = { consensus: { stance: 'constructive', agreement: 'agrees', voters: 3 }, takes: [] };
const DESK = {
  title: 'Nifty set for a firm open',
  call: 'Stay long India into the RBI; add banks on dips.',
  recap: ['Nifty 50 rose 1.20%.', 'S&P 500 gained 0.50%.'],
  sectors: [{ name: 'Metal', call: 'underweight', reason: 'China demand.' }, { name: 'Auto', call: 'overweight', reason: 'Rural demand.' }],
  ideas: [{ title: 'Long private banks', thesis: 'Credit growth holds.', invalidation: 'Nifty Bank loses its 20-session average.' }],
  calendar: [{ when: '10:00 IST', event: 'RBI policy decision', why: 'Rates path.' }, { when: 'Upcoming', event: 'US payrolls', why: 'Yields.' }],
  stories: [{ ...HEADLINES[0], why: 'Relief for importers.' }],
};

test('keyLevels computes last close, one-month range and the 20-session average from history only', () => {
  const closes = Array.from({ length: 22 }, (_, i) => 100 + i); // 100..121
  const [row] = keyLevels([{ symbol: '^NSEI', name: 'Nifty 50', points: series(closes) }]);
  assert.equal(row.name, 'Nifty 50');
  assert.equal(row.last, 121);
  assert.equal(row.high, 121);
  assert.equal(row.low, 100);
  assert.equal(row.average, 111.5); // mean of 102..121
  assert.equal(Number(row.vsAverage.toFixed(4)), Number((((121 / 111.5) - 1) * 100).toFixed(4)));
});

test('keyLevels skips series too short to say anything and uses every point when under 20', () => {
  const rows = keyLevels([
    { symbol: '^NSEI', name: 'Nifty 50', points: series([100]) },
    { symbol: '^NSEBANK', name: 'Nifty Bank', points: series([200, 210, 190]) },
  ]);
  assert.deepEqual(rows.map((r) => [r.name, r.last, r.high, r.low, r.average]), [['Nifty Bank', 190, 210, 190, 200]]);
  assert.deepEqual(keyLevels(null), []);
});

test('the desk asks for histories of the Nifty, Nifty Bank and S&P 500', () => {
  assert.deepEqual(DESK_HISTORY_INSTRUMENTS.map((i) => i.symbol), ['^NSEI', '^NSEBANK', '^GSPC']);
});

test('deskPrompt asks for the whole brief in one call, each point once, within the shared rules', () => {
  const text = deskPrompt({ edition: getEdition('daily'), dateLabel: '1 Dec 2026, 05:30 IST', marketText: 'Nifty 50: 26,150.55 points', headlines: HEADLINES, board: BOARD });
  assert.match(text, /Write the pre-open brief/);
  assert.match(text, /about 900 words/);
  assert.match(text, /Say each point once/);
  assert.match(text, /Never invent figures/);
  assert.match(text, /CALENDAR \(fixed/);
  assert.match(text, /House stance: constructive/);
  for (const key of ['"title"', '"call"', '"recap"', '"sectors"', '"ideas"', '"calendar"', '"stories"']) assert.ok(text.includes(key), key);
  assert.match(text, /\[1\] Oil eases as supply worries fade/);
});

test('parseDesk keeps a complete brief, capped and cleaned, with stories mapped to real headlines', () => {
  const reply = JSON.stringify({
    title: 'Firm **open**',
    call: 'Buy dips.',
    recap: ['Nifty rose.', '', 'US firm.'],
    sectors: [{ name: 'auto', call: 'Overweight', reason: 'Demand.' }, { name: 'Crypto', call: 'overweight', reason: 'x' }, { name: 'Metal', call: 'sell', reason: 'x' }, { name: 'Auto', call: 'neutral', reason: 'dup' }],
    ideas: [
      { title: 'Long **banks**', thesis: 'Credit.', invalidation: 'Breaks support.' },
      { title: 'No thesis', invalidation: 'x' },
      ...Array.from({ length: 6 }, (_, i) => ({ title: `Idea ${i}`, thesis: 'Why.', invalidation: 'When.' })),
    ],
    calendar: [{ id: 'rbi-2026-12-04', why: 'Rates.' }, { id: 'made-up', why: 'x' }, 'junk'],
    stories: [{ id: 2, why: 'Rates.' }, { id: 2, why: 'dup' }, { id: 9, why: 'no such headline' }],
  });
  const desk = parseDesk(reply, { headlines: HEADLINES, sectorNames: ['Auto', 'Metal'], events: [RBI_EVENT], now: DEC_2 });
  assert.equal(desk.title, 'Firm open');
  assert.equal(desk.ideas[0].title, 'Long banks');
  assert.equal(desk.ideas.length, 4);
  assert.deepEqual(desk.recap, ['Nifty rose.', 'US firm.']);
  assert.deepEqual(desk.sectors, [{ name: 'Auto', call: 'overweight', reason: 'Demand.' }]);
  assert.deepEqual(desk.calendar, [{ when: 'Fri 4 Dec, 10:00 IST', event: 'RBI monetary policy decision', why: 'Rates.' }]);
  assert.deepEqual(desk.stories.map((s) => [s.title, s.why]), [['RBI holds rates, keeps stance', 'Rates.']]);
});

test('parseDesk returns null without a title or any usable idea', () => {
  assert.equal(parseDesk('not json'), null);
  assert.equal(parseDesk(JSON.stringify({ title: 'T', ideas: [] })), null);
  assert.equal(parseDesk(JSON.stringify({ ideas: [{ title: 'I', thesis: 'W', invalidation: 'X' }] })), null);
});

test('deskWords counts only model-written text', () => {
  const words = deskWords(DESK).flat(Infinity).join(' ');
  assert.match(words, /Credit growth holds/);
  assert.match(words, /Relief for importers/);
  assert.doesNotMatch(words, /Oil eases/, 'feed headlines are not the model\'s words');
  assert.deepEqual(deskWords(null), []);
});

function sectionOrder(html) {
  return [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((m) => m[1].replace(/&#39;/g, "'"));
}

test('renderDeskBody lays out the dashboard: call, markets, levels, sectors, ideas, calendar, headlines', () => {
  const histories = [{ symbol: '^NSEI', name: 'Nifty 50', points: series([100, 104, 102]) }];
  const html = renderDeskBody({ markets: MARKETS, headlines: HEADLINES, board: BOARD, histories, desk: DESK });
  assert.deepEqual(sectionOrder(html), ['Markets overnight', 'Key levels', 'Sector map', 'Trade ideas', 'Calendar', 'Headlines']);
  assert.match(html, /<section class="hero pos" aria-label="The call">/);
  assert.match(html, /<span class="stance-pill pos">constructive<\/span>/);
  assert.match(html, /aria-label="3 of 3 analyst views"/);
  assert.match(html, /<p class="hero-call">Stay long India into the RBI; add banks on dips\.<\/p>/);
  assert.match(html, /<li>Nifty 50 rose 1\.20%\.<\/li>/);
  assert.match(html, /Invalidated if<\/strong> Nifty Bank loses/);
  assert.match(html, /<span class="when">10:00 IST<\/span>/);
  assert.match(html, /<span class="when soft">Upcoming<\/span>/);
  assert.match(html, /Relief for importers\./);
  // No section from the old long-form report survives.
  for (const gone of ['Positioning', 'Risks to the call', 'Overnight recap', 'News that matters']) assert.ok(!sectionOrder(html).includes(gone), gone);
});

test('market tiles: equities tinted by direction with sign and arrow; VIX and FX are not tinted', () => {
  const html = renderDeskBody({ markets: MARKETS, headlines: [], board: BOARD, histories: [], desk: DESK });
  assert.match(html, /<div class="tile tinted pos" style="--tint:\d+%"><span class="tile-name">Nifty 50<\/span>/);
  assert.match(html, /<span aria-hidden="true">▲<\/span> \+1\.20%/);
  assert.match(html, /<div class="tile"><span class="tile-name">India VIX<\/span>/);
  assert.match(html, /<div class="tile"><span class="tile-name">USD\/INR<\/span>/);
  assert.ok(html.indexOf('Nifty 50') < html.indexOf('S&amp;P 500') || html.indexOf('Nifty 50') < html.indexOf('S&P 500'));
});

test('key levels: range bar places the last close and 20-session average inside the one-month range', () => {
  const histories = [{ symbol: '^NSEI', name: 'Nifty 50', points: series([100, 200, 150]) }];
  const html = renderDeskBody({ markets: [], headlines: [], board: null, histories, desk: DESK });
  assert.match(html, /<span class="avg" style="left:50\.0%"><\/span><span class="last flat" style="left:50\.0%"><\/span>/);
  assert.match(html, /aria-label="Nifty 50: last close 150\.00, one-month range 100\.00 to 200\.00, 20-session average 150\.00"/);
  assert.match(html, /<svg class="spark"/);
});

test('sector map: every sector sorted by move with its call badge; calls listed overweight first', () => {
  const html = renderDeskBody({ markets: MARKETS, headlines: [], board: BOARD, histories: [], desk: DESK });
  const map = html.slice(html.indexOf('tiles sectors'), html.indexOf('class="positions"'));
  assert.ok(map.indexOf('Auto') < map.indexOf('Pharma') && map.indexOf('Pharma') < map.indexOf('Metal'), 'sorted by day move');
  assert.match(map, /Auto <span class="call-pill overweight" title="overweight">OW<\/span>/);
  assert.match(map, /Metal <span class="call-pill underweight" title="underweight">UW<\/span>/);
  const list = html.slice(html.indexOf('class="positions"'));
  assert.ok(list.indexOf('>Auto<') < list.indexOf('>Metal<'));
});

test('FPI flows: NSDL figures as chips under their reporting date; no section without them', () => {
  const fpi = parseNsdlLatest(readFileSync(new URL('./fixtures/fpi/nsdl-latest.html', import.meta.url), 'utf8'));
  const html = renderDeskBody({ markets: MARKETS, headlines: [], board: BOARD, histories: [], desk: DESK, fpi });
  assert.match(html, /<h2>FPI flows<\/h2>/);
  assert.match(html, /<span class="chip-label">FPI equity, net<\/span><span class="chip-value">\+₹3,141\.62 cr \(exchanges \+₹697\.62 cr\)<\/span>/);
  assert.match(html, /NSDL, reported Tue 8 Dec 2026; custodian-confirmed trades up to the previous session/);
  const without = renderDeskBody({ markets: MARKETS, headlines: [], board: BOARD, histories: [], desk: DESK });
  assert.doesNotMatch(without, /FPI flows/);
});

test('headlines: only http(s) links are linked; the feed stands in when the brief chose none', () => {
  const html = renderDeskBody({ markets: [], headlines: HEADLINES, board: null, histories: [], desk: { ...DESK, stories: [] } });
  assert.match(html, /<a href="https:\/\/n\.example\/1"/);
  assert.ok(!html.includes('javascript:'));
  assert.match(html, /RBI holds rates, keeps stance/);
});

test('renderDeskBody without a brief shows the data and says commentary is unavailable', () => {
  const html = renderDeskBody({ markets: MARKETS, headlines: HEADLINES, board: BOARD, histories: [], desk: null });
  assert.match(html, /Commentary is unavailable/);
  assert.deepEqual(sectionOrder(html), ['Markets overnight', 'Sector map', 'Headlines']);
});

test('renderDeskBody escapes model and feed text', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = renderDeskBody({
    markets: [{ id: 'sectors', quotes: [quote(evil, 1)] }],
    headlines: [],
    board: { consensus: { stance: evil, agreement: evil, voters: 1 }, takes: [] },
    histories: [{ name: evil, points: series([1, 2]) }],
    desk: {
      title: evil, call: evil, recap: [evil], sectors: [{ name: evil, call: 'neutral', reason: evil }],
      ideas: [{ title: evil, thesis: evil, invalidation: evil }], calendar: [{ when: evil, event: evil, why: evil }],
      stories: [{ title: evil, source: evil, link: evil, why: evil }],
    },
  });
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('the daily report is one brief call after the board, rendered with the dashboard layout', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    if (url.includes('finance.yahoo.com')) {
      const result = { meta: { regularMarketPrice: 101, chartPreviousClose: 100, currency: 'INR' }, timestamp: [1, 2, 3], indicators: { quote: [{ close: [99, 100, 101] }] } };
      return { ok: true, json: async () => ({ chart: { result: [result] } }) };
    }
    return { ok: true, text: async () => `<item><title>Markets rally as oil eases and rupee firms</title><link>https://n.example/1</link><pubDate>${new Date().toUTCString()}</pubDate></item>` };
  };
  const askAI = async (prompt, { role }) => {
    calls.push(role);
    if (role === 'research') return '{"stance":"constructive","conviction":3,"points":["Nifty +1.00%"]}';
    if (prompt.includes('Write the pre-open brief')) return JSON.stringify({ ...DESK, stories: [{ id: 1, why: 'Oil relief.' }] });
    throw new Error(`unexpected prompt: ${prompt.slice(0, 80)}`);
  };
  const result = await generateMarketEdition({ askAI, env: {}, editionId: 'daily', now: new Date(Date.UTC(2026, 11, 1, 0, 0)), fetchImpl });
  // Three board calls, then the one brief call; this fixture's 3-word thesis is far under its floor, so it is re-asked once.
  assert.deepEqual(calls, ['research', 'research', 'research', 'generate', 'generate']);
  assert.equal(result.title, 'Nifty set for a firm open');
  assert.equal(result.excerpt, DESK.call);
  assert.ok(result.wordCount > 0 && result.wordCount < 200);
  const page = result.renderPage('https://blogspro.in/briefings/daily/x.html');
  assert.match(page, /Daily strategy · 1 Dec 2026, 05:30 IST/);
  assert.match(page, /<h2>Key levels<\/h2>/);
  assert.match(page, /Long private banks/);
  assert.match(page, /Oil relief\./);
  assert.match(page, /\.hero\{/, 'dashboard styles ride along with the page');
  assert.deepEqual(result.snapshot.text, { title: DESK.title, summary: DESK.call }, 'the weekly digest can still list the report');
  assert.ok(result.snapshot.desk);
});


test('the editor desk edits the daily brief, and the report call follows the edit', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('finance.yahoo.com')) {
      const result = { meta: { regularMarketPrice: 101, chartPreviousClose: 100, currency: 'INR' }, timestamp: [1, 2, 3], indicators: { quote: [{ close: [99, 100, 101] }] } };
      return { ok: true, json: async () => ({ chart: { result: [result] } }) };
    }
    return { ok: true, text: async () => `<item><title>Markets rally as oil eases and rupee firms</title><link>https://n.example/1</link><pubDate>${new Date().toUTCString()}</pubDate></item>` };
  };
  const askAI = async (prompt, { role }) => {
    if (role === 'research') return '{"stance":"constructive","conviction":3,"points":["Nifty +1.00%"]}';
    return JSON.stringify({ ...DESK, stories: [{ id: 1, why: 'Oil relief.' }] });
  };
  // The brief is short, so every editor reads all of it: p2 is the call.
  const review = async (prompt) => (prompt.includes('Consistency editor')
    ? JSON.stringify({ edits: [{ passage: 'p2', find: 'add banks on dips', replace: 'add banks only on dips', reason: 'matches the cautious risk note' }] })
    : '{"edits": []}');
  const result = await generateMarketEdition({
    askAI, env: {}, editionId: 'daily', now: new Date(Date.UTC(2026, 11, 1, 0, 0)), fetchImpl, editorDesk: { review, sleep: async () => {} },
  });
  assert.equal(result.excerpt, 'Stay long India into the RBI; add banks only on dips.');
  assert.equal(result.snapshot.desk.call, result.excerpt);
  assert.equal(result.snapshot.text.summary, result.excerpt);
  assert.equal(result.snapshot.editor.applied, 1);
  assert.match(result.renderPage('https://blogspro.in/briefings/daily/x.html'), /add banks only on dips/);
});

test('the daily report is not published when the brief fails twice', async () => {
  const fetchImpl = async () => ({ ok: true, text: async () => '<item><title>Markets rally as oil eases and rupee firms</title><link>https://n.example/1</link></item>', json: async () => ({}) });
  const askAI = async (prompt, { role }) => (role === 'research' ? '{"stance":"neutral","conviction":2,"points":["x"]}' : 'not json');
  await assert.rejects(
    generateMarketEdition({ askAI, env: {}, editionId: 'daily', now: new Date(Date.UTC(2026, 11, 1, 0, 0)), fetchImpl }),
    (error) => error.name === 'EditionIncompleteError' && /Daily strategy brief failed/.test(error.message),
  );
});

test('deskPrompt lists the fixed calendar by id and forbids adding or dating events', () => {
  const text = deskPrompt({ edition: getEdition('daily'), dateLabel: '2 Dec 2026, 08:30 IST', marketText: 'x', headlines: [], board: BOARD, events: upcomingEvents(DEC_2), now: DEC_2 });
  assert.match(text, /\[rbi-2026-12-04\] Fri 4 Dec, 10:00 IST: RBI monetary policy decision/);
  assert.match(text, /\[bls-jobs-2026-12-04\] Fri 4 Dec, 19:00 IST: US jobs report/);
  assert.match(text, /Do not add events or dates/);
  const empty = deskPrompt({ edition: getEdition('daily'), dateLabel: 'x', marketText: 'x', headlines: [], board: BOARD, events: [] });
  assert.match(empty, /CALENDAR \(fixed[^)]*\):\nNone in the next 7 days/);
});

test('parseDesk renders every fixed event, attaching the model\'s reason only to a known id', () => {
  const events = upcomingEvents(DEC_2);
  const reply = JSON.stringify({ title: 'T', ideas: [{ title: 'Idea', thesis: 'Why.', invalidation: 'When.' }],
    calendar: [{ id: 'bls-jobs-2026-12-04', why: 'Payrolls move yields.' }, { id: 'rbi-2026-12-05', why: 'wrong date' }, { when: 'Today', event: 'Invented', why: 'x' }] });
  const desk = parseDesk(reply, { events, now: DEC_2 });
  assert.deepEqual(desk.calendar.map((e) => [e.when, e.event, e.why]), [
    ['Fri 4 Dec, 10:00 IST', 'RBI monetary policy decision', ''],
    ['Fri 4 Dec, 19:00 IST', 'US jobs report (nonfarm payrolls)', 'Payrolls move yields.'],
    ['Tue 8 Dec, 15:30 IST', 'Nifty weekly F&O expiry', ''],
  ]);
  assert.deepEqual(parseDesk(reply).calendar, []);
});

test('parseDesk strips stock openings from invalidation conditions', () => {
  const idea = (invalidation) => ({ title: 'Idea', thesis: 'Why.', invalidation });
  const reply = JSON.stringify({ title: 'T', ideas: [
    idea('The thesis invalidates if the advance/decline ratio improves above 2.0.'),
    idea('Invalidated if Nifty Bank closes below its 20-session average.'),
    idea('This trade is invalidated when the rupee strengthens sharply.'),
    idea('The idea would be wrong if India VIX spikes.'),
  ] });
  assert.deepEqual(parseDesk(reply).ideas.map((i) => i.invalidation), [
    'the advance/decline ratio improves above 2.0.',
    'Nifty Bank closes below its 20-session average.',
    'the rupee strengthens sharply.',
    'India VIX spikes.',
  ]);
  const more = JSON.stringify({ title: 'T', ideas: [idea('If metals rebound for a week.'), idea('Nifty 50 closes above its one-month high.')] });
  assert.deepEqual(parseDesk(more).ideas.map((i) => i.invalidation), [
    'metals rebound for a week.',
    'Nifty 50 closes above its one-month high.',
  ]);
});

test('deskPrompt asks for the invalidation condition alone', () => {
  const text = deskPrompt({ edition: getEdition('daily'), dateLabel: 'x', marketText: 'x', headlines: [], board: BOARD });
  assert.match(text, /the condition alone/);
});

test('keyLevels ends on the live quote: appended for a newer session, replacing the close within the same one', () => {
  const HOUR = 3_600_000;
  const history = { symbol: '^NSEI', name: 'Nifty 50', points: [{ t: DAY, close: 100 }, { t: 2 * DAY, close: 110 }] };
  const quotes = (asOf, price) => new Map([['^NSEI', { ok: true, symbol: '^NSEI', price, asOf }]]);
  // 1 Dec quote after a history that stops at the 30 Nov candle (the bug seen in the 2 Dec report).
  const [next] = keyLevels([history], quotes(3 * DAY + 6 * HOUR, 105));
  assert.deepEqual([next.last, next.high, next.low, next.closes], [105, 110, 100, [100, 110, 105]]);
  const [same] = keyLevels([history], quotes(2 * DAY + 6 * HOUR, 108));
  assert.deepEqual(same.closes, [100, 108]);
  const [stale] = keyLevels([history], quotes(DAY, 999));
  assert.deepEqual(stale.closes, [100, 110], 'an older quote never rewrites history');
  assert.deepEqual(keyLevels([history])[0].closes, [100, 110]);
});

test('parseDesk strips the real openings seen on 2 Dec ("The setup…", "The short thesis…")', () => {
  const idea = (invalidation) => ({ title: 'Idea', thesis: 'Why.', invalidation });
  const reply = JSON.stringify({ title: 'T', ideas: [
    idea('The setup invalidates if Pharma closes lower than the Nifty 50.'),
    idea('The short thesis invalidates if Nifty IT closes above its previous close.'),
    idea('Our hedge fails if USD/INR rises above 93.00.'),
  ] });
  assert.deepEqual(parseDesk(reply).ideas.map((i) => i.invalidation), [
    'Pharma closes lower than the Nifty 50.',
    'Nifty IT closes above its previous close.',
    'USD/INR rises above 93.00.',
  ]);
});

test('deskPrompt keeps figures in the tiles: the recap explains, sector reasons skip the name and move', () => {
  const text = deskPrompt({ edition: getEdition('daily'), dateLabel: 'x', marketText: 'x', headlines: [], board: BOARD });
  assert.match(text, /The page shows every price and move/);
  assert.match(text, /without repeating the sector name or its move/);
});

test('the dashboard hides the page lede, which would repeat the call', () => {
  assert.match(DESK_STYLES, /\.lede\{display:none\}/);
});

test('NSE internals: breadth drawn as a proportional bar, every other internal as a chip', () => {
  const internals = {
    session: '2026-12-01', previousSession: '2026-11-30',
    breadth: { advances: 1712, declines: 1041, unchanged: 38 },
    delivery: { pct: 41.96, previousPct: 58 },
    futures: { FII: { long: 1, short: 2, net: -85117, change: 1502 } },
    pcr: { expiry: '2026-12-01', near: 0.772, all: 0.881 },
  };
  const html = renderDeskBody({ markets: MARKETS, headlines: [], board: BOARD, histories: [], desk: DESK, internals });
  assert.deepEqual(sectionOrder(html).slice(0, 2), ['Markets overnight', 'NSE internals']);
  assert.match(html, /aria-label="1712 advances, 1041 declines, 38 unchanged"/);
  assert.match(html, /<span class="adv" style="width:61\.3%"><\/span>/);
  assert.match(html, /A\/D 1\.64/);
  assert.match(html, /Delivery, share of traded value/);
  assert.match(html, /FII index futures, net contracts/);
  assert.match(html, /Nifty put-call ratio/);
  assert.ok(!/class="chip-label">Advances/.test(html), 'breadth is the bar, not a chip too');
  assert.ok(!sectionOrder(renderDeskBody({ markets: MARKETS, headlines: [], board: BOARD, desk: DESK })).includes('NSE internals'));
});

// IST is UTC+05:30: 08:30 IST = 03:00 UTC, 12:00 IST = 06:30 UTC. 2 Dec 2026 is a Wednesday; 5 Dec a Saturday.
const ist = (day, h, m) => new Date(Date.UTC(2026, 11, day, h, m) - 330 * 60_000);

test('deskMoment: pre-open before 09:15 IST, midday while the NSE is open on a weekday, pre-open again after the close', () => {
  assert.equal(deskMoment(ist(2, 8, 30)).id, 'preopen');
  assert.equal(deskMoment(ist(2, 9, 14)).id, 'preopen');
  assert.equal(deskMoment(ist(2, 9, 15)).id, 'midday');
  assert.equal(deskMoment(ist(2, 12, 0)).id, 'midday');
  assert.equal(deskMoment(ist(2, 15, 30)).id, 'preopen');
  assert.equal(deskMoment(ist(5, 12, 0)).id, 'preopen', 'no session on a Saturday');
});

test('the midday brief is framed for a live market: prompt, focus, recap and section heading', () => {
  const text = deskPrompt({ edition: getEdition('daily'), dateLabel: '2 Dec 2026, 12:00 IST', marketText: 'x', headlines: [], board: BOARD, moment: DESK_MOMENTS.midday });
  assert.match(text, /Write the midday brief for the rest of the Indian session/);
  assert.match(text, /written at midday IST while the Indian market is open/);
  assert.doesNotMatch(text, /written before the Indian open/);
  assert.match(text, /driving the Indian session so far \(live\)/);
  const html = renderDeskBody({ markets: MARKETS, headlines: [], board: BOARD, histories: [], desk: DESK, moment: DESK_MOMENTS.midday });
  assert.equal(sectionOrder(html)[0], 'Markets so far today');
  assert.match(html, /Indian quotes are live at publication\./);
  const preopen = deskPrompt({ edition: getEdition('daily'), dateLabel: 'x', marketText: 'x', headlines: [], board: BOARD });
  assert.match(preopen, /written before the Indian open/);
});

test('a 12:00 IST daily run publishes the midday framing end to end', async () => {
  const prompts = [];
  const fetchImpl = async (url) => {
    if (url.includes('finance.yahoo.com')) {
      const result = { meta: { regularMarketPrice: 101, chartPreviousClose: 100, currency: 'INR' }, timestamp: [1, 2, 3], indicators: { quote: [{ close: [99, 100, 101] }] } };
      return { ok: true, json: async () => ({ chart: { result: [result] } }) };
    }
    return { ok: true, text: async () => `<item><title>Markets rally as oil eases and rupee firms</title><link>https://n.example/1</link><pubDate>${new Date().toUTCString()}</pubDate></item>` };
  };
  const askAI = async (prompt, { role }) => {
    if (role === 'research') return '{"stance":"neutral","conviction":2,"points":["x"]}';
    prompts.push(prompt);
    return JSON.stringify(DESK);
  };
  const result = await generateMarketEdition({ askAI, env: {}, editionId: 'daily', now: ist(2, 12, 0), fetchImpl });
  assert.match(prompts[0], /midday brief/);
  assert.match(result.renderPage('https://blogspro.in/x.html'), /<h2>Markets so far today<\/h2>/);
});
