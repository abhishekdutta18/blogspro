/**
 * The homepage sector heatmap, shaped from Wickline's /api/heatmap?market=IN: about 500 NSE stocks, each
 * { s: 'RELIANCE.NS', n, sec, p, c (% change today), m (market cap), ... }. Stocks are grouped by sector;
 * each sector carries its total cap (tile size), its cap-weighted change (tile colour) and its largest
 * stocks. Names pass through as plain strings: the page renders them with textContent.
 */

const TEXT_MAX = 80;
const DEFAULT_STOCKS_PER_SECTOR = 6;

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const shortText = (value) => (typeof value === 'string' && value.trim() && value.length <= TEXT_MAX ? value.trim() : null);
const symbolOf = (raw) => shortText(raw)?.replace(/\.(NS|BO)$/, '') ?? null;

function toStock(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = symbolOf(raw.s);
  const sector = shortText(raw.sec);
  if (!symbol || !sector || !isNumber(raw.c) || !isNumber(raw.m) || raw.m <= 0) return null;
  return { symbol, name: shortText(raw.n) ?? symbol, sector, price: isNumber(raw.p) ? raw.p : null, change: raw.c, cap: raw.m };
}

function toSector(name, stocks, stocksPerSector) {
  const cap = stocks.reduce((sum, s) => sum + s.cap, 0);
  const change = stocks.reduce((sum, s) => sum + s.change * s.cap, 0) / cap;
  const largest = [...stocks].sort((a, b) => b.cap - a.cap).slice(0, stocksPerSector);
  return { name, cap, change, count: stocks.length, stocks: largest.map(({ sector, ...stock }) => stock) };
}

function breadthOf(rows) {
  const changes = rows.map((r) => r?.c).filter(isNumber);
  return {
    advancers: changes.filter((c) => c > 0).length,
    decliners: changes.filter((c) => c < 0).length,
    unchanged: changes.filter((c) => c === 0).length,
  };
}

/**
 * { market, name, currency, updated, breadth, sectors: [{ name, cap, change, count, stocks }] }, largest
 * sector first, or null when the response is not a usable heatmap.
 */
export function shapeHeatmap(json, { stocksPerSector = DEFAULT_STOCKS_PER_SECTOR } = {}) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.rows)) return null;
  const stocks = json.rows.map(toStock).filter(Boolean);
  if (stocks.length === 0) return null;
  const bySector = new Map();
  for (const stock of stocks) bySector.set(stock.sector, [...(bySector.get(stock.sector) ?? []), stock]);
  const sectors = [...bySector].map(([name, list]) => toSector(name, list, stocksPerSector)).sort((a, b) => b.cap - a.cap);
  return {
    market: shortText(json.market) ?? 'IN',
    name: shortText(json.name) ?? 'India',
    currency: shortText(json.cur) ?? 'INR',
    updated: isNumber(json.updated) ? json.updated : null,
    breadth: breadthOf(json.rows),
    sectors,
  };
}
