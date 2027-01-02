/**
 * Overseas depth shared by the 08:00 morning brief (morning-markets.js) and the homepage Markets table
 * (home-universe.js): sectors, volatility, breadth, large companies and currencies behind each market's headline
 * index. One list, so the two never show different instruments. Data only: the frontend build imports it.
 *
 * `symbol` is the Yahoo symbol. `home` marks what the homepage adds ({ symbol, group, region }); an instrument without
 * it is already on the homepage (home-markets.js or home-universe.js). `changeFromBars` measures the day's move from
 * daily bars, needed where Yahoo's previous close is wrong (ASX 200 on 30 Dec 2026, NSE after its close); it is left off
 * where Yahoo serves a single daily bar (S&P sectors, CSI 300, Hang Seng Tech).
 * Every symbol was checked against the live endpoint on 30 Dec 2026.
 */

const freeze = (rows) => Object.freeze(rows.map((row) => Object.freeze(row)));
const home = (symbol, group, region) => Object.freeze({ symbol, group, region });

export const ASIA_GROUP = Object.freeze({
  id: 'asia',
  title: 'Asia-Pacific',
  changeFromBars: true,
  instruments: freeze([
    { symbol: '^N225', name: 'Nikkei 225', exchange: 'JPX' },
    { symbol: '^KS11', name: 'Kospi', exchange: 'KRX', home: home('KOSPI', 'indices', 'KR') },
    { symbol: '000001.SS', name: 'Shanghai Composite', exchange: 'SSE', unit: 'points' },
    { symbol: '^HSI', name: 'Hang Seng', exchange: 'HKEX' },
    { symbol: '^TWII', name: 'Taiwan Taiex', exchange: 'TWSE', home: home('TAIEX', 'indices', 'TW') },
    { symbol: '^AXJO', name: 'S&P/ASX 200', exchange: 'ASX', home: home('ASX200', 'indices', 'AU') },
  ]),
});

export const ASIA_DEPTH_GROUP = Object.freeze({
  id: 'asia-depth',
  title: 'Asia: technology and mainland China',
  instruments: freeze([
    { symbol: '^KQ11', name: 'Kosdaq', exchange: 'KRX', changeFromBars: true, home: home('KOSDAQ', 'indices', 'KR') },
    { symbol: 'HSTECH.HK', name: 'Hang Seng Tech', exchange: 'HKEX', unit: 'points', home: home('HSTECH', 'indices', 'HK') },
    { symbol: '000300.SS', name: 'CSI 300', exchange: 'SSE', unit: 'points' },
    { symbol: '399001.SZ', name: 'Shenzhen Component', exchange: 'SSE', unit: 'points', changeFromBars: true },
  ]),
});

export const ASIA_STOCKS_GROUP = Object.freeze({
  id: 'asia-stocks',
  title: 'Asia: large companies (local currency)',
  changeFromBars: true,
  instruments: freeze([
    { symbol: '7203.T', name: 'Toyota', exchange: 'JPX', unit: 'JPY', home: home('TOYOTA', 'stocks', 'JP') },
    { symbol: '8035.T', name: 'Tokyo Electron', exchange: 'JPX', unit: 'JPY', home: home('TOKYOELEC', 'stocks', 'JP') },
    { symbol: '9984.T', name: 'SoftBank Group', exchange: 'JPX', unit: 'JPY', home: home('SOFTBANK', 'stocks', 'JP') },
    { symbol: '8306.T', name: 'Mitsubishi UFJ', exchange: 'JPX', unit: 'JPY', home: home('MUFG', 'stocks', 'JP') },
    { symbol: '005930.KS', name: 'Samsung Electronics', exchange: 'KRX', unit: 'KRW', home: home('SAMSUNG', 'stocks', 'KR') },
    { symbol: '000660.KS', name: 'SK Hynix', exchange: 'KRX', unit: 'KRW', home: home('SKHYNIX', 'stocks', 'KR') },
    { symbol: '2330.TW', name: 'TSMC', exchange: 'TWSE', unit: 'TWD', home: home('TSMC', 'stocks', 'TW') },
    { symbol: '0700.HK', name: 'Tencent', exchange: 'HKEX', unit: 'HKD', home: home('TENCENT', 'stocks', 'HK') },
    { symbol: '9988.HK', name: 'Alibaba', exchange: 'HKEX', unit: 'HKD', home: home('ALIBABA', 'stocks', 'HK') },
    { symbol: '600519.SS', name: 'Kweichow Moutai', exchange: 'SSE', unit: 'CNY', home: home('MOUTAI', 'stocks', 'CN') },
    { symbol: 'BHP.AX', name: 'BHP', exchange: 'ASX', unit: 'AUD', home: home('BHP', 'stocks', 'AU') },
    { symbol: 'CBA.AX', name: 'Commonwealth Bank', exchange: 'ASX', unit: 'AUD', home: home('CBA', 'stocks', 'AU') },
  ]),
});

