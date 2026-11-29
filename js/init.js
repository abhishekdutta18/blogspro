// BlogsPro — Page Initialisation (extracted from index.html)
// This file bootstraps all homepage modules and data loaders.

import { api } from './services/api.js?v=vps1';
import { initIntelHub } from './intel-hub.js';
import { loadHybridPosts } from './posts.js';
import { initNewsWire } from './news-wire.js';
import { ENDPOINTS } from './endpoints.js?v=vps1';
import { fetchQuotes, formatChange, staleLabel } from './market-api.js';

window.registerGoogle = () => {
  api.auth.google("index.html");
};


const LOCAL_IMAGES_KEY = 'blogspro_images_enabled';
let imagesEnabled = true;
let indexUserIsAdmin = false;

let allPosts   = [];
let currentCat = 'all';

// ── Early Global Exports (Ensures UI handlers work immediately) ───────────────
window.toggleTheme = () => {
  document.body.classList.toggle('light');
  const isLight = document.body.classList.contains('light');
  document.getElementById('themeBtn').textContent = isLight ? '🌙' : '☀️';
  localStorage.setItem('bpTheme', isLight ? 'light' : 'dark');
};
if (localStorage.getItem('bpTheme') === 'light') {
  document.body.classList.add('light');
  // themeBtn text will be set after DOM loads
}

// ── Global Exports (Ensures UI handlers work immediately) ──────────────────────
window.renderPosts = (...args) => typeof renderPosts !== 'undefined' ? renderPosts(...args) : null;
window.loadUpstoxMarketData = (...args) => typeof loadUpstoxMarketData !== 'undefined' ? loadUpstoxMarketData(...args) : null;
window.loadPosts = (...args) => typeof loadPosts !== 'undefined' ? loadPosts(...args) : null;
window.loadIndiaCalendarData = (...args) => typeof loadIndiaCalendarData !== 'undefined' ? loadIndiaCalendarData(...args) : null;
window.loadForexFactoryData = (...args) => typeof loadForexFactoryData !== 'undefined' ? loadForexFactoryData(...args) : null;
window.initIntelHub = (...args) => typeof initIntelHub !== 'undefined' ? initIntelHub(...args) : null;
window.initTVAdvChart = (...args) => typeof initTVAdvChart !== 'undefined' ? initTVAdvChart(...args) : null;
window.pollMarkets = (...args) => typeof pollMarkets !== 'undefined' ? pollMarkets(...args) : null;
window.handleSearch = (q) => {
  const query = String(q || '').trim().toLowerCase();
  const filtered = allPosts.filter(p => {
    const inCat = currentCat === 'all' || (p.category || '').toLowerCase() === currentCat.toLowerCase();
    const inText = !query || (p.title || '').toLowerCase().includes(query) || (p.excerpt || '').toLowerCase().includes(query);
    return inCat && inText;
  });
  window.renderPosts(filtered);
};
window.filterByCategory = function(cat) {
  currentCat = String(cat || 'all').toLowerCase();
  document.querySelectorAll('.filter-chip').forEach(b => {
    const chipCat = (b.dataset.cat || b.textContent.trim()).toLowerCase();
    b.classList.toggle('active', chipCat === currentCat || (currentCat === 'all' && chipCat === 'all'));
  });
  const searchVal = document.getElementById('postSearch')?.value?.trim().toLowerCase() || '';
  if (searchVal) {
    window.handleSearch(searchVal);
  } else {
    window.renderPosts(currentCat === 'all' ? allPosts : allPosts.filter(p => (p.category || '').toLowerCase() === currentCat));
  }
};
let cryptoCache = null;
let cryptoCacheAt = 0;
const CRYPTO_CACHE_TTL = 60000; // 1 minute
const API_TIMEOUT_MS = 12000;
function setIntegrationStatus(mode, label) {
  const badge = document.getElementById('integrationBadge');
  const text = document.getElementById('integrationBadgeText');
  if (!badge || !text) return;
  badge.classList.remove('online', 'degraded');
  if (mode === 'online') badge.classList.add('online');
  if (mode === 'degraded') badge.classList.add('degraded');
  text.textContent = label || 'Integrations: Initializing';
}
setIntegrationStatus(null, 'Integrations: Initializing');

function withTimeout(promise, ms = API_TIMEOUT_MS, label = 'request') {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
  });
  return Promise.race([
    promise,
    timeoutPromise
  ]).finally(() => clearTimeout(timer));
}


// No licensed calendar feed is connected, so the panels say so and request nothing.
function showCalendarUnavailable(ids) {
  const el = (id) => document.getElementById(id);
  const set = (id, text) => { if (el(id)) el(id).textContent = text; };
  if (el(ids.skeleton)) el(ids.skeleton).style.display = 'none';
  set(ids.chip, 'Unavailable');
  set(ids.meta, 'Calendar unavailable');
  set(ids.list, 'Calendar unavailable');
  ids.clear.forEach((id) => set(id, ''));
  return false;
}

async function loadForexFactoryData() {
  return showCalendarUnavailable({
    chip: 'forexFeedChip', meta: 'forexCalendarMeta', list: 'forexCalendarList', skeleton: 'forexCalendarSkeleton',
    clear: ['forexCalendarAnalysis', 'forexCalendarSummary', 'forexCalendarSnapshot', 'forexCountryMixChart',
      'forexSurpriseChart', 'forexSessionGaugeChart', 'forexSessionGaugeNote', 'forexDeskExplain', 'forexCalendarPastList'],
  });
}

