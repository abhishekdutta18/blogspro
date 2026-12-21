/**
 * Intraday series for the stock explorer's 1H / 1D / 1W ranges, cut from one Wickline response per stock:
 * /api/yahoo/chart?tf=1m, the last ~7 NSE sessions of one-minute bars. Each bar has `time` (the exchange's
 * wall clock presented as UTC) and `utcTime` (the real instant); only utcTime is used here. IST is UTC+5:30,
 * a whole number of 5- and 15-minute steps, so steps counted from the epoch line up with the 09:15 open.
 */

const IST_OFFSET_S = 19_800;
const MINUTE_S = 60;

/** Each range: how much of the minute bars it covers and the step it is shown in. */
export const INTRADAY_RANGES = Object.freeze({
  '1H': Object.freeze({ sessions: 1, lastMinutes: 60, stepS: MINUTE_S }),
  '1D': Object.freeze({ sessions: 1, stepS: 5 * MINUTE_S }),
  '1W': Object.freeze({ sessions: 5, stepS: 15 * MINUTE_S }),
});

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const roundPaise = (value) => Math.round(value * 100) / 100;

/** 'YYYY-MM-DD' of the Indian trading day a UTC instant (seconds) falls on. */
export const istSession = (utcSeconds) => new Date((utcSeconds + IST_OFFSET_S) * 1000).toISOString().slice(0, 10);

/** [[startMs, close]] per step, each step closing on its last bar; bars must be in time order. */
function bucket(bars, stepS) {
  const steps = new Map();
  for (const bar of bars) steps.set(Math.floor(bar.utcTime / stepS) * stepS, bar.close);
  return [...steps].map(([start, close]) => [start * 1000, roundPaise(close)]);
}

/**
 * { session, '1H', '1D', '1W' } from one-minute bars, each range [[epochMs, close]] in time order, or null
 * when no bar has a time and a price. `session` is the latest trading day in the bars.
 */
export function intradayFromBars(bars) {
  if (!Array.isArray(bars)) return null;
  const valid = bars.filter((b) => isNumber(b?.utcTime) && isNumber(b?.close)).sort((a, b) => a.utcTime - b.utcTime);
  if (valid.length === 0) return null;
  const sessions = [...new Set(valid.map((b) => istSession(b.utcTime)))];
  const within = (count) => {
    const keep = new Set(sessions.slice(-count));
    return valid.filter((b) => keep.has(istSession(b.utcTime)));
  };
  const out = { session: sessions.at(-1) };
  for (const [range, { sessions: count, lastMinutes, stepS }] of Object.entries(INTRADAY_RANGES)) {
    const series = bucket(within(count), stepS);
    out[range] = lastMinutes ? series.slice(-lastMinutes) : series;
  }
  return out;
}
