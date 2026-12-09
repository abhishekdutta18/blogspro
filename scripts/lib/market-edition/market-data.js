/**
 * Market data for the editions — last price and day change per instrument from Yahoo Finance's chart API.
 * These numbers are rendered straight into the page; the writer model sees them as data and is told not
 * to invent others. An instrument that fails to load is reported as unavailable, never guessed.
 */

import { EXCHANGES, dayLabel, exchangeStatus, tradingCalendarText } from './exchange-calendar.js';

const CHART_URL = 'https://query2.finance.yahoo.com/v8/finance/chart/';
const REQUEST_TIMEOUT_MS = 8000;

export const INSTRUMENT_GROUPS = Object.freeze([
  {
    id: 'india',
    title: 'India',
    instruments: [
      { symbol: '^NSEI', name: 'Nifty 50', exchange: 'NSE' },
      { symbol: '^BSESN', name: 'Sensex', exchange: 'NSE' },
      { symbol: '^NSEBANK', name: 'Nifty Bank', exchange: 'NSE' },
      { symbol: '^CNXIT', name: 'Nifty IT', exchange: 'NSE' },
      { symbol: '^INDIAVIX', name: 'India VIX', exchange: 'NSE' },
    ],
  },
  {
    id: 'sectors',
    title: 'NSE sectors',
    instruments: [
      { symbol: '^CNXFIN', name: 'Financials', exchange: 'NSE' },
      { symbol: '^CNXPSUBANK', name: 'PSU Bank', exchange: 'NSE' },
      { symbol: '^CNXAUTO', name: 'Auto', exchange: 'NSE' },
      { symbol: '^CNXPHARMA', name: 'Pharma', exchange: 'NSE' },
      { symbol: '^CNXFMCG', name: 'FMCG', exchange: 'NSE' },
      { symbol: '^CNXMETAL', name: 'Metal', exchange: 'NSE' },
      { symbol: '^CNXENERGY', name: 'Energy', exchange: 'NSE' },
      { symbol: '^CNXREALTY', name: 'Realty', exchange: 'NSE' },
    ],
  },
  {
    id: 'global',
    title: 'Global equities',
    instruments: [
      { symbol: '^GSPC', name: 'S&P 500', exchange: 'NYSE' },
      { symbol: '^IXIC', name: 'Nasdaq', exchange: 'NYSE' },
      { symbol: '^DJI', name: 'Dow Jones', exchange: 'NYSE' },
      { symbol: '^FTSE', name: 'FTSE 100', exchange: 'LSE' },
      { symbol: '^N225', name: 'Nikkei 225', exchange: 'JPX' },
      { symbol: '^HSI', name: 'Hang Seng', exchange: 'HKEX' },
    ],
  },
  {
    id: 'macro',
    title: 'Currencies and commodities',
    instruments: [
      { symbol: 'USDINR=X', name: 'USD/INR', unit: 'INR per USD' },
      { symbol: 'BZ=F', name: 'Brent crude', unit: 'USD per barrel' },
      { symbol: 'GC=F', name: 'Gold', unit: 'USD per troy ounce' },
      { symbol: 'BTC-USD', name: 'Bitcoin', unit: 'USD' },
    ],
  },
]);

// Index levels are points; Yahoo still reports the listing currency for them (INR for ^NSEI), which led editions to
// write "Nifty at 25,819 rupees". Instruments that are not indices carry their own `unit` above.
const UNIT_BY_SYMBOL = Object.freeze(
  Object.fromEntries(INSTRUMENT_GROUPS.flatMap((g) => g.instruments).filter((i) => i.unit).map((i) => [i.symbol, i.unit])),
);

/**
 * The unit a quote's price is in: the instrument's declared unit, "points" for an index, else its currency.
 * Looked up by symbol so snapshots saved before units existed still read correctly.
 * @param {{ symbol?: string, currency?: string }} quote
 * @returns {string}
 */
export function quoteUnit(quote) {
  const symbol = String(quote.symbol || '');
  if (UNIT_BY_SYMBOL[symbol]) return UNIT_BY_SYMBOL[symbol];
  if (symbol.startsWith('^')) return 'points';
  return quote.currency || '';
}

/** A positive finite number, else null (Yahoo reports an unknown day high/low as 0). */
const positiveOrNull = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Quote fields from one chart response, or null when it has no usable price.
 * With range=1d, chartPreviousClose is the previous session's close, so the change is the day's move.
 * Day high, low and open are null when Yahoo does not report them.
 */