async function loadUpstoxMarketData(opts = {}) {
  console.log('📡 [BlogsPro] Loading market data (V6.6-VALIDATED)...');
  const { showLoading = false } = opts;
  const segmentIndices = document.getElementById('segmentIndices');
  const segmentStocksOptions = document.getElementById('segmentStocksOptions');
  const segmentBonds = document.getElementById('segmentBonds');
  const segmentCurrency = document.getElementById('segmentCurrency');
  const segmentCommodities = document.getElementById('segmentCommodities');
  const segmentCrypto = document.getElementById('segmentCrypto');
  const ageEls = {
    indices: document.getElementById('ageIndices'),
    stocks: document.getElementById('ageStocks'),
    bonds: document.getElementById('ageBonds'),
    currency: document.getElementById('ageCurrency'),
    commodities: document.getElementById('ageCommodities'),
    crypto: document.getElementById('ageCrypto'),
  };
  const skeletonEl = document.getElementById('marketSegmentsSkeleton');
  const updatedEl = document.getElementById('marketUpdated');
  if (!segmentIndices || !segmentStocksOptions || !segmentBonds || !segmentCurrency || !segmentCommodities || !segmentCrypto || !skeletonEl || !updatedEl) return false;
  const setAgeLabels = (stamp) => {
    const ageSec = stamp ? Math.max(0, Math.round((Date.now() - stamp) / 1000)) : null;
    const txt = ageSec == null ? 'Age: --' : `Age: ${ageSec}s`;
    Object.values(ageEls).forEach((el) => { if (el) el.textContent = txt; });
  };

  const candidates = [ENDPOINTS.upstoxStable];
  const loadCryptoFromCoinGecko = async () => {
    const ids = ['bitcoin', 'ethereum', 'binancecoin', 'solana', 'ripple', 'dogecoin', 'cardano', 'matic-network', 'avalanche-2', 'polkadot', 'chainlink', 'litecoin', 'uniswap', 'near', 'stellar', 'internet-computer', 'aptos', 'arbitrum', 'optimism', 'filecoin'];
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd&include_24hr_change=true`;
    const res = await withTimeout(fetch(`${url}&t=${Date.now()}`, { cache: 'no-store' }), 12000, 'coingecko crypto');
    if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
    const json = await res.json();
    const map = [['bitcoin', 'BTCUSDT'], ['ethereum', 'ETHUSDT'], ['binancecoin', 'BNBUSDT'], ['solana', 'SOLUSDT'], ['ripple', 'XRPUSDT'], ['dogecoin', 'DOGEUSDT'], ['cardano', 'ADAUSDT'], ['matic-network', 'MATICUSDT'], ['avalanche-2', 'AVAXUSDT'], ['polkadot', 'DOTUSDT'], ['chainlink', 'LINKUSDT'], ['litecoin', 'LTCUSDT'], ['uniswap', 'UNIUSDT'], ['near', 'NEARUSDT'], ['stellar', 'XLMUSDT'], ['internet-computer','ICPUSDT'], ['aptos', 'APTUSDT'], ['arbitrum', 'ARBUSDT'], ['optimism', 'OPUSDT'], ['filecoin', 'FILUSDT']];
    return map.map(([id, sym]) => {
      const row = json?.[id];
      const price = Number(row?.usd);
      const change = Number(row?.usd_24h_change);
      if (!Number.isFinite(price)) return null;
      return { symbol: sym, price, change: Number.isFinite(change) ? change : 0, source: 'coingecko', _live: true };
    }).filter(Boolean);
  };

  const fmtNum = (n) => {
    const x = Number(n);
    if (!Number.isFinite(x)) return '--';
    return x.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  };
  const now = () => new Date().toLocaleString('en-US', { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const fallbackBySegment = {
    indices: [{ symbol: 'Nifty 50', price: 22819.60, change: -0.86 }, { symbol: 'Nifty Bank', price: 52274.60, change: -2.67 }, { symbol: 'Sensex', price: 75124.28, change: -0.61 }, { symbol: 'Nifty Midcap', price: 50874.22, change: 0.33 }, { symbol: 'Nifty IT', price: 36942.90, change: 0.58 }, { symbol: 'Nifty Auto', price: 21984.42, change: -0.22 }, { symbol: 'Nifty Pharma', price: 20114.80, change: 0.47 }, { symbol: 'Nifty PSU Bank', price: 7124.10, change: 1.11 }],
    stocksOptions: [{ symbol: 'RELIANCE', price: 2940.25, change: 0.42 }, { symbol: 'HDFCBANK', price: 1622.40, change: -0.18 }, { symbol: 'ICICIBANK', price: 1114.85, change: 0.44 }, { symbol: 'INFY', price: 1528.35, change: -0.27 }, { symbol: 'TCS', price: 4012.60, change: 0.13 }, { symbol: 'SBIN', price: 768.10, change: 0.76 }, { symbol: 'BHARTIARTL', price: 1279.95, change: -0.06 }, { symbol: 'LT', price: 3721.55, change: 0.22 }, { symbol: 'KOTAKBANK', price: 1762.30, change: 0.31 }, { symbol: 'AXISBANK', price: 1112.40, change: -0.11 }],
    bonds: [{ symbol: 'India 10Y G-Sec', price: 100.15, change: -0.04, yield: 7.12 }, { symbol: 'India 5Y G-Sec', price: 99.74, change: 0.03, yield: 7.03 }, { symbol: 'India 14Y G-Sec', price: 98.88, change: -0.02, yield: 7.20 }, { symbol: 'SDL 2033', price: 97.61, change: 0.01, yield: 7.35 }, { symbol: 'T-Bill 364D', price: 99.22, change: 0.02, yield: 6.88 }, { symbol: 'Corp AAA 5Y', price: 101.07, change: 0.00, yield: 7.54 }],
    currency: [{ symbol: 'USDINR', price: 86.42, change: 0.08, open: 86.35, high: 86.58, low: 86.28, prev: 86.35, volume: 2541200 }, { symbol: 'EURINR', price: 93.88, change: -0.11, open: 94.00, high: 94.15, low: 93.72, prev: 93.99, volume: 1718800 }, { symbol: 'GBPINR', price: 110.42, change: -0.09, open: 110.52, high: 110.68, low: 110.24, prev: 110.52, volume: 1185400 }, { symbol: 'JPYINR', price: 0.574, change: 0.06, open: 0.571, high: 0.576, low: 0.569, prev: 0.571, volume: 987200 }, { symbol: 'USDJPY', price: 150.62, change: -0.18, open: 150.90, high: 151.05, low: 150.44, prev: 150.90, volume: 3189000 }, { symbol: 'EURUSD', price: 1.086, change: 0.14, open: 1.082, high: 1.088, low: 1.080, prev: 1.084, volume: 2974300 }, { symbol: 'GBPUSD', price: 1.278, change: -0.07, open: 1.281, high: 1.283, low: 1.276, prev: 1.280, volume: 2641200 }, { symbol: 'DXY', price: 103.84, change: -0.12, open: 103.98, high: 104.10, low: 103.72, prev: 103.96, volume: 1455500 }, { symbol: 'USDCNH', price: 7.235, change: 0.04, open: 7.230, high: 7.242, low: 7.226, prev: 7.231, volume: 1320800 }, { symbol: 'AUDUSD', price: 0.628, change: 0.10, open: 0.625, high: 0.631, low: 0.622, prev: 0.627, volume: 1193000 }],
    commodities: [
      { symbol: 'MCX Gold (10g)', price: 75240.00, change: 0.45, open: 74980, high: 75450, low: 74820, prev: 74904, volume: 152000 },
      { symbol: 'MCX Silver (kg)', price: 92450.00, change: 0.82, open: 91800, high: 92800, low: 91500, prev: 91700, volume: 84000 },
      { symbol: 'MCX Crude (bbl)', price: 6840.00, change: -0.21, open: 6855, high: 6890, low: 6810, prev: 6855, volume: 312000 },
      { symbol: 'MCX NatGas', price: 184.50, change: -1.45, open: 187.20, high: 188.00, low: 183.50, prev: 187.20, volume: 220000 },
      { symbol: 'Brent Oil ($)', price: 82.45, change: 0.25, open: 82.10, high: 82.80, low: 81.90, prev: 82.25, volume: 167000 },
      { symbol: 'WTI Oil ($)', price: 78.12, change: -0.15, open: 78.25, high: 78.50, low: 77.90, prev: 78.24, volume: 152000 },
      { symbol: 'Spot Gold ($)', price: 2412.50, change: 0.35, open: 2404.10, high: 2418.40, low: 2402.20, prev: 2404.10, volume: 95000 },
      { symbol: 'Copper (MCX)', price: 845.20, change: 0.55, open: 840.10, high: 848.50, low: 838.20, prev: 840.60, volume: 45000 },
      { symbol: 'Aluminium (LME)', price: 2450.00, change: -0.30, open: 2465.00, high: 2470.00, low: 2440.00, prev: 2457.00, volume: 32000 },
      { symbol: 'Cotton (MCX)', price: 58400.00, change: 0.12, open: 58300, high: 58600, low: 58200, prev: 58330, volume: 12000 }
    ],
    crypto: [{ symbol: 'BTCUSDT', price: 68245.20, change: 1.12, open: 67420.40, high: 68780.00, low: 66995.30, prev: 67490.10, volume: 31245000 }, { symbol: 'ETHUSDT', price: 3540.60, change: 0.88, open: 3498.10, high: 3574.80, low: 3460.20, prev: 3509.70, volume: 19832000 }, { symbol: 'BNBUSDT', price: 612.20, change: 0.64, open: 605.30, high: 615.90, low: 602.40, prev: 608.31, volume: 6234000 }, { symbol: 'SOLUSDT', price: 178.45, change: 1.94, open: 171.10, high: 180.80, low: 169.90, prev: 175.05, volume: 11287000 }, { symbol: 'XRPUSDT', price: 0.63, change: -0.42, open: 0.64, high: 0.65, low: 0.62, prev: 0.63, volume: 8432000 }, { symbol: 'DOGEUSDT', price: 0.15, change: 0.31, open: 0.15, high: 0.16, low: 0.15, prev: 0.15, volume: 7391000 }, { symbol: 'ADAUSDT', price: 0.61, change: -0.19, open: 0.61, high: 0.62, low: 0.60, prev: 0.61, volume: 5284000 }, { symbol: 'MATICUSDT', price: 0.94, change: 0.27, open: 0.93, high: 0.95, low: 0.92, prev: 0.94, volume: 4921000 }, { symbol: 'AVAXUSDT', price: 41.22, change: 1.35, open: 39.88, high: 41.94, low: 39.42, prev: 40.67, volume: 3812000 }, { symbol: 'DOTUSDT', price: 8.76, change: 0.58, open: 8.62, high: 8.81, low: 8.55, prev: 8.71, volume: 2645000 }, { symbol: 'LTCUSDT', price: 92.31, change: -0.24, open: 92.84, high: 93.70, low: 91.92, prev: 92.53, volume: 2198000 }, { symbol: 'LINKUSDT', price: 18.42, change: 0.77, open: 18.11, high: 18.66, low: 17.95, prev: 18.28, volume: 2419000 }],
  };
  const segmentTargetCount = { indices: 24, stocksOptions: 24, bonds: 12, currency: 12, commodities: 12, crypto: 20 };
  const padCards = (items, segmentKey) => {
    if (items.length > 0) return items;
    const target = segmentTargetCount[segmentKey] || 6;
    return (fallbackBySegment[segmentKey] || []).slice(0, target);
  };
  const renderCards = (el, items, segmentKey) => {
    const dedup = [];
    const seen = new Set();
    for (const it of items) {
      const k = String(it?.symbol || '').trim().toUpperCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      dedup.push(it);
    }
    items = padCards(dedup, segmentKey);
    const detailText = (c, key) => {
      const open = Number.isFinite(Number(c.open)) ? Number(c.open) : NaN;
      const high = Number.isFinite(Number(c.high)) ? Number(c.high) : NaN;
      const low = Number.isFinite(Number(c.low)) ? Number(c.low) : NaN;
      const vol = Number.isFinite(Number(c.volume)) ? Number(c.volume) : NaN;
      const yld = Number.isFinite(Number(c.yield)) ? Number(c.yield) : NaN;
      if (key === 'bonds') {
        if (Number.isFinite(yld)) return `Yield ${yld.toFixed(2)}%`;
        return Number.isFinite(open) && Number.isFinite(high) && Number.isFinite(low) ? `O ${fmtNum(open)} · H ${fmtNum(high)} · L ${fmtNum(low)}` : 'Yield --';
      }
      const core = Number.isFinite(open) && Number.isFinite(high) && Number.isFinite(low)
        ? `O ${fmtNum(open)} · H ${fmtNum(high)} · L ${fmtNum(low)}`
        : `Vol ${Number.isFinite(vol) ? fmtNum(vol) : '--'}`;
      return core;
    };
    const detailText2 = (c, key) => {
      const prev = Number.isFinite(Number(c.prev)) ? Number(c.prev) : NaN;
      const vol = Number.isFinite(Number(c.volume)) ? Number(c.volume) : NaN;
      const high = Number.isFinite(Number(c.high)) ? Number(c.high) : NaN;
      const low = Number.isFinite(Number(c.low)) ? Number(c.low) : NaN;
      if (key === 'bonds') {
        return Number.isFinite(prev) ? `Prev ${fmtNum(prev)} · Δ ${Number(c.change || 0).toFixed(2)}%` : `Δ ${Number(c.change || 0).toFixed(2)}%`;
      }
      if (Number.isFinite(high) && Number.isFinite(low)) return `Range ${fmtNum(low)} - ${fmtNum(high)}`;
      return `Prev ${Number.isFinite(prev) ? fmtNum(prev) : '--'} · Vol ${Number.isFinite(vol) ? fmtNum(vol) : '--'}`;
    };
    const pricePrefix = (symbol, key) => {
      const s = String(symbol || '').toUpperCase();
      if (key === 'crypto') return '$';
      if (key === 'stocksOptions') return '₹';
      if (key === 'bonds') return '₹';
      if (key === 'indices') return '';
      if (key === 'currency') return '';
      if (key === 'commodities') {
        const up = s.toUpperCase();
        if (up.includes('XAU') || up.includes('XAG') || up.includes('BRENT') || up.includes('WTI') || up.includes('NYMEX') || up.includes('COMEX') || up.includes('LME') || up.includes('ICE') || s.includes('($)')) return '$';
        if (up.includes('MCX') || up.includes('NSE') || up.includes('BSE') || up.includes('GOLD') || up.includes('SILVER')) return '₹';
        return '₹';
      }
      return '';
    };
    const logoGlyph = (symbol, key) => {
      const s = String(symbol || '').toUpperCase();
      if (key === 'crypto') {
        if (s.includes('BTC')) return '₿';
        if (s.includes('ETH')) return 'Ξ';
        if (s.includes('SOL')) return '◎';
        if (s.includes('XRP')) return '✕';
      }
      if (key === 'indices') return '📈';
      if (key === 'bonds') return '🏛️';
      if (key === 'currency') return '💱';
      if (key === 'commodities') {
        if (s.includes('GOLD')) return '🟡';
        if (s.includes('SILVER')) return '⚪';
        if (s.includes('CRUDE') || s.includes('OIL')) return '🛢️';
        if (s.includes('GAS')) return '🔥';
        return '📦';
      }
      return '◌';
    };
    el.innerHTML = items.map((raw) => {
      const c = raw;
      const isUp = Number(c.change) >= 0;
      const sign = isUp ? '+' : '';
      const symbolText = String(c.symbol || '--').replace(/</g, '&lt;');
      const codeText = symbolText.replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || '--';
      return `
        <div class="market-row">
          <div class="market-top">
            <div class="market-head-left">
              <div class="market-logo">${logoGlyph(symbolText, segmentKey)}</div>
              <div class="market-symbol">${symbolText}</div>
            </div>
            <div class="market-status closed">Closed</div>
          </div>
          <div class="market-code">SYM ${codeText}</div>
          <div class="market-price">${pricePrefix(symbolText, segmentKey)}${fmtNum(c.price)}</div>
          <div class="market-change ${isUp ? 'up' : 'down'}">${sign}${Number(c.change || 0).toFixed(2)}%</div>
          <div class="market-extra">${detailText(c, segmentKey)}</div>
          <div class="market-extra2">${detailText2(c, segmentKey)}</div>
        </div>
      `;
    }).join('');
  };

  if (showLoading) skeletonEl.style.display = 'none';

  for (const base of [...new Set(candidates.map((u) => String(u).replace(/\/+$/, '')))]) {
    try {
      let qJson = null;
      const qRes = await withTimeout(fetch(`${base}/quotes?t=${Date.now()}`, { cache: 'no-store' }), 12000, 'upstox quotes');
      if (qRes.ok) qJson = await qRes.json();
      if (!qJson || !qJson.data || !Object.keys(qJson.data).length) {
        const gRes = await withTimeout(fetch(`${base}/global?t=${Date.now()}`, { cache: 'no-store' }), 12000, 'upstox global');
        if (gRes.ok) qJson = await gRes.json();
      }
      if (!qJson || !qJson.data || !Object.keys(qJson.data).length) continue;

      const segments = { indices: [], stocksOptions: [], bonds: [], currency: [], commodities: [], crypto: [] };
      const data = qJson?.data || {};
      const seenIngest = new Set();
      for (const [instrument, val] of Object.entries(data)) {
        const symbol = instrument.split(':')[1] || instrument.split('|')[1] || instrument;
        const keySym = String(symbol || '').trim().toUpperCase();
        if (!keySym || seenIngest.has(keySym)) continue;
        seenIngest.add(keySym);
        const last = Number(val?.last_price ?? val?.ltp ?? val?.ohlc?.close);
        const k = String(instrument).toUpperCase();
        const symU = String(symbol).toUpperCase();

        // [V6.6] Institutional Data Quality Guard: Purge suspicious values (e.g. Yahoo fallback in worker)
        if (k.includes('MCX')) {
          if (symU.includes('GOLD') && last < 30000) continue; // Discard per-gram or junk data
          if (symU.includes('SILVER') && last < 5000) continue;
          if (symU.includes('CRUDE') && last < 1000) continue;
        }

        const prev = Number(val?.ohlc?.close ?? val?.prev_close_price ?? 0);
        if (!Number.isFinite(last)) continue;
        const pct = prev ? ((last - prev) / prev) * 100 : 0;
        const card = { symbol, price: last, change: pct, open: Number(val?.ohlc?.open), high: Number(val?.ohlc?.high ?? val?.high), low: Number(val?.ohlc?.low ?? val?.low), prev: Number(val?.ohlc?.close ?? val?.prev_close_price), volume: Number(val?.volume ?? val?.vol ?? val?.total_volume), yield: Number(val?.yield ?? val?.ytm ?? val?.yield_to_maturity) };
        const isOption = /\b(CE|PE)\b/.test(symU) || symU.includes('OPT') || k.includes('OPTION');
        const isCrypto = k.includes('CRYPTO') || symU.includes('BTC') || symU.includes('ETH') || symU.includes('USDT') || symU.includes('SOL') || symU.includes('XRP') || symU.includes('DOGE');
        if (isCrypto) { segments.crypto.push(card); continue; }
        if (k.includes('INDEX') || symbol.toUpperCase().includes('NIFTY')) segments.indices.push(card);
        else if (k.includes('BSE_DEBT') || k.includes('NSE_DEBT') || k.includes('NSE_BD') || symbol.includes('GSEC') || symbol.includes('BOND')) segments.bonds.push(card);
        else if (k.includes('CDS') || k.startsWith('NSE_CDS') || k.startsWith('BSE_CDS')) segments.currency.push(card);
        else if (k.includes('MCX') || k.startsWith('NSE_COM') || k.startsWith('BSE_COM')) segments.commodities.push(card);
        else if (!isOption) segments.stocksOptions.push(card);
      }
      const hasAny = Object.values(segments).some((arr) => arr.length);
      if (!hasAny) continue;
      try {
        if (cryptoCache && (Date.now() - cryptoCacheAt) < CRYPTO_CACHE_TTL) {
          segments.crypto = cryptoCache;
        } else {
          const cryptoRows = await loadCryptoFromCoinGecko();
          if (cryptoRows.length) { cryptoCache = cryptoRows; cryptoCacheAt = Date.now(); segments.crypto = cryptoRows; }
        }
      } catch (_) {}
      renderCards(segmentIndices, segments.indices.slice(0, 30), 'indices');
      renderCards(segmentStocksOptions, segments.stocksOptions.slice(0, 30), 'stocksOptions');
      renderCards(segmentBonds, segments.bonds.slice(0, 16), 'bonds');
      renderCards(segmentCurrency, segments.currency.slice(0, 16), 'currency');
      renderCards(segmentCommodities, segments.commodities.slice(0, 16), 'commodities');
      renderCards(segmentCrypto, segments.crypto.slice(0, 20), 'crypto');
      skeletonEl.style.display = 'none';
      segmentIndices.dataset.loaded = '1';
      updatedEl.textContent = `Updated: ${now()}`;
      return true;
    } catch (_) {}
  }

  if (!segmentIndices.dataset.loaded) {
    renderCards(segmentIndices, [], 'indices');
    renderCards(segmentStocksOptions, [], 'stocksOptions');
    renderCards(segmentBonds, [], 'bonds');
    renderCards(segmentCurrency, [], 'currency');
    renderCards(segmentCommodities, [], 'commodities');
    renderCards(segmentCrypto, [], 'crypto');
    segmentIndices.dataset.loaded = '1';
  }
  skeletonEl.style.display = 'none';
  updatedEl.textContent = `Updated: ${now()}`;
  return false;
}

async function loadIndiaCalendarData() {
  return showCalendarUnavailable({
    chip: 'indiaFeedChip', meta: 'indiaCalendarMeta', list: 'indiaCalendarList',
    clear: ['indiaCalendarAnalysis', 'indiaCalendarSummary', 'indiaCalendarSnapshot', 'indiaProbChart',
      'indiaInrGaugeChart', 'indiaInrGaugeNote', 'indiaSectorChart', 'indiaDeskExplain', 'indiaQoqTitle',
      'indiaQoqChart', 'indiaHeaderDateTime'],
  });
}

window.toggleTheme = () => {
  document.body.classList.toggle('light');
  const isLight = document.body.classList.contains('light');
  document.getElementById('themeBtn').textContent = isLight ? '🌙' : '☀️';
  localStorage.setItem('bpTheme', isLight ? 'light' : 'dark');
};
if (localStorage.getItem('bpTheme') === 'light') {
  document.body.classList.add('light');
  document.getElementById('themeBtn').textContent = '🌙';
}

async function initAuth() {
  try {
    const res = await api.auth.me();
    initIntelHub();
    const slot = document.getElementById('navAuthSlot');
    const footerLink = document.getElementById('footerAuthLink');
    if (!res.authenticated) {
      indexUserIsAdmin = false;
      slot.innerHTML = `<a href="login.html" class="nav-cta">Login</a>`;
      footerLink.textContent = 'Login'; footerLink.href = 'login.html';
      return;
    }
    const user = res.user;
    const isAdmin = user.role === 'admin' || user.email === 'abhishekdutta1996@gmail.com';
    indexUserIsAdmin = isAdmin;
    if (isAdmin) {
      slot.innerHTML = `<div class="nav-user" id="navUserBtn" onclick="toggleDropdown()"><div class="nav-avatar">${user.photoURL ? `<img src="${user.photoURL}" alt="" />` : (user.displayName || user.email || 'A')[0].toUpperCase()}</div><a href="admin.html" class="nav-admin-tag">Admin</a><div class="nav-dropdown" id="navDropdown"><a href="admin.html">Dashboard</a><button onclick="doSignOut()">Sign Out</button></div></div>`;
      footerLink.textContent = 'Admin Dashboard'; footerLink.href = 'admin.html';
    } else {
      const displayName = user.displayName || user.email?.split('@')[0] || 'User';
      slot.innerHTML = `<div class="nav-user" id="navUserBtn" onclick="toggleDropdown()"><div class="nav-avatar">${user.photoURL ? `<img src="${user.photoURL}" alt="" />` : displayName[0].toUpperCase()}</div><span class="nav-user-name">${displayName}</span><div class="nav-dropdown" id="navDropdown"><a href="dashboard.html">My Account</a><button onclick="doSignOut()">Sign Out</button></div></div>`;
      footerLink.textContent = 'My Account'; footerLink.href = 'dashboard.html';
    }
  } catch (err) { console.warn('Auth check failed:', err); }
}
initAuth();

window.toggleMobileMenu = () => {
  document.getElementById('navLinksMenu')?.classList.toggle('mobile-open');
};

window.toggleDropdown = () => document.getElementById('navDropdown')?.classList.toggle('open');
document.addEventListener('click', e => { if (!e.target.closest('#navUserBtn')) document.getElementById('navDropdown')?.classList.remove('open'); });
window.doSignOut = async () => { await api.auth.logout(); window.location.reload(); };

function isBloombergPost(post) {
  if (!post) return false;
  const haystack = [post.authorName, post.authorEmail, post.source, post.publisher, post.publication, post.origin, post.title].map(v => String(v || '')).join(' ');
  return /bloomberg/i.test(haystack);
}

function postEpochMs(post) {
  if (!post) return 0;
  const rawTs = post.timestamp || post.createdAt;
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) return rawTs > 1e12 ? rawTs : rawTs * 1000;
  if (typeof rawTs === 'string') {
    const parsed = Date.parse(rawTs);
    if (Number.isFinite(parsed)) return parsed;
    const n = Number(rawTs);
    if (Number.isFinite(n)) return n > 1e12 ? n : n * 1000;
  }
  return 0;
}

function formatPostDate(post) {
  const ms = postEpochMs(post);
  if (!ms) return '';
  return new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function normalizeViews(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function safePostId(id) { return encodeURIComponent(String(id || '')); }

async function loadPosts() {
  try {
    const hybridPosts = await loadHybridPosts();
    const filtered = hybridPosts.filter(p => !isBloombergPost(p));
    const seenIds = new Set();
    const seenTitles = new Set();
    
    allPosts = filtered.filter(p => {
      const id = String(p.id || '');
      const title = (p.title || '').trim().toLowerCase();
      
      if (seenIds.has(id)) return false;
      if (title && seenTitles.has(title)) return false;
      
      seenIds.add(id);
      if (title) seenTitles.add(title);
      return true;
    }).sort((a, b) => postEpochMs(b) - postEpochMs(a));
    const postCountEl = document.getElementById('postCount');
    if (postCountEl) postCountEl.textContent = allPosts.length;
    const postsTitleEl = document.getElementById('postsTitle');
    if (postsTitleEl) postsTitleEl.textContent = indexUserIsAdmin ? 'Institutional Strategic Ledger' : 'Recent Market Pulses (Last 3 Generations)';
    const firestorePosts = allPosts.filter(p => !p.isAI);
    const totalViews = firestorePosts.reduce((sum, p) => sum + normalizeViews(p.views), 0);
    const tvEl = document.getElementById('totalViewCount');
    if (tvEl) tvEl.textContent = fmtViews(totalViews);
    renderPosts(currentCat === 'all' ? allPosts : allPosts.filter(p => (p.category || '').toLowerCase() === currentCat));
    
    // Hydrate Policy & Regulation with latest pulse
    const aiPulse = allPosts.find(p => p.isAI);
    if (aiPulse) {
      // Full Hydration Bridge: Fetch full JSON to get RBI/SEBI/DOCS fields
      const jsonPath = aiPulse.path.replace('.html', '.json');
      fetch(jsonPath)
        .then(r => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then(fullData => {
          console.log('💎 [Init] Policy Hydration Successful:', fullData.id);
          window.__latestPulseMetadata = fullData; // Store for other components
          hydratePolicy(fullData);
        })
        .catch(e => {
          console.warn('⚠️ [Init] Policy Hydration failed (Falling back to excerpt):', e.message);
          // Fallback: use excerpt if full fetch fails
          hydratePolicy({
            rbi: aiPulse.excerpt,
            sebi: aiPulse.excerpt
          });
        });
    }
    
    return true;
  } catch(err) {
    console.error('Error loading hybrid index:', err);
    return false;
  }
}

function renderPosts(posts) {
  const grid = document.getElementById('postsGrid');
  const safePosts = (posts || []).filter(p => !isBloombergPost(p));
  if (!safePosts.length) { renderEmpty(); return; }
  const esc = (s) => {
    let raw = (s || '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/@font-face[\s\S]*?}/gi, '')
      .replace(/:root\s*\{[\s\S]*?\}?/gi, '') // Handle partial :root blocks
      .replace(/[a-zA-Z0-9_-]+\s*\{[\s\S]*?\}?/gi, '') // Handle partial CSS class blocks
      .replace(/--[a-zA-Z0-9-]+\s*:\s*[^;]+;/gi, ''); // Strip CSS variables
    return DOMPurify.sanitize(raw, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] });
  };
  grid.innerHTML = safePosts.map((p, i) => {
    const title = esc(p.title || 'Untitled');
        let excerpt = esc(p.excerpt || "No summary available.");
    if (excerpt.includes(":root") || excerpt.includes("{") || excerpt.includes("--") || excerpt.includes("var(") || excerpt.includes("/*")) {
      const parts = excerpt.split(/[:{]/);
      excerpt = parts[0].trim();
      if (excerpt.length < 10) {
        excerpt = "Strategic Manuscript: Institutional Research available.";
      }
    }
    const category = esc(p.category) || 'General';
    const isStrategic = p.category === 'Strategic Research';
    const catClass = isStrategic ? 'post-category strategic' : 'post-category';
    const author = esc(p.authorName || (p.authorEmail ? String(p.authorEmail).split('@')[0] : '') || 'BlogsPro');
    const rawImage = imagesEnabled ? DOMPurify.sanitize(String(p.image || '').trim()) : '';
    const image = (/^https?:\/\//i.test(rawImage) && rawImage !== 'null' && rawImage !== 'undefined' && rawImage !== '[object Object]' && !/^javascript:/i.test(rawImage)) ? rawImage : '';
    const date = formatPostDate(p);
    const postId = safePostId(p.id);
    const plainText = (p.content || '').replace(/<[^>]+>/g, ' ').trim();
    const readTime = Math.max(1, Math.ceil(plainText.split(/\s+/).filter(Boolean).length / 200));
    if (i === 0) {
      const visual = image ? `<div class="featured-visual featured-visual-img"><img src="${image}" alt="${title}" loading="lazy" onerror="this.closest('.featured-visual')?.remove(); this.closest('.post-card')?.classList.add('featured-no-img');" /></div>` : '';
      return `<div class="post-card featured${image ? '' : ' featured-no-img'}" onclick="openPostById('${postId}')" style="animation-delay:${i*0.08}s"><div class="featured-body"><span class="featured-badge">Featured</span><span class="${catClass}">${category}</span><h2 class="post-title">${title}</h2><p class="post-excerpt">${excerpt}</p><div class="post-meta"><span class="post-date">${date}</span><div style="display:flex;align-items:center;gap:0.75rem"><span class="post-date">By ${author}</span><span class="post-read-time">${readTime} min read</span><span class="post-views">&#128065; ${fmtViews(normalizeViews(p.views))}</span></div></div></div>${visual}</div>`;
    }
    return `<div class="post-card" onclick="openPostById('${postId}')" style="animation-delay:${i*0.08}s"><span class="${catClass}">${category}</span><h3 class="post-title">${title}</h3><p class="post-excerpt">${excerpt}</p><div class="post-meta"><span class="post-date">${date}</span><div style="display:flex;align-items:center;gap:0.75rem"><span class="post-date">By ${author}</span><span class="post-read-time">${readTime} min read</span><span class="post-views">&#128065; ${fmtViews(normalizeViews(p.views))}</span></div></div></div>`;
  }).join('');
}