export const US_RISK_GROUP = Object.freeze({
  id: 'us-risk',
  title: 'US: breadth, chips and volatility',
  instruments: freeze([
    { symbol: '^SPXEW', name: 'S&P 500 equal weight', exchange: 'NYSE', home: home('SPXEW', 'indices', 'US') },
    { symbol: '^RUT', name: 'Russell 2000', exchange: 'NYSE' },
    { symbol: '^SOX', name: 'Philadelphia Semiconductor', exchange: 'NYSE', home: home('SOX', 'indices', 'US') },
    { symbol: '^VIX', name: 'VIX', exchange: 'NYSE' },
    { symbol: '^VIX3M', name: '3-month VIX', exchange: 'NYSE', home: home('VIX3M', 'indices', 'US') },
  ]),
});

export const US_SECTORS_GROUP = Object.freeze({
  id: 'us-sectors',
  title: 'S&P 500 sectors',
  instruments: freeze([
    { symbol: '^SP500-45', name: 'US Technology', exchange: 'NYSE', home: home('SPXTECH', 'sectors', 'US') },
    { symbol: '^SP500-50', name: 'US Communication Services', exchange: 'NYSE', home: home('SPXCOMM', 'sectors', 'US') },
    { symbol: '^SP500-25', name: 'US Consumer Discretionary', exchange: 'NYSE', home: home('SPXDISC', 'sectors', 'US') },
    { symbol: '^SP500-30', name: 'US Consumer Staples', exchange: 'NYSE', home: home('SPXSTAPLES', 'sectors', 'US') },
    { symbol: '^SP500-40', name: 'US Financials', exchange: 'NYSE', home: home('SPXFIN', 'sectors', 'US') },
    { symbol: '^SP500-35', name: 'US Health Care', exchange: 'NYSE', home: home('SPXHEALTH', 'sectors', 'US') },
    { symbol: '^SP500-20', name: 'US Industrials', exchange: 'NYSE', home: home('SPXIND', 'sectors', 'US') },
    { symbol: '^GSPE', name: 'US Energy', exchange: 'NYSE', home: home('SPXENERGY', 'sectors', 'US') },
    { symbol: '^SP500-15', name: 'US Materials', exchange: 'NYSE', home: home('SPXMAT', 'sectors', 'US') },
    { symbol: '^SP500-55', name: 'US Utilities', exchange: 'NYSE', home: home('SPXUTIL', 'sectors', 'US') },
    { symbol: '^SP500-60', name: 'US Real Estate', exchange: 'NYSE', home: home('SPXREAL', 'sectors', 'US') },
  ]),
});

export const US_STOCKS_GROUP = Object.freeze({
  id: 'us-stocks',
  title: 'US: large companies (USD)',
  instruments: freeze([
    { symbol: 'NVDA', name: 'Nvidia', exchange: 'NYSE', unit: 'USD', home: home('NVDA', 'stocks', 'US') },
    { symbol: 'AAPL', name: 'Apple', exchange: 'NYSE', unit: 'USD', home: home('AAPL', 'stocks', 'US') },
    { symbol: 'MSFT', name: 'Microsoft', exchange: 'NYSE', unit: 'USD', home: home('MSFT', 'stocks', 'US') },
    { symbol: 'GOOGL', name: 'Alphabet', exchange: 'NYSE', unit: 'USD', home: home('GOOGL', 'stocks', 'US') },
    { symbol: 'AMZN', name: 'Amazon', exchange: 'NYSE', unit: 'USD', home: home('AMZN', 'stocks', 'US') },
    { symbol: 'META', name: 'Meta', exchange: 'NYSE', unit: 'USD', home: home('META', 'stocks', 'US') },
    { symbol: 'TSLA', name: 'Tesla', exchange: 'NYSE', unit: 'USD', home: home('TSLA', 'stocks', 'US') },
    { symbol: 'AVGO', name: 'Broadcom', exchange: 'NYSE', unit: 'USD', home: home('AVGO', 'stocks', 'US') },
  ]),
});

