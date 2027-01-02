/**
 * The homepage's wider market universe. The 17 core instruments (HOME_INSTRUMENTS in home-markets.js) stay on
 * the 5-minute timer and in data/markets.json; the instruments here refresh every 15 minutes into one small
 * file per group under data/markets/, covering the ten largest economies by nominal GDP: US, China, Germany,
 * Japan, India, UK, France, Italy, Canada, Brazil (India, Japan and the US lead with their core indices).
 *
 * `symbol` is the homepage label (letters and digits only, what frontend/src/lib/markets.js accepts),
 * `yahoo` the chart-API symbol, `style` a display style of home-markets.js, `region` a REGIONS key,
 * `hours` a MARKET_HOURS key of home-markets-schedule.js. Grain and softs futures are quoted in US cents.
 * `changeFromBars` measures the day's move from daily bars (home-markets.js); CSI 300 has only one, so it keeps Yahoo's.
 * Every Yahoo symbol was checked against the live endpoint before it was added; ^TOPX (Topix) returned 404
 * and TON-USD had an unreliable previous close, so neither is here.
 */

import { DEPTH_HOME_INSTRUMENTS } from './global-depth.js';

export const REGIONS = Object.freeze({
  US: 'United States', CN: 'China', DE: 'Germany', JP: 'Japan', IN: 'India', UK: 'United Kingdom',
  FR: 'France', IT: 'Italy', CA: 'Canada', BR: 'Brazil', EU: 'Euro area',
  HK: 'Hong Kong', TW: 'Taiwan', KR: 'South Korea', AU: 'Australia',
  SG: 'Singapore', ID: 'Indonesia', MY: 'Malaysia', GLOBAL: 'Global',
});

export const GROUPS = Object.freeze([
  { id: 'indices', title: 'Equity indices', file: 'indices.json' },
  { id: 'sectors', title: 'Sectors', file: 'sectors.json' },
  { id: 'stocks', title: 'Large companies', file: 'stocks.json' },
  { id: 'fx', title: 'Currencies', file: 'fx.json' },
  { id: 'rates', title: 'Rates and credit', file: 'rates.json' },
  { id: 'commodities', title: 'Commodities', file: 'commodities.json' },
  { id: 'crypto', title: 'Crypto', file: 'crypto.json' },
]);

const define = (group, rows) => rows.map((row) => Object.freeze({ ...row, group }));

/** The wider instruments that also get a daily forecast (scripts/publish-home-forecasts.js). */
export const EXTENDED_INSTRUMENTS = Object.freeze([
...define('indices', [
  { symbol: 'DJI', yahoo: '^DJI', name: 'Dow Jones', style: 'num', region: 'US', hours: 'US' },
  { symbol: 'RUT', yahoo: '^RUT', name: 'Russell 2000', style: 'num', region: 'US', hours: 'US' },
  { symbol: 'VIX', yahoo: '^VIX', name: 'VIX volatility', style: 'num', region: 'US', hours: 'US' },
  { symbol: 'SSEC', yahoo: '000001.SS', name: 'Shanghai Composite', style: 'num', region: 'CN', hours: 'CN', changeFromBars: true },
  { symbol: 'SZCOMP', yahoo: '399001.SZ', name: 'Shenzhen Component', style: 'num', region: 'CN', hours: 'CN', changeFromBars: true },
  { symbol: 'CSI300', yahoo: '000300.SS', name: 'CSI 300', style: 'num', region: 'CN', hours: 'CN' },
  { symbol: 'HSI', yahoo: '^HSI', name: 'Hang Seng', style: 'num', region: 'HK', hours: 'CN', changeFromBars: true },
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
 * Everything the 15-minute job publishes and the Markets table lists beside the core set: the instruments above plus the
 * sectors, companies and extra indices the 08:00 morning brief is written from (global-depth.js), which get no forecast.
 */
export const WIDER_INSTRUMENTS = Object.freeze([...EXTENDED_INSTRUMENTS, ...DEPTH_HOME_INSTRUMENTS]);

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
