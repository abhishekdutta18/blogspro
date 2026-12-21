/**
 * market-api.js — reads the site's own read-only market routes (/api/market/*) and formats
 * what they return.
 */

async function read(path, fetchImpl) {
  const response = await fetchImpl(`/api/market/${path}`);
  const body = await response.json();
  if (!body.success) throw new Error(body.error || 'Market data is unavailable.');
  return body;
}

/** @param {string[]} symbols @param {typeof fetch} [fetchImpl] */
export function fetchQuotes(symbols, fetchImpl = (...args) => fetch(...args)) {
  return read(`quotes?${new URLSearchParams({ symbols: symbols.join(',') })}`, fetchImpl);
}

/** @param {typeof fetch} [fetchImpl] */
export function fetchStatus(fetchImpl = (...args) => fetch(...args)) {
  return read('status', fetchImpl);
}

/** @param {number|null} changePct */
export function formatChange(changePct) {
  if (!Number.isFinite(changePct)) return '—';
  return `${changePct >= 0 ? '▲' : '▼'} ${Math.abs(changePct).toFixed(2)}%`;
}

/** @param {{asOf: string, stale: boolean}} meta */
export function staleLabel({ asOf, stale }) {
  const time = new Date(asOf).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });
  return `${stale ? 'Stale · ' : ''}Updated ${time}`;
}