/** Indian companies' New York listings trade after India closes, so their move is news the Indian open has yet to price. */
export const INDIA_ADR_GROUP = Object.freeze({
  id: 'india-adrs',
  title: 'Indian companies listed in New York (USD)',
  instruments: freeze([
    { symbol: 'INFY', name: 'Infosys ADR', exchange: 'NYSE', unit: 'USD', home: home('INFY', 'stocks', 'IN') },
    { symbol: 'HDB', name: 'HDFC Bank ADR', exchange: 'NYSE', unit: 'USD', home: home('HDB', 'stocks', 'IN') },
    { symbol: 'IBN', name: 'ICICI Bank ADR', exchange: 'NYSE', unit: 'USD', home: home('IBN', 'stocks', 'IN') },
    { symbol: 'WIT', name: 'Wipro ADR', exchange: 'NYSE', unit: 'USD', home: home('WIT', 'stocks', 'IN') },
    { symbol: 'RDY', name: 'Dr. Reddy\'s ADR', exchange: 'NYSE', unit: 'USD', home: home('RDY', 'stocks', 'IN') },
  ]),
});

// Continental exchanges are not in exchange-calendar.js; the age of the quote decides their status.
export const EUROPE_GROUP = Object.freeze({
  id: 'europe',
  title: 'Europe',
  instruments: freeze([
    { symbol: '^STOXX50E', name: 'Euro Stoxx 50' },
    { symbol: '^STOXX', name: 'Stoxx Europe 600', home: home('STOXX600', 'indices', 'EU') },
    { symbol: '^GDAXI', name: 'DAX' },
    { symbol: '^FTSE', name: 'FTSE 100', exchange: 'LSE' },
    { symbol: '^FCHI', name: 'CAC 40' },
    { symbol: 'FTSEMIB.MI', name: 'FTSE MIB', unit: 'points' },
  ]),
});

export const EUROPE_STOCKS_GROUP = Object.freeze({
  id: 'europe-stocks',
  title: 'Europe: large companies (euros, London in pence)',
  instruments: freeze([
    { symbol: 'ASML.AS', name: 'ASML', unit: 'EUR', home: home('ASML', 'stocks', 'EU') },
    { symbol: 'SAP.DE', name: 'SAP', unit: 'EUR', home: home('SAP', 'stocks', 'DE') },
    { symbol: 'MC.PA', name: 'LVMH', unit: 'EUR', home: home('LVMH', 'stocks', 'FR') },
    { symbol: 'HSBA.L', name: 'HSBC', exchange: 'LSE', unit: 'pence', home: home('HSBC', 'stocks', 'UK') },
    { symbol: 'SHEL.L', name: 'Shell', exchange: 'LSE', unit: 'pence', home: home('SHELL', 'stocks', 'UK') },
  ]),
});

export const FX_GROUP = Object.freeze({
  id: 'fx',
  title: 'Dollar and Asian currencies',
  instruments: freeze([
    { symbol: 'DX-Y.NYB', name: 'US Dollar Index', unit: 'points' },
    { symbol: 'EURUSD=X', name: 'EUR/USD', unit: 'USD per EUR' },
    { symbol: 'USDJPY=X', name: 'USD/JPY', unit: 'JPY per USD' },
    { symbol: 'USDCNH=X', name: 'USD/CNH (offshore yuan)', unit: 'CNH per USD', home: home('USDCNH', 'fx', 'CN') },
    { symbol: 'USDKRW=X', name: 'USD/KRW', unit: 'KRW per USD', home: home('USDKRW', 'fx', 'KR') },
    { symbol: 'USDTWD=X', name: 'USD/TWD', unit: 'TWD per USD', home: home('USDTWD', 'fx', 'TW') },
  ]),
});

/**
 * The brief's Indian indices beyond the three the homepage already leads with (INSTRUMENT_GROUPS in market-data.js), so
 * the country filter goes as deep for India as for the US. Homepage only, so the names say which index each one is.
 */
