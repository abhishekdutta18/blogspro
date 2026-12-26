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
// US Treasury yields are listed in bond-market.js (which imports this file), so their unit is declared here.
export const TREASURY_YIELD_SYMBOLS = Object.freeze(['^IRX', '^FVX', '^TNX', '^TYX']);
const UNIT_BY_SYMBOL = Object.freeze({
  ...Object.fromEntries(INSTRUMENT_GROUPS.flatMap((g) => g.instruments).filter((i) => i.unit).map((i) => [i.symbol, i.unit])),
  ...Object.fromEntries(TREASURY_YIELD_SYMBOLS.map((symbol) => [symbol, '% yield'])),
});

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

const BASIS_POINTS = 100;

/**
 * Fixed-decimal text with the same rounding as the pages (Intl.NumberFormat, decimal ties round up), no grouping.
 * Number.prototype.toFixed rounds the binary value instead, so 92.145 gave "92.14" in the model's data while the
 * page printed "92.15", and the prose disagreed with its own tiles.
 */
const FIXED = new Map();
export function fixed(value, digits = 2) {
  if (!FIXED.has(digits)) FIXED.set(digits, new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }));
  return FIXED.get(digits).format(value);
}

/** True for a yield quote, whose change is a difference in percentage points and reads in basis points. */
export const isYieldQuote = (quote) => quote.kind === 'yield' || quoteUnit(quote) === '% yield';

/**
 * A quote's day move as text: "+8 bp" for a yield (percentage-point change times 100), "+1.16%" otherwise, or
 * null when the change is unknown. A yield's "% change" (4.90 up 1.16%) means nothing to a reader.
 */
export function moveText(quote, digits = 2) {
  if (!Number.isFinite(quote.changePct)) return null;
  const sign = (v) => (v > 0 ? '+' : v < 0 ? '-' : '');
  if (isYieldQuote(quote)) {
    const bp = Math.round(Math.abs(quote.change) * BASIS_POINTS); // symmetric: Math.round(-12.5) would give -12
    return `${bp === 0 ? '' : sign(quote.change)}${bp} bp`;
  }
  return `${sign(quote.changePct)}${fixed(Math.abs(quote.changePct), digits)}%`;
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
 * Groups in BAR_CHANGE_GROUPS instead fetch `barsQuery` and measure from the close `sessions` sessions before the
 * quote's own session (sessionChange).
 * `text` is the prompt wording, `column` the table header, `caption` the bar-chart caption.
 */
export const PERIODS = Object.freeze({
  session: Object.freeze({
    id: 'session', query: DAILY, barsQuery: 'interval=1d&range=5d', sessions: 1,
    text: 'vs previous close', column: 'Day', caption: 'last session vs previous close',
  }),
  week: Object.freeze({
    id: 'week', query: 'interval=1d&range=5d', barsQuery: 'interval=1d&range=1mo', sessions: 5,
    text: 'over the last 5 sessions', column: 'Week', caption: 'last 5 sessions',
  }),
});

/**
 * Groups whose change is read from daily bars rather than Yahoo's chartPreviousClose. For NSE/BSE symbols, after
 * the close Yahoo's previous close slipped a session back: 9 of 15 editions from 2 to 5 Dec 2026 printed the
 * wrong day move (2 Dec: Nifty -480.60 for a -223.25 day). US, Asian and commodity quotes matched every time,
 * and Yahoo's FX daily bars are unreliable (USD/INR 4 Dec: open 93.54, close 92.25), so the rest keep Yahoo's.
 */
const BAR_CHANGE_GROUPS = new Set(['india', 'sectors']);

export const INTRADAY = 'interval=5m&range=1d'; // same quote fields as DAILY, plus today's 5-minute bars

/** A timestamp's calendar date ("2026-12-02") in the exchange's timezone, falling back to UTC. */
export function exchangeDate(ms, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(new Date(ms));
  }
}