export function parseChart(json) {
  const result = json?.chart?.result?.[0];
  const meta = result?.meta;
  const price = Number(meta?.regularMarketPrice);
  const prevClose = Number(meta?.chartPreviousClose);
  if (!Number.isFinite(price) || price <= 0) return null;
  const hasPrev = Number.isFinite(prevClose) && prevClose > 0;
  const change = hasPrev ? price - prevClose : null;
  return {
    price,
    prevClose: hasPrev ? prevClose : null,
    change,
    changePct: hasPrev ? (change / prevClose) * 100 : null,
    currency: typeof meta.currency === 'string' ? meta.currency : '',
    asOf: Number.isFinite(meta.regularMarketTime) ? meta.regularMarketTime * 1000 : null,
    exchangeTz: typeof meta.exchangeTimezoneName === 'string' ? meta.exchangeTimezoneName : 'UTC',
    dayHigh: positiveOrNull(meta.regularMarketDayHigh),
    dayLow: positiveOrNull(meta.regularMarketDayLow),
    open: positiveOrNull(result?.indicators?.quote?.[0]?.open?.[0]),
  };
}

const DAILY = 'interval=1d&range=1d';

/**
 * The span a quote's change covers. Editions compare with the previous close; the weekly report asks Yahoo for
 * five daily bars, whose chartPreviousClose is the close before the first bar, so the change is week over week.
 * `text` is the prompt wording, `column` the table header, `caption` the bar-chart caption.
 */
export const PERIODS = Object.freeze({
  session: Object.freeze({ id: 'session', query: DAILY, text: 'vs previous close', column: 'Day', caption: 'last session vs previous close' }),
  week: Object.freeze({ id: 'week', query: 'interval=1d&range=5d', text: 'over the last 5 sessions', column: 'Week', caption: 'last 5 sessions' }),
});
export const INTRADAY = 'interval=5m&range=1d'; // same quote fields as DAILY, plus today's 5-minute bars

// `points` are the response's bars ([{ t, close }]): one for DAILY, the session so far for INTRADAY.
// `withBars` also attaches the full OHLC bars (parseBars) for callers that work out a session's figures.
async function fetchQuote(instrument, fetchImpl, query = DAILY, withBars = false) {
  const url = `${CHART_URL}${encodeURIComponent(instrument.symbol)}?${query}`;
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const quote = parseChart(json);
    if (!quote) throw new Error('no price in response');
    const bars = withBars ? { bars: parseBars(json) } : {};
    return { ...instrument, ...quote, points: parseHistory(json), ...bars, ok: true };
  } catch (error) {
    console.warn(`⚠️ [Edition] Quote unavailable for ${instrument.symbol}: ${error.message}`);
    return { ...instrument, ok: false };
  }
}

/** Quotes for any instrument list ([{ symbol, ... }]), in order; failed ones carry ok:false. */
export function fetchQuotes(instruments, { fetchImpl = fetch, query = DAILY, withBars = false } = {}) {
  return Promise.all(instruments.map((i) => fetchQuote(i, fetchImpl, query, withBars)));
}

// One-month daily closes drawn as line charts (one chart each: different scales never share an axis).
export const HISTORY_INSTRUMENTS = Object.freeze([
  { symbol: '^NSEI', name: 'Nifty 50', exchange: 'NSE' },
  { symbol: '^GSPC', name: 'S&P 500', exchange: 'NYSE' },
]);

/** Daily closes from a chart response as [{ t (ms), close }], skipping null bars. */
export function parseHistory(json) {
  const result = json?.chart?.result?.[0];
  const stamps = Array.isArray(result?.timestamp) ? result.timestamp : [];
  const closes = result?.indicators?.quote?.[0]?.close || [];
  return stamps
    .map((t, i) => ({ t: t * 1000, close: Number(closes[i]) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.close) && p.close > 0);
}

/**
 * Every bar of a chart response as [{ t (ms), open, high, low, close }], skipping bars without a close.
 * A bar missing its open, high or low takes its close, so a bar always has all four.
 * @param {unknown} json
 * @returns {Array<{ t: number, open: number, high: number, low: number, close: number }>}
 */
export function parseBars(json) {
  const result = json?.chart?.result?.[0];
  const stamps = Array.isArray(result?.timestamp) ? result.timestamp : [];
  const q = result?.indicators?.quote?.[0] || {};
  const at = (series, i) => positiveOrNull(Array.isArray(series) ? series[i] : null);
  return stamps.flatMap((t, i) => {
    const close = at(q.close, i);
    if (!Number.isFinite(t) || close === null) return [];
    return [{ t: t * 1000, open: at(q.open, i) ?? close, high: at(q.high, i) ?? close, low: at(q.low, i) ?? close, close }];
  });
}

/** One-month history per instrument (HISTORY_INSTRUMENTS by default); a failed fetch yields an empty series. */
export async function fetchHistories({ fetchImpl = fetch, instruments = HISTORY_INSTRUMENTS } = {}) {
  return Promise.all(instruments.map(async (instrument) => {
    const url = `${CHART_URL}${encodeURIComponent(instrument.symbol)}?interval=1d&range=1mo`;
    try {
      const res = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { ...instrument, points: parseHistory(await res.json()) };
    } catch (error) {
      console.warn(`⚠️ [Edition] History unavailable for ${instrument.symbol}: ${error.message}`);
      return { ...instrument, points: [] };
    }
  }));
}

/** Every group with its quotes, fetched in parallel. Failed instruments carry ok:false. */
export async function fetchMarketSnapshot({ fetchImpl = fetch, period = PERIODS.session } = {}) {
  return Promise.all(
    INSTRUMENT_GROUPS.map(async (group) => ({
      id: group.id,
      title: group.title,
      quotes: await Promise.all(group.instruments.map((i) => fetchQuote(i, fetchImpl, period.query))),
    })),
  );
}

const LAST_TRADE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
});