function renderEmpty() {
  document.getElementById('postsGrid').innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="empty-state-icon">✍️</div><p>No articles yet. <a href="login.html" style="color:var(--gold)">Publish your first post →</a></p></div>`;
}

window.openPostById = async (encodedId) => {
  const id = decodeURIComponent(String(encodedId || ''));
  const post = allPosts.find(p => p.id === id);
  if (post && post.path) { window.location.href = post.path; return; }
  window.location.href = `post.html?id=${id}`;
};

// ── Search & Category Filter globals are defined at the top of this file ──

// Initialise filter chip listeners for robustness
document.querySelectorAll('.filter-chip').forEach(btn => {
  btn.addEventListener('click', () => {
    const cat = btn.dataset.cat || btn.textContent.trim();
    window.filterByCategory(cat);
  });
});


async function loadAbout() {
  const applyAboutDefaults = () => {
    document.getElementById('aboutDisplayName').textContent = 'BlogsPro';
    document.getElementById('aboutDisplayName2').textContent = 'Sharp insights for fintech practitioners.';
    document.getElementById('aboutDisplayTagline').textContent = 'Fintech Insights';
    document.getElementById('aboutDisplayBio').textContent = 'We publish practical fintech analysis, execution playbooks, and market breakdowns for builders and operators.';
    document.getElementById('aboutMissionWrap').style.display = 'none';
    const socials = document.getElementById('aboutSocials');
    if (socials) socials.innerHTML = '';
    const avatarImg = document.getElementById('aboutAvatarImg');
    const avatarInitial = document.getElementById('aboutAvatarInitial');
    if (avatarImg) avatarImg.style.display = 'none';
    if (avatarInitial) { avatarInitial.textContent = 'B'; avatarInitial.style.display = 'flex'; }
  };
  try {
    const data = await api.public.data('site', 'about');
    if (!data) throw new Error("About document missing");
    const avatarImg = document.getElementById('aboutAvatarImg');
    const avatarInitial = document.getElementById('aboutAvatarInitial');
    if (data.avatarUrl) {
      avatarImg.src = data.avatarUrl;
      avatarImg.onerror = () => { avatarImg.style.display = 'none'; avatarInitial.style.display = 'flex'; };
      avatarImg.style.display = 'block';
      avatarInitial.style.display = 'none';
    } else {
      avatarInitial.textContent = (data.name || 'B')[0].toUpperCase();
      avatarImg.style.display = 'none';
      avatarInitial.style.display = 'flex';
    }
    document.getElementById('aboutDisplayName').textContent = data.name || 'BlogsPro';
    document.getElementById('aboutDisplayName2').textContent = data.heading || data.tagline || 'Sharp insights for fintech practitioners.';
    document.getElementById('aboutDisplayTagline').textContent = data.tagline || '';
    document.getElementById('aboutDisplayBio').textContent = data.bio || '';
    if (data.mission) { document.getElementById('aboutDisplayMission').textContent = data.mission; document.getElementById('aboutMissionWrap').style.display = 'block'; }
    const socials = document.getElementById('aboutSocials');
    const normalizeSafeUrl = (href) => { if (!href) return null; const h = String(href).trim(); if (/^mailto:/i.test(h)) return h; if (/^https?:\/\//i.test(h)) return h; return null; };
    const links = [{ key: 'email', label: '✉ Email', href: data.email ? `mailto:${data.email}` : null }, { key: 'twitter', label: '𝕏 Twitter', href: data.twitter || null }, { key: 'linkedin', label: 'in LinkedIn', href: data.linkedin || null }, { key: 'website', label: '↗ Website', href: data.website || null }];
    socials.innerHTML = links.map(l => ({ ...l, href: normalizeSafeUrl(l.href) })).filter(l => l.href).map(l => `<a class="about-social-link" href="${l.href}" target="_blank" rel="noopener noreferrer">${l.label}</a>`).join('');
    document.getElementById('aboutSkeleton').style.display = 'none';
    document.getElementById('aboutAvatarCol').classList.remove('about-hidden');
    document.getElementById('aboutContentCol').classList.remove('about-hidden');
    return true;
  } catch(err) {
    console.warn('About section unavailable:', err.message);
    applyAboutDefaults();
    const contentCol = document.getElementById('aboutContentCol');
    const skeleton = document.getElementById('aboutSkeleton');
    const avatarCol = document.getElementById('aboutAvatarCol');
    if (skeleton) skeleton.style.display = 'none';
    if (avatarCol) avatarCol.classList.remove('about-hidden');
    if (contentCol) contentCol.classList.remove('about-hidden');
    return false;
  }
}

async function loadSiteSettings() {
  const localValue = localStorage.getItem(LOCAL_IMAGES_KEY);
  if (localValue === 'true' || localValue === 'false') {
    imagesEnabled = localValue === 'true';
  }
  try {
    const data = await api.public.data('site', 'settings');
    if (data && typeof data.imagesEnabled === 'boolean') {
      imagesEnabled = data.imagesEnabled;
      localStorage.setItem(LOCAL_IMAGES_KEY, String(imagesEnabled));
    } else {
      imagesEnabled = true;
    }
    return true;
  } catch (err) {
    console.warn('Site settings unavailable:', err.message);
    if (localValue !== 'true' && localValue !== 'false') {
      imagesEnabled = true;
    }
    return false;
  }
}

// ── Newsletter ─────────────────────────────────
window.subscribeNewsletter = async (e) => {
  e.preventDefault();
  const email   = document.getElementById('emailInput').value.trim();
  if (!email) return;
  const btn     = document.getElementById('subBtn');
  const btnText = document.getElementById('subBtnText');
  const spinner = document.getElementById('subBtnSpinner');
  const msg     = document.getElementById('subMsg');

  btn.disabled = true; btnText.style.display = 'none'; spinner.style.display = 'inline-block'; msg.style.display = 'none';

  try {
    await api.public.subscribe(email);
    document.getElementById('emailInput').value = '';
    msg.style.cssText = 'display:block;background:rgba(34,197,94,0.12);border:1px solid rgba(34,197,94,0.3);color:#86efac;margin-top:1.2rem;padding: 1.1rem 1.2rem;border-radius:3px;font-size:0.88rem;font-weight:500';
    msg.textContent = "✓ You're on the list! We'll be in touch.";
  } catch(err) {
    msg.style.cssText = 'display:block;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:#fca5a5;margin-top:1.2rem;padding: 1.1rem 1.2rem;border-radius:3px;font-size:0.88rem;font-weight:500';
    msg.textContent = '✕ Something went wrong. Please try again.';
  }
  btn.disabled = false; btnText.style.display = 'inline'; spinner.style.display = 'none';
};

// Format views: 1200 → "1.2k"
function fmtViews(n) {
  if (!n) return '0';
  if (n >= 1000000) return (n/1000000).toFixed(1).replace(/\.0$/,'') + 'M';
  if (n >= 1000)    return (n/1000).toFixed(1).replace(/\.0$/,'') + 'k';
  return String(n);
}



(async () => {
  // 1. Parallel Task Execution
  const tasks = [
    { id: 'settings', fn: () => loadSiteSettings() },
    { id: 'posts', fn: () => loadPosts() },
    { id: 'about', fn: () => loadAbout() },
    { id: 'intel', fn: () => initIntelHub() },
    { id: 'market', fn: () => loadUpstoxMarketData({ showLoading: true }) },
    { id: 'forex', fn: () => loadForexFactoryData() },
    { id: 'india', fn: () => loadIndiaCalendarData() },
    { id: 'tvTicker', fn: () => initTVTicker() },
    { id: 'tvHub', fn: () => initTVHub() },
    { id: 'tvIndices', fn: () => initTVIndices() },
    { id: 'tvAdvChart', fn: () => initTVAdvChart() }
  ];

  try {
    const results = await Promise.allSettled(tasks.map(t =>
      withTimeout(Promise.resolve().then(() => t.fn()), 10000, t.id)
        .catch(err => {
          console.warn(`[Init] Task "${t.id}" failed:`, err?.message ?? err);
          return false;
        })
    ));

    // Update status based on essential tasks
    const criticalIds = ['posts', 'market', 'intel'];
    const criticalSuccess = results.every((r, i) => {
        if (!criticalIds.includes(tasks[i].id)) return true;
        return r.status === 'fulfilled' && r.value !== false;
    });

    setIntegrationStatus(
      criticalSuccess ? 'online' : 'degraded',
      criticalSuccess ? 'Integrations: Online' : 'Integrations: Degraded'
    );

    // Auth Handshake (Non-blocking)
    api.auth.me().then(res => {
      if (res.authenticated) {
        const enrollBtn = document.getElementById('navLoginLink');
        const googleBtn = document.getElementById('navGoogleLogin');
        if (enrollBtn) enrollBtn.style.display = 'none';
        if (googleBtn) googleBtn.style.display = 'none';

        const accountLink = document.getElementById('navAccountLink');
        if (accountLink) accountLink.style.display = 'block';

        if (res.user.role === 'admin') {
          indexUserIsAdmin = true;
          const adminLink = document.getElementById('navAdminLink');
          if (adminLink) adminLink.style.display = 'block';
          const titleEl = document.getElementById('postsTitle');
          if (titleEl) titleEl.textContent = 'Institutional Strategic Ledger';
        }
      }
    }).catch(() => {});

    startMarketAutoRefresh();

  } catch (err) {
    console.error('[Init] Fatal bootstrap error:', err);
    setIntegrationStatus('degraded', 'Integrations: Error');
  } finally {
    // Final check for theme button
    const themeBtn = document.getElementById('themeBtn');
    if (themeBtn && document.body.classList.contains('light')) {
        themeBtn.textContent = '🌙';
    }
  }
})();

// ── TV Widget Functions ───────────────────────────────────────────
function initTVTicker() {
    const container = document.getElementById('tvTickerContainer');
    if (!container || container.dataset.loaded) return;
    
    const widgetCont = document.createElement('div');
    widgetCont.className = 'tradingview-widget-container';
    widgetCont.innerHTML = '<div class="tradingview-widget-container__widget"></div>';
    
    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-ticker-tape.js';
    script.async = true;
    script.text = JSON.stringify({
      "symbols": [
        {"proName": "NSE:NIFTY",        "title": "NIFTY 50"},
        {"proName": "BSE:SENSEX",        "title": "SENSEX"},
        {"proName": "NSE:BANKNIFTY",     "title": "BANK NIFTY"},
        {"proName": "FOREXCOM:SPXUSD",   "title": "S&P 500"},
        {"proName": "FOREXCOM:NSXUSD",   "title": "NASDAQ 100"},
        {"proName": "FOREXCOM:DJI",      "title": "Dow Jones"},
        {"proName": "INDEX:DEU40",       "title": "DAX"},
        {"proName": "INDEX:UKX",         "title": "FTSE 100"},
        {"proName": "INDEX:NI225",       "title": "Nikkei 225"},
        {"proName": "INDEX:HSI",         "title": "Hang Seng"},
        {"proName": "TVC:GOLD",         "title": "Gold"},
        {"proName": "TVC:USOIL",          "title": "WTI Crude"},
        {"proName": "BINANCE:BTCUSDT",   "title": "Bitcoin"},
        {"proName": "FX:USDINR",         "title": "USD/INR"},
        {"proName": "FX:EURUSD",         "title": "EUR/USD"}
      ],
      "showSymbolLogo": true,
      "colorTheme": "dark",
      "isTransparent": true,
      "displayMode": "adaptive",
      "locale": "en"
    });
    
    widgetCont.appendChild(script);
    container.appendChild(widgetCont);
    container.dataset.loaded = "true";
}

function initTVHub() {
    const container = document.getElementById('tvHeatmap');
    if (!container || container.dataset.loaded) return;
    
    const widgetCont = document.createElement('div');
    widgetCont.className = 'tradingview-widget-container';
    widgetCont.innerHTML = '<div class="tradingview-widget-container__widget"></div>';
    
    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-stock-heatmap.js';
    script.async = true;
    script.text = JSON.stringify({
      "exchanges": ["NSE"],
      "dataSource": "all_NSE",
      "grouping": "sector",
      "blockSize": "market_cap_basic",
      "blockColor": "change",
      "locale": "en",
      "symbolUrl": "",
      "colorTheme": "dark",
      "hasTopBar": false,
      "isTransparent": true,
      "hasSymbolTooltip": true,
      "width": "100%",
      "height": "100%"
    });
    
    widgetCont.appendChild(script);
    container.appendChild(widgetCont);
    container.dataset.loaded = "true";
}

function initTVIndices() {
    const container = document.getElementById('tvIndices');
    if (!container || container.dataset.loaded) return;
    
    if (typeof TradingView === 'undefined') return;
    new TradingView.widget({
      "width": "100%",
      "height": 450,
      "symbol": "NSE:NIFTY",
      "interval": "D",
      "timezone": "Asia/Kolkata",
      "theme": "dark",
      "style": "3",
      "locale": "en",
      "toolbar_bg": "#f1f3f6",
      "enable_publishing": false,
      "allow_symbol_change": true,
      "container_id": "tvIndices"
    });
    container.dataset.loaded = "true";
}

function initTVAdvChart() {
    const container = document.getElementById('tvAdvChart');
    if (!container || container.dataset.loaded) return;
    
    if (typeof TradingView === 'undefined') return;
    new TradingView.widget({
      "autosize": true,
      "symbol": "NSE:NIFTY",
      "interval": "D",
      "timezone": "Asia/Kolkata",
      "theme": "dark",
      "style": "1",
      "locale": "en",
      "toolbar_bg": "#f1f3f6",
      "enable_publishing": false,
      "hide_side_toolbar": false,
      "allow_symbol_change": true,
      "container_id": "tvAdvChart"
    });
    container.dataset.loaded = "true";
}

// ── Market Terminal Polling ──
let _pollFailures = 0;
const POLL_MAX_FAILURES = 3;
const UPSTOX_BASE = ENDPOINTS.upstox;
let marketPollInterval = null;
const TERMINAL_INDICES = [['NIFTY50', 'NIFTY 50'], ['BANKNIFTY', 'BANK NIFTY']];
const TERMINAL_STOCKS = ['RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY', 'TCS'];

let _isPollActive = false;
async function pollMarkets() {
  if (document.hidden) return;
  if (_isPollActive) return; // Concurrency guard — prevent overlapping fetches
  _isPollActive = true;
  const indicesBox = document.getElementById('terminal-indices');
  const stocksBox  = document.getElementById('terminal-stocks');
  const view       = document.getElementById('terminalView')?.value || 'india';

  if (!indicesBox || !stocksBox) { _isPollActive = false; return; }

  if (_pollFailures >= POLL_MAX_FAILURES) {
    if (marketPollInterval) {
      clearInterval(marketPollInterval);
      marketPollInterval = null;
    }
    const statusDot = document.getElementById('marketStatus');
    if (statusDot) { statusDot.style.background = 'var(--red)'; statusDot.style.boxShadow = '0 0 6px var(--red)'; }
    stocksBox.innerHTML = `<div style="font-size:0.75rem;color:var(--muted);padding:0.5rem 0">Live data unavailable — market terminal offline.</div>`;
    _isPollActive = false;
    return;
  }

  try {
    if (view === 'india') {
      const { data, meta } = await fetchQuotes([...TERMINAL_INDICES.map(([s]) => s), ...TERMINAL_STOCKS]);
      _pollFailures = 0;
      const bySymbol = Object.fromEntries(data.quotes.map((q) => [q.symbol, q]));
      const colour = (q) => (!Number.isFinite(q?.changePct) ? 'var(--muted)' : q.changePct >= 0 ? 'var(--emerald)' : 'var(--red)');
      const price = (q) => (Number.isFinite(q?.price) ? q.price.toLocaleString('en-IN') : '—');
      indicesBox.style.display = 'grid';
      indicesBox.innerHTML = TERMINAL_INDICES.map(([symbol, label]) => `
          <div style="text-align:center"><small style="display:block;color:var(--muted)">${label}</small>
            <b style="color:${colour(bySymbol[symbol])}">${price(bySymbol[symbol])}</b></div>`).join('');
      stocksBox.innerHTML = TERMINAL_STOCKS.map((symbol) => {
        const q = bySymbol[symbol];
        return `<div style="display:flex;justify-content:space-between;font-size:0.8rem">
            <span>${symbol}</span>
            <span style="color:${colour(q)}">${price(q)} <small>${formatChange(q?.changePct ?? null)}</small></span>
          </div>`;
      }).join('') + `<div style="font-size:0.65rem;color:var(--muted)">${staleLabel(meta)}</div>`;
    } else {
      const res  = await fetch(`${UPSTOX_BASE}/global`);
      const json = await res.json();
      if (json.status === 'success' && Array.isArray(json.data)) {
        _pollFailures = 0;
        indicesBox.style.display = 'none';
        stocksBox.innerHTML = json.data.map(d => {
          if (!d) return '';
          const name = (d.symbol || '??').replace('^', '').replace('=F', '');
          const price = d.price || 0;
          const change = d.change || 0;
          return `<div style="display:flex;justify-content:space-between;font-size:0.8rem;border-bottom:1px solid rgba(255,255,255,0.05);padding-bottom:0.4rem">
            <span style="color:var(--gold)">${name}</span>
            <span style="color:${change >= 0 ? 'var(--emerald)' : 'var(--red)'}">${price.toLocaleString()} <small>(${Number(change).toFixed(2)}%)</small></span>
          </div>`;
        }).join('');
      } else {
        _pollFailures++;
      }
    }
  } catch (e) {
    _pollFailures++;
    console.warn("Market poll fail:", e);
    if (view === 'india') stocksBox.innerHTML = '<div style="font-size:0.75rem;color:var(--muted)">Market data unavailable.</div>';
  } finally {
    _isPollActive = false;
  }
};

function startMarketAutoRefresh() {
  if (marketPollInterval) clearInterval(marketPollInterval);
  const refresh = async () => {
    try {
      await pollMarkets();
      await loadUpstoxMarketData();
    } catch (e) {
      console.warn("Market refresh fail:", e);
    }
  };
  refresh();
  // [V22.1] Bumped 30s -> 60s to prevent overlapping fetches during market hours
  marketPollInterval = setInterval(refresh, 60000);
}

function hydratePolicy(latestPost) {
  const rbi = document.getElementById('rbiSnippet');
  const sebi = document.getElementById('sebiSnippet');
  const hub = document.getElementById('downloadHub');

  const meta = (latestPost && (latestPost.metadata || latestPost)) || {};
  const rbiText = meta.rbi || (meta.policy && meta.policy.rbi) || latestPost?.rbi;
  const sebiText = meta.sebi || (meta.policy && meta.policy.sebi) || latestPost?.sebi;
  const docs = meta.docs || (meta.policy && meta.policy.docs) || latestPost?.docs || [];

  if (rbi) {
    rbi.textContent = rbiText
      ? (rbiText.substring(0, 300) + (rbiText.length > 300 ? '...' : ''))
      : 'Reserve Bank of India: Accommodative/Neutral policy stance maintained with systemic liquidity and risk surveillance.';
  }
  if (sebi) {
    sebi.textContent = sebiText
      ? (sebiText.substring(0, 300) + (sebiText.length > 300 ? '...' : ''))
      : 'Securities and Exchange Board of India: Active market surveillance, risk parameter enforcement, and clearing house margin monitoring.';
  }

  if (hub) {
    if (docs.length > 0) {
      hub.innerHTML = docs.slice(0, 4).map(doc => `
        <a href="${doc.link || '#'}" target="_blank" rel="noopener noreferrer" class="glass-btn" style="padding:0.4rem 0.6rem; font-size:0.72rem; display:flex; align-items:center; gap:0.4rem; text-decoration:none;">
          <span>📄</span>
          <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${doc.title || 'Official Document'}</span>
          <span>↗</span>
        </a>
      `).join('');
    } else {
      hub.innerHTML = `
        <a href="https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx" target="_blank" rel="noopener noreferrer" class="glass-btn" style="padding:0.4rem 0.6rem; font-size:0.72rem; display:flex; align-items:center; gap:0.4rem; text-decoration:none;">
          <span>🏛️</span>
          <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">RBI Press Releases</span>
          <span>↗</span>
        </a>
        <a href="https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=1&smid=0&ssid=7" target="_blank" rel="noopener noreferrer" class="glass-btn" style="padding:0.4rem 0.6rem; font-size:0.72rem; display:flex; align-items:center; gap:0.4rem; text-decoration:none;">
          <span>⚖️</span>
          <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">SEBI Circulars Desk</span>
          <span>↗</span>
        </a>
      `;
    }
  }
}
// Initial population so desk is never empty
hydratePolicy(null);
document.getElementById('year').textContent = new Date().getFullYear();

// ── Global Exports (bottom reinforcement for module-late consumers) ────────────
window.renderPosts = renderPosts;
window.loadUpstoxMarketData = loadUpstoxMarketData;
window.loadPosts = loadPosts;
window.loadIndiaCalendarData = loadIndiaCalendarData;
window.loadForexFactoryData = loadForexFactoryData;
window.initIntelHub = initIntelHub;
window.initTVAdvChart = initTVAdvChart;
window.pollMarkets = pollMarkets;
