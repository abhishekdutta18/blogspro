/**
 * The homepage's wider market universe. The 17 core instruments (HOME_INSTRUMENTS in home-markets.js) stay on
 * the 5-minute timer and in data/markets.json; the instruments here refresh every 15 minutes into one small
 * file per group under data/markets/, covering the ten largest economies by nominal GDP: US, China, Germany,
 * Japan, India, UK, France, Italy, Canada, Brazil (India, Japan and the US lead with their core indices).
 *
 * `symbol` is the homepage label (letters and digits only, what frontend/src/lib/markets.js accepts),
 * `yahoo` the chart-API symbol, `style` a display style of home-markets.js, `region` a REGIONS key,
 * `hours` a MARKET_HOURS key of home-markets-schedule.js. Grain and softs futures are quoted in US cents.
 * Every Yahoo symbol was checked against the live endpoint before it was added; ^TOPX (Topix) returned 404
 * and TON-USD had an unreliable previous close, so neither is here.
 */

export const REGIONS = Object.freeze({
  US: 'United States', CN: 'China', DE: 'Germany', JP: 'Japan', IN: 'India', UK: 'United Kingdom',
  FR: 'France', IT: 'Italy', CA: 'Canada', BR: 'Brazil', EU: 'Euro area', GLOBAL: 'Global',
  AU: 'Australia', KR: 'South Korea', MX: 'Mexico', ZA: 'South Africa', TR: 'Turkey', ID: 'Indonesia',
});

export const GROUPS = Object.freeze([
  { id: 'indices', title: 'Equity indices', file: 'indices.json' },
  { id: 'fx', title: 'Currencies', file: 'fx.json' },
  { id: 'commodities', title: 'Commodities', file: 'commodities.json' },
  { id: 'crypto', title: 'Crypto', file: 'crypto.json' },
]);

const define = (group, rows) => rows.map((row) => Object.freeze({ ...row, group }));