/** "Fri 20 Nov, 03:05 IST" for a quote time, or '' when unknown. */
export function formatLastTrade(ms) {
  return Number.isFinite(ms) ? `${LAST_TRADE.format(new Date(ms)).replace(/,? at /, ', ')} IST` : '';
}

// A quote older than this is treated as a closed session rather than live trading.
const LIVE_WINDOW_MS = 90 * 60 * 1000;

/** Day of a timestamp in the exchange's own timezone ("Fri 20 Nov"), falling back to UTC for unknown zones. */
function sessionDay(ms, timeZone) {
  const opts = { weekday: 'short', day: 'numeric', month: 'short' };
  try {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone }).format(new Date(ms)).replace(',', '');
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(new Date(ms)).replace(',', '');
  }
}

const CLOSED_REASON = Object.freeze({
  'after-close': () => 'closed for the day',
  'pre-open': () => 'not open yet today',
  lunch: () => 'lunch break',
  weekend: () => 'closed for the weekend',
  holiday: (s) => `closed today for ${s.holiday}`,
});

/**
 * Status of a quote for the prompt and the homepage. With an exchange (see exchange-calendar.js) the calendar
 * decides: "live" only while the exchange is in session and the quote is fresh, otherwise why it is closed and its
 * last completed session. Without one (FX, crypto, futures trade round the clock) freshness decides, as before.
 */
export function marketStatus(quote, now = Date.now()) {
  if (!Number.isFinite(quote.asOf)) return 'status unknown';
  const fresh = now - quote.asOf <= LIVE_WINDOW_MS;
  if (!EXCHANGES[quote.exchange]) return fresh ? 'live' : `closed, ${sessionDay(quote.asOf, quote.exchangeTz)} session`;
  const status = exchangeStatus(quote.exchange, now);
  if (status.state === 'open') return fresh ? 'live' : 'in session, quote delayed';
  return `${CLOSED_REASON[status.state](status)}, last session ${dayLabel(status.lastSession)}`;
}

/** Latest quote time in a group (ms), or null. */
export function latestQuoteTime(group) {
  const times = group.quotes.filter((q) => q.ok && Number.isFinite(q.asOf)).map((q) => q.asOf);
  return times.length ? Math.max(...times) : null;
}

/** "- US 10Y: 4.21% (+3.0 bp vs previous close; live)": yields in percent, changes in basis points. */
function yieldLine(q, now, period) {
  const change = q.changeBp === null || q.changeBp === undefined
    ? 'change n/a'
    : `${q.changeBp >= 0 ? '+' : ''}${q.changeBp.toFixed(1)} bp ${q.changeBasis || period.text}`;
  return `- ${q.name}: ${q.price.toFixed(2)}% (${change}; ${q.status || marketStatus(q, now)})`;
}

/** Prompt data: the trading calendar, then each group's quotes with their live/closed status. */
export function snapshotToText(groups, now = Date.now(), period = PERIODS.session) {
  const quotes = groups
    .map((group) => {
      const lines = group.quotes.map((q) => {
        if (!q.ok) return `- ${q.name}: unavailable`;
        if (q.kind === 'yield') return yieldLine(q, now, period);
        const move = q.changePct === null ? 'change n/a' : `${q.changePct >= 0 ? '+' : ''}${q.changePct.toFixed(2)}% ${period.text}`;
        return `- ${q.name}: ${q.price.toFixed(2)} ${quoteUnit(q)} (${move}; ${marketStatus(q, now)})`;
      });
      return [`${group.title}:`, ...lines, ...(group.notes || []).map((n) => `- ${n}`)].join('\n');
    })
    .join('\n\n');
  return [tradingCalendarText(now), quotes].filter(Boolean).join('\n\n');
}
