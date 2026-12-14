/**
 * search.js — finds allowlisted instruments by symbol or company name, from memory.
 */
import { DEFAULT_SYMBOLS } from './instruments.js';

const MAX_QUERY = 40;
const shown = new Set(DEFAULT_SYMBOLS);

/**
 * Order: the exact symbol, then symbol prefixes, then name matches. Within a group the symbols
 * the site shows come first, then shorter ones, then alphabetical.
 * @param {string|null} q
 * @param {readonly {symbol: string, name: string, kind: string}[]} instruments
 * @returns {{symbol: string, name: string, kind: string}[]}
 */
export function searchInstruments(q, instruments, limit = 10) {
  const text = (q ?? '').trim().toUpperCase();
  if (!text || text.length > MAX_QUERY) return [];
  const group = ({ symbol, name }) => {
    if (symbol === text) return 0;
    if (symbol.startsWith(text)) return 1;
    return name.toUpperCase().includes(text) ? 2 : null;
  };
  return instruments
    .flatMap(instrument => {
      const rank = group(instrument);
      return rank === null ? [] : [{ instrument, rank }];
    })
    .sort((a, b) => a.rank - b.rank
      || shown.has(b.instrument.symbol) - shown.has(a.instrument.symbol)
      || a.instrument.symbol.length - b.instrument.symbol.length
      || a.instrument.symbol.localeCompare(b.instrument.symbol))
    .slice(0, limit)
    .map(({ instrument: { symbol, name, kind } }) => ({ symbol, name, kind }));
}