/**
 * The quote with its change measured from daily `bars`: against the close `sessions` sessions before the quote's
 * own session. The last bar is the quote's session when its date (exchange timezone) is the quote's date or later
 * (a futures evening session is filed under the next day's bar); a last bar dated earlier means the series stopped
 * a session early, so that bar is already the previous session. `open` comes from the quote's session bar (null
 * when the series lacks it). With no quote time or too few bars the change and open are unknown (null): Yahoo's
 * chartPreviousClose for a multi-day window is the close before that window, not a fallback worth showing
 * (^CNXFIN had one bar in a month on 7 Dec 2026, which made its "week" equal its day).
 * The bar's close is not compared with the price: for FX, crypto and VIX the daily bar lags the live price.
 * @param {{ price: number, asOf: number|null, exchangeTz?: string }} quote
 * @param {Array<{ t: number, open: number, close: number }>} bars daily bars in time order (parseBars)
 * @param {number} [sessions]
 */
export function sessionChange(quote, bars, sessions = 1) {
  const unknown = { ...quote, prevClose: null, change: null, changePct: null, open: null };
  if (!Array.isArray(bars) || bars.length === 0 || !Number.isFinite(quote.asOf)) return unknown;
  const timeZone = quote.exchangeTz || 'UTC';
  const last = bars[bars.length - 1];
  const holdsQuote = exchangeDate(last.t, timeZone) >= exchangeDate(quote.asOf, timeZone);
  const prior = holdsQuote ? bars.slice(0, -1) : bars;
  if (prior.length < sessions) return unknown;
  const prevClose = prior[prior.length - sessions].close;
  const change = quote.price - prevClose;
  return { ...quote, prevClose, change, changePct: (change / prevClose) * 100, open: holdsQuote ? last.open : null };
}

// A day move smaller than this (per cent) is a zero to be verified.
const ZERO_MOVE_PCT = 0.0001;

/**
 * A one-day quote whose move is zero, checked against the daily bars. Around an exchange's pre-open Yahoo gives the
 * last close as its own previous close (^HSI, 22 Dec 2026: "unchanged" after a 0.95% rise). The move is taken from
 * the last close dated before the quote's session; without one, or without an exchange (FX and futures daily bars
 * cannot settle it), the change is unknown rather than zero.
 */
