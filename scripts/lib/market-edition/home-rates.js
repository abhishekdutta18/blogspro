/**
 * The homepage's country 10-year yields (data/markets/rates.json), in the row shape of data/markets.json plus
 * `month` and `year` (changes in basis points) and `period` (the date or month the figure is for, shown in the
 * table's "As of" column). Yields are daily series, monthly averages or aggregator readings, never live quotes,
 * so `asOf` is null and `live` false. A country whose source failed keeps its previous row.
 */
import { toRow } from './morning-roundup.js';
import { RATES_DISPLAY } from './home-universe.js';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const YIELD_DIGITS = 2;

/** "+12 bp", "-5 bp", "0 bp"; "—" when the change is unknown. The size is rounded before the sign is chosen. */
export function formatBp(value) {
  if (!Number.isFinite(value)) return '—';
  const size = Math.round(Math.abs(value));
  return `${size === 0 ? '' : value > 0 ? '+' : '-'}${size} bp`;
}

const directionOf = (value) => {
  const size = Number.isFinite(value) ? Math.round(Math.abs(value)) : 0;
  return size === 0 ? 'flat' : value > 0 ? 'up' : 'down';
};

/** "17 Dec" from an epoch in ms (UTC), or from an ISO day "2026-12-17". */
function dayLabel(value) {
  const date = typeof value === 'number' ? new Date(value) : new Date(`${value}T00:00:00Z`);
  return `${date.getUTCDate()} ${MONTH_NAMES[date.getUTCMonth()]}`;
}

const monthLabel = (iso) => `${MONTH_NAMES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

function toItem(display, figures) {
  const { level, day, month, year, period } = figures;
  return {
    symbol: display.symbol,
    price: `${level.toFixed(YIELD_DIGITS)}%`,
    change: formatBp(day),
    direction: directionOf(day),
    isPositive: directionOf(day) !== 'down',
    range: null,
    open: null,
    asOf: null,
    live: false,
    last: level,
    prevClose: null,
    month: formatBp(month),
    year: formatBp(year),
    period,
    fmt: null,
    points: [],
  };
}

/** The figures for one country from whichever source feeds it, or null when that source gave nothing. */
function figuresFor(display, { histories, monthly, aggregator }) {
  if (display.source === 'daily') {
    const points = histories.find((h) => h.symbol === display.key)?.points ?? [];
    if (points.length < 2) return null;
    const row = toRow({ kind: 'yield' }, points);
    return { level: row.level, day: row.day, month: row.month, year: row.year, period: dayLabel(points[points.length - 1].t) };
  }
  if (display.source === 'monthly') {
    const row = monthly.find((m) => m.id === display.key);
    return row ? { level: row.level, day: null, month: row.monthChange, year: row.yearChange, period: monthLabel(`${row.month}-01`) } : null;
  }
  const row = aggregator.find((a) => a.id === display.key);
  return row ? { level: row.level, day: null, month: row.monthChange, year: row.yearChange, period: dayLabel(row.date) } : null;
}

/**
 * The file contents for this run. `fresh` counts countries built from this run's sources; zero means nothing new
 * was learned and the caller leaves the old file in place.
 */
export function buildRatesFile({ histories = [], monthly = [], aggregator = [] }, { previous = null, now = Date.now() } = {}) {
  const kept = new Map((Array.isArray(previous?.items) ? previous.items : []).map((item) => [item.symbol, item]));
  const rows = RATES_DISPLAY.map((display) => {
    const figures = figuresFor(display, { histories, monthly, aggregator });
    if (figures) return { item: toItem(display, figures), fresh: true };
    const old = kept.get(display.symbol);
    return old ? { item: old, fresh: false } : null;
  }).filter(Boolean);
  return { generatedAt: now, fresh: rows.filter((r) => r.fresh).length, items: rows.map((r) => r.item) };
}
