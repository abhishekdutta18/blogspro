/**
 * routes/market.js — public, read-only market data.
 *
 *   GET /api/market/quotes?symbols=A,B   up to 100 allowlisted symbols (default: the UI set)
 *   GET /api/market/status               NSE, BSE and MCX
 *   GET /api/market/history?symbol=&range=   candles for one symbol (30 a minute and 200 in 30 minutes per address)
 *   GET /api/market/search?q=            allowlisted symbols matching q, from memory
 *
 * Every reply is {success, data, error, meta: {source, asOf, stale}}.
 */
import { HttpError, clientIp, log } from '../http.js';
import { INSTRUMENTS, DEFAULT_SYMBOLS, resolveSymbols } from '../market/instruments.js';
import { RANGES } from '../market/history.js';
import { searchInstruments } from '../market/search.js';

const PREFIX = '/api/market/';
const UNAVAILABLE = 'Market data is unavailable.';

function send(res, status, body, cacheControl) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify(body));
}

const DEFAULT_RANGE = '6M';
const ROUTES = Object.freeze(['quotes', 'status', 'history', 'search']);
const busy = () => new HttpError(429, 'Too many requests. Try again shortly.');

/** Validates the history query; throws before anything is asked upstream. */
function historyQuery(params) {
  const symbol = (params.get('symbol') ?? '').trim();
  if (!symbol || symbol.includes(',')) throw new HttpError(400, 'Name one symbol.');
  const range = params.get('range') || DEFAULT_RANGE;
  if (!RANGES.includes(range)) throw new HttpError(400, 'Unknown range.');
  const [instrument] = resolveSymbols(symbol);
  return { instrument, range };
}

function loader(ctx, route) {
  const params = ctx.url.searchParams;
  if (route === 'status') return () => ctx.market.status();
  if (route === 'quotes') {
    const selected = resolveSymbols(params.get('symbols'));
    return () => ctx.market.quotes(selected);
  }
  const { instrument, range } = historyQuery(params);
  return () => ctx.history.history(instrument, range, DEFAULT_SYMBOLS.includes(instrument.symbol));
}

async function view(ctx) {
  const route = ctx.url.pathname.slice(PREFIX.length);
  if (!ROUTES.includes(route)) throw new HttpError(404, 'Not found');
  if (ctx.req.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
  const ip = clientIp(ctx.req);
  if (!ctx.limits.market.allow(ip)) throw busy();
  if (route === 'search') {
    const results = searchInstruments(ctx.url.searchParams.get('q'), INSTRUMENTS);
    return { data: { results }, asOf: null, stale: false, source: 'allowlist', maxAge: 300 };
  }
  // The minute limit goes first, so a refused request does not use up the 30-minute allowance.
  if (route === 'history' && !(ctx.limits.history.allow(ip) && ctx.limits.historyWindow.allow(ip))) throw busy();
  if (!ctx.market) throw new HttpError(503, UNAVAILABLE);

  const load = loader(ctx, route);
  try {
    return { ...await load(), maxAge: route === 'history' ? 30 : 5 };
  } catch {
    // The service has already logged the cause.
    throw new HttpError(503, UNAVAILABLE);
  }
}

/** @returns {Promise<boolean>} true when the request was handled */
export async function handleMarket(ctx) {
  if (!ctx.url.pathname.startsWith(PREFIX)) return false;
  try {
    const { data, asOf, stale, source = 'upstox', maxAge } = await view(ctx);
    send(ctx.res, 200, { success: true, data, error: null, meta: { source, asOf, stale } }, `public, max-age=${maxAge}`);
  } catch (error) {
    const known = error instanceof HttpError;
    if (!known) log('error', 'Unhandled market error', { path: ctx.url.pathname, detail: error.stack });
    send(ctx.res, known ? error.status : 500, {
      success: false, data: null, error: known ? error.message : 'Something went wrong.',
      meta: { source: 'upstox', asOf: null, stale: false }
    }, 'no-store');
  }
  return true;
}