async function verifiedFlat(quote, instrument, fetchImpl) {
  const unknown = { ...quote, prevClose: null, change: null, changePct: null };
  if (!instrument.exchange || !Number.isFinite(quote.asOf)) return unknown;
  try {
    const res = await fetchImpl(`${CHART_URL}${encodeURIComponent(instrument.symbol)}?${PERIODS.session.barsQuery}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const day = exchangeDate(quote.asOf, quote.exchangeTz);
    const prior = parseBars(await res.json()).filter((bar) => exchangeDate(bar.t, quote.exchangeTz) < day);
    if (prior.length === 0) return unknown;
    const prevClose = prior[prior.length - 1].close;
    const change = quote.price - prevClose;
    return { ...quote, prevClose, change, changePct: (change / prevClose) * 100 };
  } catch (error) {
    console.warn(`⚠️ [Edition] Previous close unverified for ${instrument.symbol}: ${error.message}`);
    return unknown;
  }
}

// `points` are the response's bars ([{ t, close }]): one for DAILY, the session so far for INTRADAY.
// `withBars` also attaches the full OHLC bars (parseBars) for callers that work out a session's figures.
// `sessions` (a PERIODS entry's) measures the change from the daily bars instead of Yahoo's previous close.
async function fetchQuote(instrument, fetchImpl, query = DAILY, withBars = false, sessions = 0) {
  const url = `${CHART_URL}${encodeURIComponent(instrument.symbol)}?${query}`;
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const parsed = parseChart(json);
    if (!parsed) throw new Error('no price in response');
    // Callers that ask for bars or a longer span work out their own previous close.
    const isZeroDay = !withBars && query === DAILY && parsed.changePct !== null && Math.abs(parsed.changePct) < ZERO_MOVE_PCT;
    const quote = sessions > 0 ? sessionChange(parsed, parseBars(json), sessions)
      : isZeroDay ? await verifiedFlat(parsed, instrument, fetchImpl) : parsed;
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

// A quote this much newer than the last daily candle belongs to a later session (a session lasts under 7 hours).
const NEW_SESSION_MS = 18 * 3_600_000;

/**
 * History points ending on the live quote. Yahoo's one-month series can stop a session before the quote (on
 * 2 Dec the daily's levels and the 08:00 IST Nifty chart said 26,150.55 while the quote said 25,893.25), so a
 * quote from a later session is appended and one from the same session replaces that session's close. An older
 * or failed quote, or a missing series, changes nothing. Shared by the daily's levels and the editions' line charts.
 */
export function withLatestClose(points, quote) {
  if (!Array.isArray(points)) return points;
  const last = points[points.length - 1];
  if (!last || !quote?.ok || !Number.isFinite(quote.price) || !Number.isFinite(quote.asOf) || quote.asOf <= last.t) return points;
  const latest = { t: quote.asOf, close: quote.price };
  return quote.asOf - last.t >= NEW_SESSION_MS ? [...points, latest] : [...points.slice(0, -1), latest];
}

/** Symbol → quote for every quote that loaded, across all groups. */
export function quotesBySymbol(markets) {
  return new Map((markets || []).flatMap((g) => g.quotes || []).filter((q) => q?.ok).map((q) => [q.symbol, q]));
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

/**
 * Daily history per instrument (HISTORY_INSTRUMENTS by default, one month unless `range` says otherwise, for
 * example '1y'); a failed fetch yields an empty series.
 */
export async function fetchHistories({ fetchImpl = fetch, instruments = HISTORY_INSTRUMENTS, range = '1mo' } = {}) {
  return Promise.all(instruments.map(async (instrument) => {
    const url = `${CHART_URL}${encodeURIComponent(instrument.symbol)}?interval=1d&range=${encodeURIComponent(range)}`;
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
      quotes: await Promise.all(group.instruments.map((i) => (BAR_CHANGE_GROUPS.has(group.id)
        ? fetchQuote(i, fetchImpl, period.barsQuery, false, period.sessions)
        : fetchQuote(i, fetchImpl, period.query)))),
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
 * Whether a quote predates its exchange's last session (today's, once it has opened). Yahoo can return to an
 * earlier session's close: on 24 Dec 2026 the NSE sectors went back to Wednesday's after serving Thursday's.
 */
export function isBehindSession(quote, now = Date.now()) {
  if (!EXCHANGES[quote.exchange] || !Number.isFinite(quote.asOf)) return false;
  const status = exchangeStatus(quote.exchange, now);
  const current = status.state === 'open' || status.state === 'lunch' ? status.date : status.lastSession;
  return exchangeDate(quote.asOf, EXCHANGES[quote.exchange].timeZone) < current;
}

/**
 * Status of a quote for the prompt and the homepage. With an exchange (see exchange-calendar.js) the calendar
 * decides: "live" only while the exchange is in session and the quote is fresh, otherwise why it is closed and its
 * last completed session (or the quote's own day when it is behind that session). Without one (FX, crypto, futures trade round the clock) freshness decides, as before.
 */
export function marketStatus(quote, now = Date.now()) {
  if (!Number.isFinite(quote.asOf)) return 'status unknown';
  const fresh = now - quote.asOf <= LIVE_WINDOW_MS;
  if (!EXCHANGES[quote.exchange]) return fresh ? 'live' : `closed, ${sessionDay(quote.asOf, quote.exchangeTz)} session`;
  const status = exchangeStatus(quote.exchange, now);
  const behind = isBehindSession(quote, now) ? `quote from ${sessionDay(quote.asOf, quote.exchangeTz)}` : '';
  if (status.state === 'open') return fresh ? 'live' : `in session, ${behind || 'quote delayed'}`;
  if (behind) return `${CLOSED_REASON[status.state](status)}, ${behind}`;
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
        const move = q.changePct === null ? 'change n/a' : `${moveText(q)} ${period.text}`;
        return `- ${q.name}: ${fixed(q.price)} ${quoteUnit(q)} (${move}; ${marketStatus(q, now)})`;
      });
      return [`${group.title}:`, ...lines, ...(group.notes || []).map((n) => `- ${n}`)].join('\n');
    })
    .join('\n\n');
  return [tradingCalendarText(now), quotes].filter(Boolean).join('\n\n');
}
