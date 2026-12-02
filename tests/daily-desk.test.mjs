/**
 * Tests for the daily strategy report's desk layout: computed key levels, the desk writer section
 * (trade ideas and the day's calendar), the desk page body and the pipeline wiring for the 05:30 report.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DESK_HISTORY_INSTRUMENTS, deskPrompt, keyLevels, parseDesk } from '../scripts/lib/market-edition/daily-desk.js';
import { renderDeskBody } from '../scripts/lib/market-edition/daily-desk-template.js';
import { getEdition } from '../scripts/lib/market-edition/editions.js';
import { generateMarketEdition } from '../scripts/lib/market-edition/index.js';

const DAY = 86_400_000;
const series = (closes) => closes.map((close, i) => ({ t: (i + 1) * DAY, close }));

const quote = (name, changePct, extra = {}) => ({ ok: true, name, symbol: extra.symbol || name, price: 100, change: changePct, changePct, ...extra });
const MARKETS = [
  { id: 'india', title: 'India', quotes: [quote('Nifty 50', 1.2, { symbol: '^NSEI' }), quote('India VIX', -3, { symbol: '^INDIAVIX' })] },
  { id: 'sectors', title: 'NSE sectors', quotes: [quote('Auto', 2), quote('Metal', -1)] },
  { id: 'global', title: 'Global', quotes: [quote('S&P 500', 0.5)] },
];

const TEXT = {
  title: 'Nifty set for a firm open',
  summary: 'Buy dips; banks lead.',
  india: ['Nifty rose.'],
  global: ['US firm.'],
  macro: ['Rupee firmer.'],
  news: [{ title: 'Oil eases', source: 'Wire', link: 'https://n.example/1', analysis: 'Relief for importers.' }],
  view: {
    thesis: ['The call: stay long India into the RBI.', 'Breadth is broad.'],
    sectors: [{ name: 'Metal', call: 'underweight', reason: 'China.' }, { name: 'Auto', call: 'overweight', reason: 'Demand.' }],
    risks: ['A VIX spike.'],
    watch: ['US CPI at 19:00 IST'],
  },
};
const BOARD = { consensus: { stance: 'constructive', agreement: 'agrees', voters: 3 }, takes: [] };
const DESK = {
  call: 'Stay long India into the RBI; add banks on dips.',
  ideas: [{ title: 'Long private banks', thesis: 'Credit growth holds.', invalidation: 'Nifty Bank loses its 20-session average.' }],
  calendar: [{ when: '10:00 IST', event: 'RBI policy decision', why: 'Rates path.' }],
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

test('deskPrompt keeps the shared rules and limits the calendar to known events', () => {
  const text = deskPrompt({ edition: getEdition('daily'), dateLabel: '1 Dec 2026, 05:30 IST', marketText: 'Nifty 50: 26,150.55 points', headlines: [{ title: 'RBI meets today', source: 'Wire' }], board: BOARD });
  assert.match(text, /Write the trading desk plan/);
  assert.match(text, /Never invent figures/);
  assert.match(text, /points/);
  assert.match(text, /only events named in HEADLINES or MARKET DATA/);
  assert.match(text, /"call":/);
  assert.match(text, /RBI meets today/);
});

test('parseDesk keeps complete ideas and calendar rows, capped and cleaned', () => {
  const reply = JSON.stringify({
    ideas: [
      { title: 'Long **banks**', thesis: 'Credit.', invalidation: 'Breaks support.' },
      { title: 'No thesis', invalidation: 'x' },
      ...Array.from({ length: 6 }, (_, i) => ({ title: `Idea ${i}`, thesis: 'Why.', invalidation: 'When.' })),
    ],
    calendar: [{ when: '10:00 IST', event: 'RBI policy', why: 'Rates.' }, { when: 'Today', event: '' }, 'junk'],
  });
  const desk = parseDesk(reply);
  assert.equal(desk.ideas[0].title, 'Long banks');
  assert.equal(desk.call, '');
  assert.equal(desk.ideas.length, 4);
  assert.ok(desk.ideas.every((i) => i.thesis && i.invalidation));
  assert.deepEqual(desk.calendar, [{ when: '10:00 IST', event: 'RBI policy', why: 'Rates.' }]);
});

test('parseDesk returns null without any usable idea', () => {
  assert.equal(parseDesk('not json'), null);
  assert.equal(parseDesk(JSON.stringify({ ideas: [], calendar: [{ when: 'Today', event: 'CPI', why: '' }] })), null);
});

function sectionOrder(html) {
  return [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((m) => m[1].replace(/&#39;/g, "'"));
}

test('renderDeskBody leads with the call and levels and ends with the overnight recap', () => {
  const histories = [{ symbol: '^NSEI', name: 'Nifty 50', points: series([100, 101, 102]) }];
  const html = renderDeskBody({ markets: MARKETS, headlines: [], text: TEXT, board: BOARD, histories, desk: DESK });
  assert.deepEqual(sectionOrder(html), ['The call', 'Key levels', 'Positioning', 'Trade ideas', 'Calendar', 'Risks to the call', 'Overnight recap', 'News that matters']);
  assert.match(html, /<span class="badge">constructive<\/span>/);
  assert.match(html, /<p class="call-text">Stay long India into the RBI; add banks on dips\.<\/p>/);
  // The desk call heads the page, so every thesis paragraph stays under Positioning.
  assert.match(html, /<h3 class="sub">Why<\/h3><p>The call: stay long India into the RBI\.<\/p><p>Breadth is broad\.<\/p>/);
  assert.match(html, /Invalidated if/);
  assert.match(html, /RBI policy decision/);
  // Overweights are listed before underweights.
  assert.ok(html.indexOf('>Auto<') < html.indexOf('>Metal<'));
});

test('renderDeskBody falls back to the first thesis paragraph and the watch list when the desk section failed', () => {
  const html = renderDeskBody({ markets: MARKETS, headlines: [], text: TEXT, board: BOARD, histories: [], desk: null });
  assert.match(html, /<p class="call-text">The call: stay long India into the RBI\.<\/p>/);
  assert.match(html, /<h3 class="sub">Why<\/h3><p>Breadth is broad\.<\/p>/, 'the paragraph used as the call is not repeated');
  assert.ok(!sectionOrder(html).includes('Trade ideas'));
  assert.ok(!sectionOrder(html).includes('Key levels'), 'no history, no levels table');
  assert.ok(sectionOrder(html).includes('What to watch'), 'the fallback is the watch list, not a calendar');
  assert.ok(!sectionOrder(html).includes('Calendar'));
  assert.match(html, /US CPI at 19:00 IST/);
});

test('renderDeskBody escapes model and feed text', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = renderDeskBody({
    markets: MARKETS,
    headlines: [],
    text: { ...TEXT, view: { ...TEXT.view, thesis: [evil] } },
    board: BOARD,
    histories: [],
    desk: { ideas: [{ title: evil, thesis: evil, invalidation: evil }], calendar: [{ when: evil, event: evil, why: evil }] },
  });
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('the daily report is built with the desk layout and one extra desk call', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    if (url.includes('finance.yahoo.com')) {
      const result = { meta: { regularMarketPrice: 101, chartPreviousClose: 100, currency: 'INR' }, timestamp: [1, 2, 3], indicators: { quote: [{ close: [99, 100, 101] }] } };
      return { ok: true, json: async () => ({ chart: { result: [result] } }) };
    }
    return { ok: true, text: async () => `<item><title>Markets rally as oil eases and rupee firms</title><link>https://n.example/1</link><pubDate>${new Date().toUTCString()}</pubDate></item>` };
  };
  const askAI = async (prompt, { role }) => {
    const kind = role === 'research' ? 'board'
      : prompt.includes('Write the market description') ? 'overview'
        : prompt.includes('most market-relevant stories') ? 'news'
          : prompt.includes('Write the trading desk plan') ? 'desk' : 'view';
    // A writer may ask again when a reply is short; record each section once, in order.
    if (kind === 'board' || calls.at(-1) !== kind) calls.push(kind);
    if (role === 'research') return '{"stance":"constructive","conviction":3,"points":["Nifty +1.00%"]}';
    if (prompt.includes('Write the market description')) return JSON.stringify({ title: 'Firm open', summary: 'Buy dips.', india: ['Nifty rose.'], global: ['US firm.'], macro: ['Rupee firmer.'] });
    if (prompt.includes('most market-relevant stories')) return JSON.stringify({ stories: [{ id: 1, analysis: 'Rates.' }] });
    if (prompt.includes('Write the trading desk plan')) return JSON.stringify(DESK);
    return JSON.stringify(TEXT.view);
  };
  const result = await generateMarketEdition({ askAI, env: {}, editionId: 'daily', now: new Date(Date.UTC(2026, 11, 1, 0, 0)), fetchImpl });
  assert.deepEqual(calls, ['board', 'board', 'board', 'overview', 'news', 'view', 'desk']);
  const page = result.renderPage('https://blogspro.in/briefings/daily/x.html');
  assert.match(page, /Daily strategy · 1 Dec 2026, 05:30 IST/);
  assert.match(page, /<h2>The call<\/h2>/);
  assert.match(page, /<h2>Key levels<\/h2>/);
  assert.match(page, /Nifty Bank/);
  assert.match(page, /Long private banks/);
  assert.match(page, /\.desk-call\{/, 'desk styles ride along with the page');
  assert.ok(result.snapshot.desk, 'the desk section is kept in the snapshot');
});

test('deskPrompt allows "Today" only when the source says so, else "Upcoming"', () => {
  const text = deskPrompt({ edition: getEdition('daily'), dateLabel: '2 Dec 2026, 05:30 IST', marketText: 'x', headlines: [], board: BOARD });
  assert.match(text, /"Today" only when the source says the event is today/);
  assert.match(text, /otherwise write "Upcoming"/);
  assert.doesNotMatch(text, /otherwise write "Today"/);
});

test('parseDesk keeps stated IST times, Today and Upcoming, and turns anything else into Upcoming', () => {
  const row = (when) => ({ when, event: 'US jobs data', why: 'Yields.' });
  const reply = JSON.stringify({
    ideas: [{ title: 'Idea', thesis: 'Why.', invalidation: 'When.' }],
    calendar: [row('10:00 IST'), row('today'), row('UPCOMING'), row('Friday'), row('4 Dec 2026'), row('9:15 ist')],
  });
  assert.deepEqual(parseDesk(reply).calendar.map((e) => e.when), ['10:00 IST', 'Today', 'Upcoming', 'Upcoming', 'Upcoming', '9:15 IST']);
});

test('parseDesk strips stock openings from invalidation conditions', () => {
  const idea = (invalidation) => ({ title: 'Idea', thesis: 'Why.', invalidation });
  const reply = JSON.stringify({ ideas: [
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
  const more = JSON.stringify({ ideas: [idea('If metals rebound for a week.'), idea('Nifty 50 closes above its one-month high.')] });
  assert.deepEqual(parseDesk(more).ideas.map((i) => i.invalidation), [
    'metals rebound for a week.',
    'Nifty 50 closes above its one-month high.',
  ]);
});

test('deskPrompt asks for the invalidation condition alone', () => {
  const text = deskPrompt({ edition: getEdition('daily'), dateLabel: 'x', marketText: 'x', headlines: [], board: BOARD });
  assert.match(text, /the condition alone/);
});
