// charts.js — Builds the monthly report's charts from real market data, in the BlogsPro chart
// engine schema (js/chart-engine/prompt-spec.js), so the future report page can render them
// with renderChart(). Numbers come only from the data passed in; nothing is estimated here.
// Pure: no I/O.

/** Trading sessions treated as "one month" (market_history.json holds closes without dates). */
export const SESSIONS_PER_MONTH = 21;

const INDICES = Object.freeze([
  ['^NSEI', 'Nifty 50'],
  ['^BSESN', 'Sensex'],
  ['^NSEBANK', 'Nifty Bank'],
]);
const HISTORY_SOURCE = 'Source: Yahoo Finance daily closes';
const WINDOW_NOTE = `Last ${SESSIONS_PER_MONTH} trading sessions`;

const round2 = n => Math.round(n * 100) / 100;

/**
 * Percent change over the last `sessions` closes, or null when the series is too short or
 * holds non-numbers.
 * @param {number[]} closes oldest first
 * @param {number} [sessions]
 * @returns {number|null}
 */
export function monthChange(closes, sessions = SESSIONS_PER_MONTH) {
  if (!Array.isArray(closes) || closes.length <= sessions) return null;
  const last = closes[closes.length - 1];
  const base = closes[closes.length - 1 - sessions];
  if (!Number.isFinite(last) || !Number.isFinite(base) || base === 0) return null;
  return round2(((last - base) / base) * 100);
}

/** Headline tiles: month change for each index that has enough history. */
function indexStats(history) {
  const rows = INDICES.map(([sym, name]) => [name, monthChange(history[sym])]).filter(([, v]) => v !== null);
  if (rows.length === 0) return null;
  return {
    type: 'stats', title: 'Index moves this month', subtitle: WINDOW_NOTE, source: HISTORY_SOURCE,
    labels: rows.map(([name]) => name),
    datasets: [{ name: 'values', values: rows.map(([, v]) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`) }],
  };
}

/** Column chart of the same index moves, so the page has a visual next to the tiles. */
function indexColumn(history) {
  const rows = INDICES.map(([sym, name]) => [name, monthChange(history[sym])]).filter(([, v]) => v !== null);
  if (rows.length === 0) return null;
  return {
    type: 'column', title: 'Index change over the month', subtitle: WINDOW_NOTE, unit: '%',
    source: HISTORY_SOURCE, data: [['Index', 'Change'], ...rows],
  };
}

/** Nifty 50 closes across the month, labelled by session because the source has no dates. */
function niftyTrend(history) {
  const closes = history['^NSEI'];
  if (!Array.isArray(closes) || closes.length <= SESSIONS_PER_MONTH) return null;
  const window = closes.slice(-(SESSIONS_PER_MONTH + 1));
  const rows = window.map((c, i) => [`T-${window.length - 1 - i}`, Number.isFinite(c) ? round2(c) : null]);
  return {
    type: 'line', title: 'Nifty 50 close, session by session', subtitle: `${WINDOW_NOTE}; T-0 is the latest`,
    source: HISTORY_SOURCE, data: [['Session', 'Close'], ...rows],
  };
}

/**
 * Best and worst Nifty 50 constituents (".NS" symbols) by month change.
 * @param {Record<string, number[]>} history
 * @param {number} [each] how many from each end
 */
export function topMovers(history, each = 5) {
  const moves = Object.entries(history)
    .filter(([sym]) => sym.endsWith('.NS'))
    .map(([sym, closes]) => [sym.replace(/\.NS$/, ''), monthChange(closes)])
    .filter(([, v]) => v !== null)
    .sort((a, b) => b[1] - a[1]);
  if (moves.length < 2) return [];
  const n = Math.min(each, Math.floor(moves.length / 2));
  return [...moves.slice(0, n), ...moves.slice(-n)];
}

function moversBar(history) {
  const rows = topMovers(history);
  if (rows.length === 0) return null;
  return {
    type: 'bar', title: 'Biggest Nifty 50 movers this month', subtitle: WINDOW_NOTE, unit: '%',
    source: HISTORY_SOURCE, data: [['Stock', 'Change'], ...rows],
  };
}

/**
 * Fear & Greed gauge, only when the fetcher returned a real reading. The fetcher falls back to a
 * made-up "Neutral (50)" on failure; that fallback's summary does not start with FEAR & GREED.
 * @param {{ summary?: string, value?: number|string, label?: string }|null|undefined} sentiment
 */
function sentimentGauge(sentiment) {
  if (!sentiment || !String(sentiment.summary ?? '').startsWith('FEAR & GREED')) return null;
  const value = Number(sentiment.value);
  if (!Number.isFinite(value)) return null;
  return {
    type: 'gauge', title: 'Crypto Fear & Greed index', label: sentiment.label || 'Fear & Greed', value,
    min: 0, max: 100, redFrom: 0, redTo: 25, yellowFrom: 25, yellowTo: 45, source: 'Source: alternative.me',
  };
}

/**
 * All charts the data supports, in page order. Charts without enough data are left out.
 * @param {{ history?: Record<string, number[]>, sentiment?: object|null }} input
 * @returns {object[]}
 */
export function buildMonthlyCharts({ history = {}, sentiment = null } = {}) {
  return [
    indexStats(history), indexColumn(history), niftyTrend(history), moversBar(history), sentimentGauge(sentiment),
  ].filter(Boolean);
}

/** The charts as <chart-data> blocks, the form the BlogsPro pipeline renders inside articles. */
export function chartBlocks(charts) {
  return charts.map(c => `<chart-data>${JSON.stringify(c)}</chart-data>`).join('\n\n');
}
