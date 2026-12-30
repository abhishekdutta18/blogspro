/**
 * The rows of the homepage Markets table, in display order: the 17 core instruments (5-minute file,
 * data/markets.json) and the wider set (15-minute files, data/markets/<group>.json) in one list, grouped by
 * asset class. Indices, sectors and companies are ordered by economy, India first, then the ten largest economies
 * by GDP, the euro area and the other Asia-Pacific markets. Core rows carry the build-time snapshot from data/marketData; wider rows start empty
 * (dashes in the table) because no snapshot of them is kept in the repo.
 */

// Asset-class ids match MarketAsset['category'] in data/marketData.ts, which the table filters on.
export const MARKET_CLASSES = Object.freeze([
  { id: 'indices', title: 'Equity indices', label: 'Indices' },
  { id: 'sectors', title: 'Sectors', label: 'Sectors' },
  { id: 'stocks', title: 'Large companies', label: 'Companies' },
  { id: 'forex', title: 'Currencies', label: 'Currencies' },
  { id: 'bonds', title: 'Rates and credit', label: 'Rates' },
  { id: 'commodities', title: 'Commodities', label: 'Commodities' },
  { id: 'crypto', title: 'Crypto', label: 'Crypto' },
]);

// The universe files group by 'fx' and 'rates'; the table's filter ids are older and stay as they are.
const CLASS_OF = Object.freeze({ indices: 'indices', sectors: 'sectors', stocks: 'stocks', fx: 'forex', rates: 'bonds', commodities: 'commodities', crypto: 'crypto' });

// India leads (the site's home market), then the ten largest economies by nominal GDP, then the euro area and the other Asia-Pacific markets.
export const ECONOMY_ORDER = Object.freeze(['IN', 'US', 'CN', 'JP', 'DE', 'UK', 'FR', 'IT', 'CA', 'BR', 'EU', 'HK', 'TW', 'KR', 'AU', 'SG', 'MY', 'ID']);

/** Classes listed by economy, whose rows also name their country. */
export const BY_ECONOMY = Object.freeze(new Set(['indices', 'sectors', 'stocks']));

/**
 * @param {{ core: Array<{symbol,name,group,region}>, extended: Array<{symbol,name,group,region}>,
 *   snapshot: Array<{symbol,price,change,isPositive,low,high,open}>, regions: Record<string,string> }} source
 * @returns {Array<{ id: string, title: string, rows: Array<{ symbol: string, name: string, cls: string,
 *   region: string, regionName: string, forecast: boolean, snapshot: null | { price: string, change: string, isPositive: boolean,
 *   range: string, open: string } }> }>} non-empty groups in MARKET_CLASSES order
 */
export function buildMarketGroups({ core, extended, snapshot, regions }) {
  const snapshotOf = new Map(snapshot.map((asset) => [asset.symbol, asset]));
  const toRow = (instrument) => {
    const snap = snapshotOf.get(instrument.symbol);
    return {
      symbol: instrument.symbol,
      name: instrument.name,
      cls: CLASS_OF[instrument.group],
      region: instrument.region,
      regionName: regions[instrument.region] ?? instrument.region,
      forecast: instrument.forecast !== false,
      snapshot: snap
        ? { price: snap.price, change: snap.change, isPositive: snap.isPositive, range: `${snap.low} – ${snap.high}`, open: snap.open }
        : null,
    };
  };
  const rows = [...core, ...extended].map(toRow);
  const economyRank = (row) => {
    const rank = ECONOMY_ORDER.indexOf(row.region);
    return rank === -1 ? ECONOMY_ORDER.length : rank;
  };
  return MARKET_CLASSES
    .map((cls) => {
      const members = rows.filter((row) => row.cls === cls.id);
      // Array.prototype.sort is stable, so core rows keep leading their economy.
      if (BY_ECONOMY.has(cls.id)) members.sort((a, b) => economyRank(a) - economyRank(b));
      return { id: cls.id, title: cls.title, rows: members };
    })
    .filter((group) => group.rows.length > 0);
}
