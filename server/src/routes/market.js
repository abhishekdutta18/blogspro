/**
 * routes/market.js — public, read-only market data.
 *
 *   GET /api/market/quotes?symbols=A,B   up to 100 allowlisted symbols (default: the UI set)
 *   GET /api/market/status               NSE, BSE and MCX
 *
 * Every reply is {success, data, error, meta: {source, asOf, stale}}.
 */
import { HttpError, clientIp, log } from '../http.js';
import { resolveSymbols } from '../market/instruments.js';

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

async function view(ctx) {
  const route = ctx.url.pathname.slice(PREFIX.length);
  if (route !== 'quotes' && route !== 'status') throw new HttpError(404, 'Not found');
  if (ctx.req.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
  if (!ctx.limits.market.allow(clientIp(ctx.req))) throw new HttpError(429, 'Too many requests. Try again shortly.');
  if (!ctx.market) throw new HttpError(503, UNAVAILABLE);

  const selected = route === 'quotes' ? resolveSymbols(ctx.url.searchParams.get('symbols')) : null;
  try {
    return await (selected ? ctx.market.quotes(selected) : ctx.market.status());
  } catch {
    // The service has already logged the cause.
    throw new HttpError(503, UNAVAILABLE);
  }
}

/** @returns {Promise<boolean>} true when the request was handled */
export async function handleMarket(ctx) {
  if (!ctx.url.pathname.startsWith(PREFIX)) return false;
  try {
    const { data, asOf, stale } = await view(ctx);
    send(ctx.res, 200, { success: true, data, error: null, meta: { source: 'upstox', asOf, stale } }, 'public, max-age=5');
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
