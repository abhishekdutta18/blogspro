/**
 * instruments.js — the allowlist of symbols the market routes will quote.
 * Regenerate instruments.json with scripts/build-instruments.mjs (new listings change daily).
 */
import { readFileSync } from 'node:fs';
import { HttpError } from '../http.js';

export const MAX_SYMBOLS = 100;

/** Served when a request names no symbols: what the market pages show. */
export const DEFAULT_SYMBOLS = Object.freeze([
  'NIFTY50', 'BANKNIFTY', 'NIFTYMIDCAP50', 'NIFTYIT',
  'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY', 'TCS', 'AXISBANK', 'KOTAKBANK', 'WIPRO'
]);

export const INSTRUMENTS = Object.freeze(
  JSON.parse(readFileSync(new URL('./instruments.json', import.meta.url), 'utf8')).map(i => Object.freeze(i)));

const bySymbol = new Map(INSTRUMENTS.map(i => [i.symbol, i]));

/**
 * @param {string|null} csv comma separated symbols; empty means DEFAULT_SYMBOLS
 * @returns {typeof INSTRUMENTS[number][]}
 */
export function resolveSymbols(csv) {
  const asked = (csv || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  const wanted = asked.length ? [...new Set(asked)] : DEFAULT_SYMBOLS;
  if (wanted.length > MAX_SYMBOLS) throw new HttpError(400, `Ask for at most ${MAX_SYMBOLS} symbols.`);
  return wanted.map(symbol => {
    const instrument = bySymbol.get(symbol);
    // The input is not echoed back: it is untrusted text.
    if (!instrument) throw new HttpError(400, 'Unknown symbol.');
    return instrument;
  });
}
