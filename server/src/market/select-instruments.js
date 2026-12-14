/**
 * select-instruments.js — picks the public allowlist out of Upstox's NSE instrument file:
 * every listed share series and every index. Debt and derivatives are left out.
 */

const SHARE_SERIES = new Set(['EQ', 'BE', 'BZ', 'SM', 'ST']);

const isShare = item => item.segment === 'NSE_EQ' && SHARE_SERIES.has(item.instrument_type);
const isIndex = item => item.segment === 'NSE_INDEX' && item.instrument_type === 'INDEX';

/**
 * @param {object[]} master parsed instrument file
 * @param {Record<string, string>} aliases instrument_key → public symbol for indices the UI names
 * @returns {{symbol: string, key: string, name: string, kind: 'equity'|'index'}[]}
 */
export function selectInstruments(master, aliases) {
  const selected = master.filter(item => isShare(item) || isIndex(item)).map(item => {
    const index = isIndex(item);
    const fallback = index ? item.trading_symbol.replace(/\s+/g, '') : item.trading_symbol;
    return {
      symbol: (aliases[item.instrument_key] || fallback).toUpperCase(),
      key: item.instrument_key,
      name: item.name,
      kind: index ? 'index' : 'equity'
    };
  });

  const keys = new Set(selected.map(i => i.key));
  const missing = Object.keys(aliases).filter(key => !keys.has(key));
  if (missing.length) throw new Error(`Not in the instrument file: ${missing.join(', ')}`);

  const seen = new Set();
  for (const { symbol } of selected) {
    if (seen.has(symbol)) throw new Error(`Duplicate symbol: ${symbol}`);
    seen.add(symbol);
  }
  return selected;
}