export const EXTENDED_INSTRUMENTS = Object.freeze([
...define('indices', [
  { symbol: 'DJI', yahoo: '^DJI', name: 'Dow Jones', style: 'num', region: 'US', hours: 'US' },
  { symbol: 'RUT', yahoo: '^RUT', name: 'Russell 2000', style: 'num', region: 'US', hours: 'US' },
  { symbol: 'VIX', yahoo: '^VIX', name: 'VIX volatility', style: 'num', region: 'US', hours: 'US' },
  { symbol: 'SSEC', yahoo: '000001.SS', name: 'Shanghai Composite', style: 'num', region: 'CN', hours: 'CN' },
  { symbol: 'SZCOMP', yahoo: '399001.SZ', name: 'Shenzhen Component', style: 'num', region: 'CN', hours: 'CN' },
  { symbol: 'CSI300', yahoo: '000300.SS', name: 'CSI 300', style: 'num', region: 'CN', hours: 'CN' },
  { symbol: 'HSI', yahoo: '^HSI', name: 'Hang Seng', style: 'num', region: 'CN', hours: 'CN' },
  { symbol: 'DAX', yahoo: '^GDAXI', name: 'DAX', style: 'num', region: 'DE', hours: 'EU' },
  { symbol: 'FTSE', yahoo: '^FTSE', name: 'FTSE 100', style: 'num', region: 'UK', hours: 'EU' },
  { symbol: 'CAC40', yahoo: '^FCHI', name: 'CAC 40', style: 'num', region: 'FR', hours: 'EU' },
  { symbol: 'FTSEMIB', yahoo: 'FTSEMIB.MI', name: 'FTSE MIB', style: 'num', region: 'IT', hours: 'EU' },
  { symbol: 'TSX', yahoo: '^GSPTSE', name: 'S&P/TSX Composite', style: 'num', region: 'CA', hours: 'US' },
  { symbol: 'BVSP', yahoo: '^BVSP', name: 'Bovespa', style: 'num', region: 'BR', hours: 'BR' },
  { symbol: 'STOXX50', yahoo: '^STOXX50E', name: 'Euro Stoxx 50', style: 'num', region: 'EU', hours: 'EU' },
]),
...define('fx', [
  { symbol: 'GBPUSD', yahoo: 'GBPUSD=X', name: 'GBP / USD', style: 'fx4', region: 'UK', hours: 'WEEK' },
  { symbol: 'USDJPY', yahoo: 'USDJPY=X', name: 'USD / JPY', style: 'fx2', region: 'JP', hours: 'WEEK' },
  { symbol: 'USDCNY', yahoo: 'USDCNY=X', name: 'USD / CNY', style: 'fx4', region: 'CN', hours: 'WEEK' },
  { symbol: 'USDCAD', yahoo: 'USDCAD=X', name: 'USD / CAD', style: 'fx4', region: 'CA', hours: 'WEEK' },
  { symbol: 'USDBRL', yahoo: 'USDBRL=X', name: 'USD / BRL', style: 'fx4', region: 'BR', hours: 'WEEK' },
  { symbol: 'USDCHF', yahoo: 'USDCHF=X', name: 'USD / CHF', style: 'fx4', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'AUDUSD', yahoo: 'AUDUSD=X', name: 'AUD / USD', style: 'fx4', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'EURGBP', yahoo: 'EURGBP=X', name: 'EUR / GBP', style: 'fx4', region: 'EU', hours: 'WEEK' },
  { symbol: 'EURJPY', yahoo: 'EURJPY=X', name: 'EUR / JPY', style: 'fx2', region: 'EU', hours: 'WEEK' },
  { symbol: 'JPYINR', yahoo: 'JPYINR=X', name: 'JPY / INR', style: 'fx4', region: 'JP', hours: 'WEEK' },
  { symbol: 'CNYINR', yahoo: 'CNYINR=X', name: 'CNY / INR', style: 'fx2', region: 'CN', hours: 'WEEK' },
]),
...define('commodities', [
  { symbol: 'SILVER', yahoo: 'SI=F', name: 'Silver (oz)', style: 'usd', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'PLATINUM', yahoo: 'PL=F', name: 'Platinum (oz)', style: 'usd', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'BRENT', yahoo: 'BZ=F', name: 'Brent crude', style: 'usd', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'NATGAS', yahoo: 'NG=F', name: 'Natural gas', style: 'usd', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'WHEAT', yahoo: 'ZW=F', name: 'Wheat (US¢/bu)', style: 'num', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'CORN', yahoo: 'ZC=F', name: 'Corn (US¢/bu)', style: 'num', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'SOYBEAN', yahoo: 'ZS=F', name: 'Soybeans (US¢/bu)', style: 'num', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'COFFEE', yahoo: 'KC=F', name: 'Coffee (US¢/lb)', style: 'num', region: 'GLOBAL', hours: 'WEEK' },
  { symbol: 'SUGAR', yahoo: 'SB=F', name: 'Sugar (US¢/lb)', style: 'num', region: 'GLOBAL', hours: 'WEEK' },
]),
...define('crypto', [
  { symbol: 'BNBUSDT', yahoo: 'BNB-USD', name: 'BNB', style: 'usd', region: 'GLOBAL', hours: 'ALWAYS' },
  { symbol: 'SOLUSDT', yahoo: 'SOL-USD', name: 'Solana (SOL)', style: 'usd', region: 'GLOBAL', hours: 'ALWAYS' },
  { symbol: 'XRPUSDT', yahoo: 'XRP-USD', name: 'XRP', style: 'usd4', region: 'GLOBAL', hours: 'ALWAYS' },
  { symbol: 'DOGEUSDT', yahoo: 'DOGE-USD', name: 'Dogecoin (DOGE)', style: 'usd4', region: 'GLOBAL', hours: 'ALWAYS' },
  { symbol: 'TRXUSDT', yahoo: 'TRX-USD', name: 'TRON (TRX)', style: 'usd4', region: 'GLOBAL', hours: 'ALWAYS' },
  { symbol: 'ADAUSDT', yahoo: 'ADA-USD', name: 'Cardano (ADA)', style: 'usd4', region: 'GLOBAL', hours: 'ALWAYS' },
  { symbol: 'AVAXUSDT', yahoo: 'AVAX-USD', name: 'Avalanche (AVAX)', style: 'usd', region: 'GLOBAL', hours: 'ALWAYS' },
  { symbol: 'LINKUSDT', yahoo: 'LINK-USD', name: 'Chainlink (LINK)', style: 'usd', region: 'GLOBAL', hours: 'ALWAYS' },
]),
]);

/**
 * Display names for the core instruments (HOME_INSTRUMENTS), so the homepage Markets table can list core and
 * extended instruments together (frontend/src/lib/marketRows.js). `rates` (the US 10-year yield) has no
 * extended file; it sits under the table's Rates tab.
 */
