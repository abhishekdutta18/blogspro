/**
 * Data for the 08:00 IST morning brief: the markets that are open while it is written. At that hour Seoul, Shanghai,
 * Hong Kong, Taipei and Sydney are in session and Tokyo has just started its lunch break, while India, Europe and the
 * US cash market are shut. The exchange calendar decides which are open, so on a holiday a market is reported as
 * closed and its news is not searched for.
 * GIFT Nifty has no quote here: Yahoo does not carry it and NSE's live API refuses the VPS (see nse-internals.js). It
 * reaches the writer only through headlines.
 */
import { exchangeStatus } from './exchange-calendar.js';
import { INSTRUMENT_GROUPS, marketStatus } from './market-data.js';

/**
 * Asia-Pacific indices. `changeFromBars`: Yahoo's own previous close was wrong for
 * the ASX 200 on 30 Dec 2026 (9,096.5 against a 9,078.0 close, so -0.34% for a -0.14% day); the daily bars were right.
 */
export const ASIA_GROUP = Object.freeze({
  id: 'asia',
  title: 'Asia-Pacific',
  changeFromBars: true,
  instruments: Object.freeze([
    { symbol: '^N225', name: 'Nikkei 225', exchange: 'JPX' },
    { symbol: '^KS11', name: 'Kospi', exchange: 'KRX' },
    { symbol: '000001.SS', name: 'Shanghai Composite', exchange: 'SSE', unit: 'points' },
    { symbol: '^HSI', name: 'Hang Seng', exchange: 'HKEX' },
    { symbol: '^TWII', name: 'Taiwan Taiex', exchange: 'TWSE' },
    { symbol: '^AXJO', name: 'S&P/ASX 200', exchange: 'ASX' },
  ].map(Object.freeze)),
});

/** Near round-the-clock contracts, so they show how US equities have moved since the cash close. */
export const US_FUTURES_GROUP = Object.freeze({
  id: 'us-futures',
  title: 'US index futures',
  instruments: Object.freeze([
    { symbol: 'ES=F', name: 'S&P 500 futures', unit: 'points' },
    { symbol: 'NQ=F', name: 'Nasdaq 100 futures', unit: 'points' },
  ].map(Object.freeze)),
});

const ASIA_SYMBOLS = new Set(ASIA_GROUP.instruments.map((i) => i.symbol));

/** The shared groups with Asia moved out of "Global equities" into its own group, plus US futures. */
export const MORNING_GROUPS = Object.freeze([
  ASIA_GROUP,
  US_FUTURES_GROUP,
  ...INSTRUMENT_GROUPS.map((group) => ({ ...group, instruments: group.instruments.filter((i) => !ASIA_SYMBOLS.has(i.symbol)) })),
]);

const CLOCK_IST = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/**
 * Which of a group's markets are open, as sentences for both the prompt and the page:
 * "Trading at 08:00 IST: Kospi, Hang Seng." then the lunch breaks, then each remaining market with its reason.
 */
export function sessionNotes(group, now) {
  const loaded = group.quotes.filter((q) => q.ok).map((q) => ({ name: q.name, status: marketStatus(q, now) }));
  const live = loaded.filter((q) => q.status === 'live');
  const lunch = loaded.filter((q) => q.status.startsWith('lunch break, price'));
  const others = loaded.filter((q) => !live.includes(q) && !lunch.includes(q));
  const names = (list) => list.map((q) => q.name).join(', ');
  return [
    live.length > 0 && `Trading at ${CLOCK_IST.format(new Date(now))} IST: ${names(live)}.`,
    lunch.length > 0 && `On a lunch break after this morning's session: ${names(lunch)}.`,
    ...others.map((q) => `${q.name}: ${q.status}.`),
  ].filter(Boolean);
}

/** The groups with the Asia-Pacific one carrying its session notes; the rest are returned as they are. */
export function withSessionNotes(groups, now) {
  return groups.map((group) => (group.id === ASIA_GROUP.id ? { ...group, notes: sessionNotes(group, now) } : group));
}

// Title matches only: a body match returns single-stock stories that mention the index in passing. "Nikkei" alone would
// match every story from the publisher Nikkei Asia. In order of how much each market moves India's open.
const NEWS_TITLES = Object.freeze({
  JPX: ['Nikkei 225'],
  KRX: ['Kospi'],
  HKEX: ['Hang Seng'],
  SSE: ['Shanghai Composite'],
  TWSE: ['Taiex'],
  ASX: ['ASX 200'],
});
const ASIA_WIDE_TITLES = Object.freeze(['Asian markets', 'Asian stocks']);
const INDIA_TITLES = Object.freeze(['GIFT Nifty', 'Sensex', 'Nifty 50']);
const SEARCH_WINDOW = 'when:12h';
// Google News returns fewer stories the more quoted titles a search combines: 11 gave none and 6 gave 8, while 3 gave
// 61 (30 Dec 2026).
const MAX_TITLES_PER_SEARCH = 4;
const MAIN_QUOTA = 5;
const EXTRA_QUOTA = 2;

const newsSearch = (source, titles, quota) => Object.freeze({
  source,
  url: `https://news.google.com/rss/search?q=${encodeURIComponent(`(${titles.map((t) => `intitle:"${t}"`).join(' OR ')}) ${SEARCH_WINDOW}`)}&hl=en-IN&gl=IN&ceid=IN:en`,
  aggregated: true,
  quota,
});

/** News searches for the morning brief: India's pre-open, and the Asia-Pacific markets in session at `now` (if any). */
export function morningFeeds(now) {
  const inSession = Object.keys(NEWS_TITLES).filter((id) => ['open', 'lunch'].includes(exchangeStatus(id, now).state));
  const titles = inSession.length > 0 ? [...ASIA_WIDE_TITLES, ...inSession.flatMap((id) => NEWS_TITLES[id])] : [];
  const searches = Array.from({ length: Math.ceil(titles.length / MAX_TITLES_PER_SEARCH) }, (_, i) => (
    titles.slice(i * MAX_TITLES_PER_SEARCH, (i + 1) * MAX_TITLES_PER_SEARCH)));
  return [
    newsSearch('India pre-open', INDIA_TITLES, MAIN_QUOTA),
    ...searches.map((group, i) => newsSearch('Asia markets', group, i === 0 ? MAIN_QUOTA : EXTRA_QUOTA)),
  ];
}