export const INDIA_HOME_GROUP = Object.freeze({
  id: 'india-home',
  title: 'India',
  changeFromBars: true,
  instruments: freeze([
    { symbol: '^INDIAVIX', name: 'India VIX', exchange: 'NSE', home: home('INDIAVIX', 'indices', 'IN') },
    { symbol: '^CNXIT', name: 'Nifty IT', exchange: 'NSE', home: home('CNXIT', 'sectors', 'IN') },
    { symbol: 'NIFTY_FIN_SERVICE.NS', name: 'Nifty Financial Services', exchange: 'NSE', unit: 'points', home: home('CNXFIN', 'sectors', 'IN') },
    { symbol: '^CNXPSUBANK', name: 'Nifty PSU Bank', exchange: 'NSE', home: home('CNXPSUBANK', 'sectors', 'IN') },
    { symbol: '^CNXAUTO', name: 'Nifty Auto', exchange: 'NSE', home: home('CNXAUTO', 'sectors', 'IN') },
    { symbol: '^CNXPHARMA', name: 'Nifty Pharma', exchange: 'NSE', home: home('CNXPHARMA', 'sectors', 'IN') },
    { symbol: '^CNXFMCG', name: 'Nifty FMCG', exchange: 'NSE', home: home('CNXFMCG', 'sectors', 'IN') },
    { symbol: '^CNXMETAL', name: 'Nifty Metal', exchange: 'NSE', home: home('CNXMETAL', 'sectors', 'IN') },
    { symbol: '^CNXENERGY', name: 'Nifty Energy', exchange: 'NSE', home: home('CNXENERGY', 'sectors', 'IN') },
    { symbol: '^CNXREALTY', name: 'Nifty Realty', exchange: 'NSE', home: home('CNXREALTY', 'sectors', 'IN') },
  ]),
});

/**
 * Sector indices (Hang Seng) and sector ETFs (Japan, Korea, where Yahoo has no sector index). The Topix and Japanese
 * trading-house ETFs are left out: their daily bars have splits half applied.
 */
export const ASIA_SECTORS_GROUP = Object.freeze({
  id: 'asia-sectors',
  title: 'Asia: sectors (ETF prices in local currency)',
  changeFromBars: true,
  instruments: freeze([
    { symbol: '^HSCE', name: 'Hang Seng China Enterprises', exchange: 'HKEX', unit: 'points', home: home('HSCE', 'indices', 'HK') },
    { symbol: '^HSNF', name: 'Hang Seng Finance', exchange: 'HKEX', unit: 'points', home: home('HSFIN', 'sectors', 'HK') },
    { symbol: '^HSNP', name: 'Hang Seng Properties', exchange: 'HKEX', unit: 'points', home: home('HSPROP', 'sectors', 'HK') },
    { symbol: '^HSNC', name: 'Hang Seng Commerce & Industry', exchange: 'HKEX', unit: 'points', home: home('HSCOMM', 'sectors', 'HK') },
    { symbol: '^HSNU', name: 'Hang Seng Utilities', exchange: 'HKEX', unit: 'points', home: home('HSUTIL', 'sectors', 'HK') },
    { symbol: '1615.T', name: 'Japan banks ETF', exchange: 'JPX', unit: 'JPY', home: home('JPBANKS', 'sectors', 'JP') },
    { symbol: '1622.T', name: 'Japan autos ETF', exchange: 'JPX', unit: 'JPY', home: home('JPAUTOS', 'sectors', 'JP') },
    { symbol: '1625.T', name: 'Japan electronics ETF', exchange: 'JPX', unit: 'JPY', home: home('JPELEC', 'sectors', 'JP') },
    { symbol: '091160.KS', name: 'Korea semiconductors ETF', exchange: 'KRX', unit: 'KRW', home: home('KRCHIPS', 'sectors', 'KR') },
    { symbol: '091170.KS', name: 'Korea banks ETF', exchange: 'KRX', unit: 'KRW', home: home('KRBANKS', 'sectors', 'KR') },
    { symbol: '091180.KS', name: 'Korea autos ETF', exchange: 'KRX', unit: 'KRW', home: home('KRAUTOS', 'sectors', 'KR') },
    { symbol: '305720.KS', name: 'Korea batteries ETF', exchange: 'KRX', unit: 'KRW', home: home('KRBATTERY', 'sectors', 'KR') },
  ]),
});

