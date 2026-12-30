/**
 * Data for the 08:00 IST morning brief: the markets that are open while it is written. At that hour Seoul, Shanghai,
 * Hong Kong, Taipei and Sydney are in session and Tokyo has just started its lunch break, while India, Europe and the
 * US cash market are shut. The exchange calendar decides which are open, so on a holiday a market is reported as
 * closed and its news is not searched for.
 * The detail behind each overseas index (sectors, breadth, volatility, companies, currencies) is in global-depth.js,
 * which the homepage Markets table shares.
 * GIFT Nifty has no quote here: Yahoo does not carry it and NSE's live API refuses the VPS (see nse-internals.js). It
 * reaches the writer only through headlines.
 */
import { exchangeStatus } from './exchange-calendar.js';
import {
  ALUMINIUM, ASIA_DEPTH_GROUP, ASIA_GROUP, ASIA_SECTORS_GROUP, ASIA_STOCKS_GROUP, EUROPE_GROUP, EUROPE_SECTORS_GROUP,
  EUROPE_STOCKS_GROUP, FX_GROUP, INDIA_ADR_GROUP, INDIA_STOCKS_GROUP, SOUTHEAST_ASIA_GROUP, US_CREDIT_GROUP, US_RISK_GROUP, US_SECTORS_GROUP, US_STOCKS_GROUP,
} from './global-depth.js';
import { HISTORY_INSTRUMENTS, INSTRUMENT_GROUPS, fixed, marketStatus, moveText } from './market-data.js';
import { cashFlowsNote } from './cash-flows.js';
import { contributionNote, sessionPathNote } from './index-drivers.js';
import { taiwanFlowsNote } from './taiwan-flows.js';

export { ASIA_GROUP };

/** Near round-the-clock contracts, so they show how US equities have moved since the cash close. */
export const US_FUTURES_GROUP = Object.freeze({
  id: 'us-futures',
  title: 'US index futures',
  instruments: Object.freeze([
    { symbol: 'ES=F', name: 'S&P 500 futures', unit: 'points' },
    { symbol: 'NQ=F', name: 'Nasdaq 100 futures', unit: 'points' },
  ].map(Object.freeze)),
});

const MOVED_SYMBOLS = new Set([ASIA_GROUP, EUROPE_GROUP].flatMap((g) => g.instruments).map((i) => i.symbol));
const EXTRA_COMMODITIES = Object.freeze([
  { symbol: 'CL=F', name: 'WTI crude', unit: 'USD per barrel' },
  { symbol: 'HG=F', name: 'Copper', unit: 'USD per pound' },
  ALUMINIUM,
].map(Object.freeze));

/** A shared group as the brief shows it: Asia and Europe have their own groups, leaving "global" with the US indices. */
function sharedGroup(id) {
  const group = INSTRUMENT_GROUPS.find((g) => g.id === id);
  if (id === 'global') return { ...group, title: 'US indices', instruments: group.instruments.filter((i) => !MOVED_SYMBOLS.has(i.symbol)) };
  return id === 'macro' ? { ...group, instruments: [...group.instruments, ...EXTRA_COMMODITIES] } : group;
}

// The indices the brief may make a sector call on.
export const CALL_SYMBOLS = Object.freeze(['^NSEBANK', '^CNXIT', ...sharedGroup('sectors').instruments.map((i) => i.symbol)]);

/** Asia (open now), the US and Europe (last close), then India, currencies and commodities. */
export const MORNING_GROUPS = Object.freeze([
  ASIA_GROUP, ASIA_DEPTH_GROUP, ASIA_SECTORS_GROUP, ASIA_STOCKS_GROUP, SOUTHEAST_ASIA_GROUP,
  US_FUTURES_GROUP, sharedGroup('global'), US_RISK_GROUP, US_SECTORS_GROUP, US_STOCKS_GROUP, US_CREDIT_GROUP, INDIA_ADR_GROUP,
  EUROPE_GROUP, EUROPE_SECTORS_GROUP, EUROPE_STOCKS_GROUP,
  sharedGroup('india'), sharedGroup('sectors'), INDIA_STOCKS_GROUP, FX_GROUP, sharedGroup('macro'),
]);

/** One-month charts: a benchmark for each region the brief covers. */
export const MORNING_HISTORY = Object.freeze([
  ...HISTORY_INSTRUMENTS,
  ...['^N225', '^HSI', '^KS11'].map((symbol) => ASIA_GROUP.instruments.find((i) => i.symbol === symbol)),
  EUROPE_GROUP.instruments[0],
]);

