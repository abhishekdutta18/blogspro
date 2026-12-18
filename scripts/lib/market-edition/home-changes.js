/**
 * The closes one month and one year before each homepage instrument's latest daily close (data/markets/changes.json),
 * so the browser can show 1M and 1Y changes against the live price it already has. A change needs a base that is
 * right whatever the live price is, which is why the file holds base closes, not finished percentages: Yahoo's
 * latest daily close for currencies is unreliable, but the older closes used as bases are not.
 * `unit` says how the browser formats the move: 'pct' (percent) or 'bp' (a yield, basis points).
 */
import { closeAt, monthsBack } from './morning-roundup.js';

const MIN_POINTS = 2;
const roundBase = (value) => (Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : null);

/** { month, year } base closes measured back from the series' own latest close; null where history does not reach. */
export function baseCloses(points) {
  if (!Array.isArray(points) || points.length < MIN_POINTS) return null;
  const last = points[points.length - 1];
  return { month: roundBase(closeAt(points, monthsBack(last.t, 1))), year: roundBase(closeAt(points, monthsBack(last.t, 12))) };
}

/**
 * The file contents for this run. `instruments` are home instruments ({ symbol, style }); `histories[i]` is the
 * i-th instrument's daily series. A failed or too-short series keeps the previous row. `fresh` counts rows built
 * this run; zero means nothing new was learned and the caller leaves the old file in place.
 */
export function buildChangesFile(instruments, histories, { previous = null, now = Date.now() } = {}) {
  const kept = new Map((Array.isArray(previous?.items) ? previous.items : []).map((item) => [item.symbol, item]));
  const rows = instruments.map((instrument, index) => {
    const bases = baseCloses(histories[index]?.points);
    if (bases && (bases.month !== null || bases.year !== null)) {
      return { item: { symbol: instrument.symbol, unit: instrument.style === 'yield' ? 'bp' : 'pct', ...bases }, fresh: true };
    }
    const old = kept.get(instrument.symbol);
    return old ? { item: old, fresh: false } : null;
  }).filter(Boolean);
  return { generatedAt: now, fresh: rows.filter((r) => r.fresh).length, items: rows.map((r) => r.item) };
}