// Not in exchange-calendar.js; all three have opened by 08:00 IST, and the age of the quote decides their status.
export const SOUTHEAST_ASIA_GROUP = Object.freeze({
  id: 'southeast-asia',
  title: 'Southeast Asia',
  changeFromBars: true,
  instruments: freeze([
    { symbol: '^STI', name: 'Straits Times', unit: 'points', home: home('STI', 'indices', 'SG') },
    { symbol: '^JKSE', name: 'Jakarta Composite', unit: 'points', home: home('JKSE', 'indices', 'ID') },
    { symbol: '^KLSE', name: 'FTSE Bursa Malaysia KLCI', unit: 'points', home: home('KLCI', 'indices', 'MY') },
  ]),
});

/** ETFs on the Stoxx Europe 600 sector indices, which Yahoo does not quote themselves. */
export const EUROPE_SECTORS_GROUP = Object.freeze({
  id: 'europe-sectors',
  title: 'Europe: Stoxx 600 sector ETFs (EUR)',
  instruments: freeze([
    { symbol: 'EXV1.DE', name: 'Europe banks ETF', unit: 'EUR', home: home('EUBANKS', 'sectors', 'EU') },
    { symbol: 'EXV3.DE', name: 'Europe technology ETF', unit: 'EUR', home: home('EUTECH', 'sectors', 'EU') },
    { symbol: 'EXV4.DE', name: 'Europe health care ETF', unit: 'EUR', home: home('EUHEALTH', 'sectors', 'EU') },
    { symbol: 'EXV5.DE', name: 'Europe autos ETF', unit: 'EUR', home: home('EUAUTOS', 'sectors', 'EU') },
    { symbol: 'EXH1.DE', name: 'Europe oil and gas ETF', unit: 'EUR', home: home('EUOILGAS', 'sectors', 'EU') },
    { symbol: 'EXV6.DE', name: 'Europe basic resources ETF', unit: 'EUR', home: home('EUMINERS', 'sectors', 'EU') },
  ]),
});

/** Corporate bond ETFs: high yield falling behind investment grade is credit risk being repriced. */
export const US_CREDIT_GROUP = Object.freeze({
  id: 'us-credit',
  title: 'US: corporate credit (USD)',
  instruments: freeze([
    { symbol: 'HYG', name: 'US high-yield bond ETF', exchange: 'NYSE', unit: 'USD', home: home('HYG', 'rates', 'US') },
    { symbol: 'LQD', name: 'US investment-grade bond ETF', exchange: 'NYSE', unit: 'USD', home: home('LQD', 'rates', 'US') },
  ]),
});

/** Shared with the brief's commodities: an input for Indian metal shares beside copper. */
export const ALUMINIUM = Object.freeze({ symbol: 'ALI=F', name: 'Aluminium', unit: 'USD per tonne', home: home('ALUMINIUM', 'commodities', 'GLOBAL') });
const METALS_HOME_GROUP = Object.freeze({ id: 'metals-home', title: 'Commodities', instruments: freeze([ALUMINIUM]) });

/** The rest of the US curve for the homepage, which already has the 10-year; the brief's bond group carries all four. */
export const US_YIELDS_HOME_GROUP = Object.freeze({
  id: 'us-yields-home',
  title: 'US Treasury yields',
  instruments: freeze([
    { symbol: '^IRX', name: 'US 3-month yield', exchange: 'CBOE_RATES', unit: '% yield', home: home('US3M', 'rates', 'US') },
    { symbol: '^FVX', name: 'US 5-year yield', exchange: 'CBOE_RATES', unit: '% yield', home: home('US5Y', 'rates', 'US') },
    { symbol: '^TYX', name: 'US 30-year yield', exchange: 'CBOE_RATES', unit: '% yield', home: home('US30Y', 'rates', 'US') },
  ]),
});

const nse = (symbol, name) => ({ symbol: `${symbol}.NS`, name, exchange: 'NSE', unit: 'INR' });