/** The benchmarks given a longer view (market-trends.js): each needs a year of sound daily closes on Yahoo, so no currencies. */
const TREND_SYMBOLS = Object.freeze([
  '^NSEI', '^NSEBANK', '^GSPC', '^IXIC', '^RUT', '^SOX', '^N225', '^KS11', '^HSI', '000001.SS', '^TWII', '^AXJO', '^STI',
  '^STOXX50E', '^GDAXI', '^FTSE', 'BZ=F', 'GC=F',
]);
export const MORNING_TRENDS = Object.freeze(MORNING_GROUPS.flatMap((g) => g.instruments).filter((i) => TREND_SYMBOLS.includes(i.symbol)));

const INR_PRICE = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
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

const RANKED_GROUPS = new Set([ASIA_SECTORS_GROUP, EUROPE_SECTORS_GROUP, ASIA_STOCKS_GROUP, US_SECTORS_GROUP, US_STOCKS_GROUP, INDIA_ADR_GROUP, INDIA_STOCKS_GROUP, EUROPE_STOCKS_GROUP].map((g) => g.id));

/** "4 of 11 rose. Strongest: US Energy +1.26%. Weakest: US Communication Services -1.16%." or null. */
export function moversNote(group) {
  const moved = group.quotes.filter((q) => q.ok && Number.isFinite(q.changePct));
  if (moved.length < 2) return null;
  const ranked = [...moved].sort((a, b) => b.changePct - a.changePct);
  const named = (q) => `${q.name} ${moveText(q)}`;
  return `${moved.filter((q) => q.changePct > 0).length} of ${moved.length} rose. Strongest: ${named(ranked[0])}. Weakest: ${named(ranked.at(-1))}.`;
}

/** Whether the average US stock kept up with the index, and near-term against three-month implied volatility. */
export function usRiskNotes(groups) {
  const quotes = new Map(groups.flatMap((g) => g.quotes).filter((q) => q.ok).map((q) => [q.symbol, q]));
  const [equal, index, vix, vix3m] = ['^SPXEW', '^GSPC', '^VIX', '^VIX3M'].map((symbol) => quotes.get(symbol));
  return [
    equal && index && moveText(equal) && moveText(index) && `Equal-weight S&P 500 ${moveText(equal)} against ${moveText(index)} for the index.`,
    vix && vix3m && `VIX ${fixed(vix.price)} against ${fixed(vix3m.price)} for the 3-month VIX.`,
  ].filter(Boolean);
}

const FUTURES_NOTE = 'Futures trade above the index by the cost of carry: read their move from their own previous close, not the gap to the index.';

/** The contract the S&P futures quote is for and its gap to the index, which is mostly interest until expiry. */
export function futuresNote(groups) {
  const quotes = groups.flatMap((g) => g.quotes).filter((q) => q.ok);
  const [future, index] = ['ES=F', '^GSPC'].map((symbol) => quotes.find((q) => q.symbol === symbol));
  if (!future?.contract || !(future.prevClose > 0) || !(index?.price > 0)) return FUTURES_NOTE;
  const gap = future.prevClose - index.price;
  return `${FUTURES_NOTE} The S&P 500 contract is ${future.contract}; it settled ${fixed(gap, 0)} points (${fixed((gap / index.price) * 100)}%) above the index's last close.`;
}

const RANGED_SYMBOLS = Object.freeze(['^NSEI', '^NSEBANK']);

/** Where each main Indian index stands inside its session's range: a reversal does not show in the change from the last close. */
export function indiaRangeNotes(group) {
  return group.quotes
    .filter((q) => q.ok && RANGED_SYMBOLS.includes(q.symbol) && q.dayHigh > q.dayLow && q.prevClose > 0)
    .map((q) => {
      const from = (level) => { const move = (level / q.prevClose - 1) * 100; return `${move > 0 ? '+' : ''}${fixed(move)}%`; };
      return `${q.name} session range: high ${fixed(q.dayHigh)} (${from(q.dayHigh)}), low ${fixed(q.dayLow)} (${from(q.dayLow)}); last is ${fixed(q.dayHigh - q.price, 0)} points below the high.`;
    });
}

/** Brent in rupees: what an Indian refiner pays moves with both the barrel and the dollar. */
export function rupeeCrudeNote(group) {
  const [brent, rupee] = ['BZ=F', 'USDINR=X'].map((symbol) => group.quotes.find((q) => q.ok && q.symbol === symbol && Number.isFinite(q.changePct)));
  if (!brent || !rupee) return null;
  const move = ((1 + brent.changePct / 100) * (1 + rupee.changePct / 100) - 1) * 100;
  return `Brent in rupees: ₹${INR_PRICE.format(brent.price * rupee.price)} a barrel (${move > 0 ? '+' : ''}${fixed(move)}% after the move in USD/INR).`;
}