export const CORE_DISPLAY = Object.freeze([
  { symbol: 'NSE:NIFTY', name: 'Nifty 50', group: 'indices', region: 'IN' },
  { symbol: 'BSE:SENSEX', name: 'Sensex', group: 'indices', region: 'IN' },
  { symbol: 'NSE:BANKNIFTY', name: 'Bank Nifty', group: 'indices', region: 'IN' },
  { symbol: 'SPX', name: 'S&P 500', group: 'indices', region: 'US' },
  { symbol: 'IXIC', name: 'Nasdaq Composite', group: 'indices', region: 'US' },
  { symbol: 'NI225', name: 'Nikkei 225', group: 'indices', region: 'JP' },
  { symbol: 'USDINR', name: 'USD / INR', group: 'fx', region: 'IN' },
  { symbol: 'EURINR', name: 'EUR / INR', group: 'fx', region: 'IN' },
  { symbol: 'GBPINR', name: 'GBP / INR', group: 'fx', region: 'IN' },
  { symbol: 'EURUSD', name: 'EUR / USD', group: 'fx', region: 'EU' },
  { symbol: 'DXY', name: 'US Dollar Index', group: 'fx', region: 'US' },
  { symbol: 'GOLD', name: 'Gold (oz)', group: 'commodities', region: 'GLOBAL' },
  { symbol: 'USOIL', name: 'WTI crude', group: 'commodities', region: 'GLOBAL' },
  { symbol: 'COPPER', name: 'Copper (lb)', group: 'commodities', region: 'GLOBAL' },
  { symbol: 'US10Y', name: 'US 10-year yield', group: 'rates', region: 'US' },
  { symbol: 'BTCUSDT', name: 'Bitcoin (BTC)', group: 'crypto', region: 'GLOBAL' },
  { symbol: 'ETHUSDT', name: 'Ethereum (ETH)', group: 'crypto', region: 'GLOBAL' },
]);

/**
 * The 10-year government yields of other countries (the US one is core), published hourly by
 * scripts/publish-home-rates.js into data/markets/rates.json. `source` says where the figure comes from:
 * 'daily' official series (GOV:<region> in government-yields.js), 'monthly' OECD averages (monthly-yields.js id)
 * or 'aggregator' (aggregator-yields.js id). They are not Yahoo quotes, so they are not in EXTENDED_INSTRUMENTS.
 */
export const RATES_DISPLAY = Object.freeze([
  { symbol: 'IN10Y', name: 'India 10-year yield', region: 'IN', source: 'aggregator', key: 'in' },
  { symbol: 'CN10Y', name: 'China 10-year yield', region: 'CN', source: 'aggregator', key: 'cn' },
  { symbol: 'JP10Y', name: 'Japan 10-year yield', region: 'JP', source: 'daily', key: 'GOV:JP' },
  { symbol: 'DE10Y', name: 'Germany 10-year yield', region: 'DE', source: 'daily', key: 'GOV:DE' },
  { symbol: 'UK10Y', name: 'UK 10-year yield', region: 'UK', source: 'daily', key: 'GOV:UK' },
  { symbol: 'FR10Y', name: 'France 10-year yield', region: 'FR', source: 'monthly', key: 'fr' },
  { symbol: 'IT10Y', name: 'Italy 10-year yield', region: 'IT', source: 'monthly', key: 'it' },
  { symbol: 'CA10Y', name: 'Canada 10-year yield', region: 'CA', source: 'daily', key: 'GOV:CA' },
  { symbol: 'BR10Y', name: 'Brazil 10-year yield', region: 'BR', source: 'aggregator', key: 'br' },
  { symbol: 'AU10Y', name: 'Australia 10-year yield', region: 'AU', source: 'monthly', key: 'au' },
  { symbol: 'KR10Y', name: 'South Korea 10-year yield', region: 'KR', source: 'monthly', key: 'kr' },
  { symbol: 'MX10Y', name: 'Mexico 10-year yield', region: 'MX', source: 'monthly', key: 'mx' },
  { symbol: 'ID10Y', name: 'Indonesia 10-year yield', region: 'ID', source: 'aggregator', key: 'id' },
  { symbol: 'TR10Y', name: 'Turkey 10-year yield', region: 'TR', source: 'aggregator', key: 'tr' },
  { symbol: 'ZA10Y', name: 'South Africa 10-year yield', region: 'ZA', source: 'monthly', key: 'za' },
].map((row) => Object.freeze({ ...row, group: 'rates' })));