/** The shares that move the Nifty and its bank, metal, energy and IT indices, so a sector's move can be explained by its members. Brief only: the homepage table is kept short. */
export const INDIA_STOCKS_GROUP = Object.freeze({
  id: 'india-stocks',
  title: 'India: tracked large companies (INR)',
  instruments: freeze([
    nse('HDFCBANK', 'HDFC Bank'), nse('ICICIBANK', 'ICICI Bank'), nse('SBIN', 'State Bank of India'), nse('AXISBANK', 'Axis Bank'), nse('KOTAKBANK', 'Kotak Mahindra Bank'),
    nse('BHARTIARTL', 'Bharti Airtel'), nse('LT', 'Larsen & Toubro'), nse('M&M', 'Mahindra & Mahindra'),
    nse('TCS', 'TCS'), nse('INFY', 'Infosys'),
    nse('RELIANCE', 'Reliance Industries'), nse('ONGC', 'ONGC'), nse('NTPC', 'NTPC'), nse('BPCL', 'BPCL'),
    nse('TATASTEEL', 'Tata Steel'), nse('JSWSTEEL', 'JSW Steel'), nse('HINDALCO', 'Hindalco'), nse('VEDL', 'Vedanta'),
  ]),
});

/** Groups that back up a headline table: the brief prints them after its commentary, so readers reach the analysis first. */
export const DETAIL_GROUP_IDS = Object.freeze(new Set([
  ASIA_DEPTH_GROUP, ASIA_SECTORS_GROUP, ASIA_STOCKS_GROUP, SOUTHEAST_ASIA_GROUP, US_RISK_GROUP, US_SECTORS_GROUP,
  US_STOCKS_GROUP, US_CREDIT_GROUP, INDIA_ADR_GROUP, INDIA_STOCKS_GROUP, EUROPE_SECTORS_GROUP, EUROPE_STOCKS_GROUP,
].map((group) => group.id)));

const HOME_GROUPS = Object.freeze([
  INDIA_HOME_GROUP, INDIA_ADR_GROUP, ASIA_GROUP, ASIA_DEPTH_GROUP, ASIA_STOCKS_GROUP, US_RISK_GROUP, US_SECTORS_GROUP,
  US_STOCKS_GROUP, EUROPE_GROUP, EUROPE_STOCKS_GROUP, FX_GROUP,
  ASIA_SECTORS_GROUP, SOUTHEAST_ASIA_GROUP, EUROPE_SECTORS_GROUP, US_CREDIT_GROUP, US_YIELDS_HOME_GROUP, METALS_HOME_GROUP,
]);

// home-markets-schedule.js trading windows by region. The ADRs are Indian companies but trade New York hours.
const HOURS_BY_REGION = Object.freeze({ US: 'US', IN: 'IN', JP: 'JP', KR: 'KR', TW: 'TW', AU: 'AU', CN: 'CN', HK: 'CN', DE: 'EU', FR: 'EU', UK: 'EU', EU: 'EU', SG: 'SEA', ID: 'SEA', MY: 'SEA' });
const FX_STYLES = Object.freeze({ USDKRW: 'fx2', USDTWD: 'fx2' });

function homeStyle(instrument) {
  if (instrument.home.group === 'fx') return FX_STYLES[instrument.home.symbol] ?? 'fx4';
  if (instrument.unit === '% yield') return 'yield';
  return instrument.unit === 'USD' ? 'usd' : 'num';
}

function homeHours(instrument) {
  if (['fx', 'commodities'].includes(instrument.home.group)) return 'WEEK';
  return instrument.exchange === 'NYSE' ? 'US' : HOURS_BY_REGION[instrument.home.region];
}

const FOREIGN_PRICE = /^(?!USD$)([A-Z]{3}|pence)$/;

/** A share or ETF price outside the US names its currency, since the table prints a bare number for it. */
function homeName(instrument) {
  if (instrument.home.group === 'fx') return instrument.name.replace('/', ' / ');
  return FOREIGN_PRICE.test(instrument.unit ?? '') ? `${instrument.name} (${instrument.unit})` : instrument.name;
}

/** Homepage rows (home-universe.js shape). `forecast: false`: the daily TimesFM job does not cover them. */
export const DEPTH_HOME_INSTRUMENTS = Object.freeze(HOME_GROUPS.flatMap((group) => group.instruments
  .filter((instrument) => instrument.home)
  .map((instrument) => Object.freeze({
    ...instrument.home,
    yahoo: instrument.symbol,
    name: homeName(instrument),
    style: homeStyle(instrument),
    hours: homeHours(instrument),
    changeFromBars: Boolean(instrument.changeFromBars ?? group.changeFromBars),
    forecast: false,
    ...(instrument.exchange ? { exchange: instrument.exchange } : {}),
  }))));
