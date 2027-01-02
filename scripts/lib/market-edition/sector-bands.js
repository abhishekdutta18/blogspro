/**
 * The price at which a sector call is wrong: a close beyond the index's own normal two-week move, on the side that
 * hurts the call. Measured the same way for every sector (20-session volatility scaled to 10 sessions), so one call is
 * not cancelled by a half-percent wobble while another needs an 11% move.
 */
import { fixed, withLatestClose } from './market-data.js';

const VOL_SESSIONS = 20;
const HORIZON_SESSIONS = 10;
const LEVEL = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** Standard deviation of the last 20 daily moves, times root 10; null without enough closes. */
export function twoWeekMove(points) {
  if (!Array.isArray(points) || points.length <= VOL_SESSIONS) return null;
  const closes = points.slice(-(VOL_SESSIONS + 1)).map((p) => p.close);
  const moves = closes.slice(1).map((close, i) => Math.log(close / closes[i]));
  const mean = moves.reduce((sum, m) => sum + m, 0) / moves.length;
  const variance = moves.reduce((sum, m) => sum + (m - mean) ** 2, 0) / (moves.length - 1);
  return variance > 0 ? Math.sqrt(variance * HORIZON_SESSIONS) : null;
}

/** Sector name -> { low, high, pct } around the last price, for every sector with enough history. */
export function sectorBands(quotes, histories) {
  const points = new Map(histories.map((h) => [h.symbol, h.points]));
  return new Map(quotes.filter((q) => q.ok).flatMap((q) => {
    const move = twoWeekMove(withLatestClose(points.get(q.symbol), q));
    return move ? [[q.name, { low: q.price * (1 - move), high: q.price * (1 + move), pct: move * 100 }]] : [];
  }));
}

/** "closes below 30,912 (-3.3%)" for an overweight call, or '' without a band. */
export function limitText(call, band) {
  if (!band) return '';
  const pct = fixed(band.pct, 1);
  if (call === 'overweight') return `Closes below ${LEVEL.format(band.low)} (−${pct}%)`;
  if (call === 'underweight') return `Closes above ${LEVEL.format(band.high)} (+${pct}%)`;
  return `Closes outside ${LEVEL.format(band.low)} to ${LEVEL.format(band.high)} (±${pct}%)`;
}
