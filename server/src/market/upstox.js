/**
 * upstox.js — the read-only Upstox calls the market routes need. There is deliberately
 * no order, portfolio or funds call here.
 */

const V2 = 'https://api.upstox.com/v2';
const V3 = 'https://api.upstox.com/v3';
const TIMEOUT_MS = 8_000;
const RATE_LIMIT_PAUSE_MS = 60_000;

/** @param {{token: string, fetchImpl: typeof fetch}} options */
export function createUpstoxClient({ token, fetchImpl }) {
  async function read(path, base = V2) {
    const response = await fetchImpl(`${base}${path}`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!response.ok) {
      const error = new Error(`Upstox answered HTTP ${response.status}`);
      if (response.status === 429) error.retryAfterMs = RATE_LIMIT_PAUSE_MS;
      throw error;
    }
    const body = await response.json();
    if (body?.status !== 'success' || !body.data) throw new Error('Upstox reply had no data');
    return body.data;
  }

  return {
    /** @param {string[]} keys at most 500 instrument keys */
    quotes: keys => read(`/market-quote/quotes?${new URLSearchParams({ instrument_key: keys.join(',') })}`),
    /** @param {'NSE'|'BSE'|'MCX'} exchange */
    status: exchange => read(`/market/status/${exchange}`),
    /** @returns {Promise<{candles: unknown[]}>} candle rows between two YYYY-MM-DD dates */
    candles: (key, unit, interval, to, from) =>
      read(`/historical-candle/${encodeURIComponent(key)}/${unit}/${interval}/${to}/${from}`, V3),
    /** @returns {Promise<{candles: unknown[]}>} today's candle rows */
    intraday: (key, unit, interval) =>
      read(`/historical-candle/intraday/${encodeURIComponent(key)}/${unit}/${interval}`, V3)
  };
}