/** The morning edition as it applies at `now`: the pre-open framing is wrong once the NSE is trading. */
export function morningEdition(edition, now) {
  if (exchangeStatus('NSE', now).state !== 'open') return edition;
  return {
    ...edition,
    label: 'Market brief',
    focus: 'Written while India is trading. Lead with India\'s session so far and which sectors and heavyweights drive it, then what the finished Asian ' +
      'sessions, live European trade and US index futures add. Use the longer view (week, month, year) to say whether a move extends or breaks a trend.',
  };
}

/** The groups with their notes (shown on the page and in the prompt); a group without any is returned as it is. */
export function withSessionNotes(groups, now, { taiwanFlows = null, drivers = null, cash = null } = {}) {
  const quotes = groups.flatMap((g) => g.quotes);
  const notesFor = (group) => {
    if (group.id === ASIA_GROUP.id) return sessionNotes(group, now);
    if (group.id === ASIA_DEPTH_GROUP.id) return [taiwanFlowsNote(taiwanFlows)];
    if (group.id === US_RISK_GROUP.id) return usRiskNotes(groups);
    if (group.id === US_FUTURES_GROUP.id) return [futuresNote(groups)];
    if (group.id === 'india') {
      return [
        drivers && contributionNote(drivers.weights, quotes),
        drivers && sessionPathNote(drivers.bars, quotes.find((q) => q.symbol === '^NSEI')),
        ...indiaRangeNotes(group), cashFlowsNote(cash),
      ];
    }
    if (group.id === 'macro') return [rupeeCrudeNote(group)];
    return RANKED_GROUPS.has(group.id) ? [moversNote(group)] : [];
  };
  return groups.map((group) => {
    const notes = notesFor(group).filter(Boolean);
    return notes.length > 0 ? { ...group, notes } : group;
  });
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
const WEST_TITLES = Object.freeze(['Wall Street', 'US stocks', 'S&P 500', 'European stocks']);
// What moved crude, and what could move it back: India's largest import.
const OIL_TITLES = Object.freeze(['oil prices', 'crude oil', 'Brent']);
const INDIA_TITLES = Object.freeze(['GIFT Nifty', 'Sensex', 'Nifty 50']);
const SEARCH_WINDOW = 'when:12h';
// Google News returns fewer stories the more quoted titles a search combines: 11 gave none and 6 gave 8, while 3 gave
// 61 (30 Dec 2026).
const MAX_TITLES_PER_SEARCH = 4;
const MAIN_QUOTA = 5;
const WEST_QUOTA = 4;
const EXTRA_QUOTA = 2;
/** Headlines the brief keeps: more than the other editions, so the searches' places do not crowd out the general feeds. */
export const MORNING_HEADLINES = 28;

const newsSearch = (source, titles, quota, exclude = '') => Object.freeze({
  source,
  url: `https://news.google.com/rss/search?q=${encodeURIComponent(`(${titles.map((t) => `intitle:"${t}"`).join(' OR ')}) ${exclude}${SEARCH_WINDOW}`)}&hl=en-IN&gl=IN&ceid=IN:en`,
  aggregated: true,
  quota,
});

// Publishers whose own feeds carry a summary, which Google News leaves out: only those stories can be explained.
const DETAILED_FEEDS = Object.freeze([
  { source: 'BusinessLine', url: 'https://www.thehindubusinessline.com/markets/feeder/default.rss', quota: 3, section: '/markets/' }, // the feed also carries farm and company news
  { source: 'OilPrice.com', url: 'https://oilprice.com/rss/main', quota: 2, match: /\bcrude\b|\bbrent\b|oil prices?/i },
].map(Object.freeze));

/** News feeds for the morning brief: India's pre-open, how the US and Europe closed, oil, publishers with summaries, and the Asia-Pacific markets in session at `now` (if any). */
export function morningFeeds(now) {
  const inSession = Object.keys(NEWS_TITLES).filter((id) => ['open', 'lunch'].includes(exchangeStatus(id, now).state));
  const titles = inSession.length > 0 ? [...ASIA_WIDE_TITLES, ...inSession.flatMap((id) => NEWS_TITLES[id])] : [];
  const searches = Array.from({ length: Math.ceil(titles.length / MAX_TITLES_PER_SEARCH) }, (_, i) => (
    titles.slice(i * MAX_TITLES_PER_SEARCH, (i + 1) * MAX_TITLES_PER_SEARCH)));
  return [
    newsSearch('India pre-open', INDIA_TITLES, MAIN_QUOTA),
    newsSearch('US and Europe close', WEST_TITLES, WEST_QUOTA),
    newsSearch('Oil', OIL_TITLES, EXTRA_QUOTA, '-intitle:palm -intitle:outlook '),
    ...DETAILED_FEEDS,
    ...searches.map((group, i) => newsSearch('Asia markets', group, i === 0 ? MAIN_QUOTA : EXTRA_QUOTA)),
  ];
}
