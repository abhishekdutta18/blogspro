/**
 * The longer view of the instrument picked in the Markets table (week, month, year to date, 52-week high, moving
 * averages) from /data/markets/trends.json, which the server refreshes every six hours from daily closes.
 */
export const TRENDS_URL = '/data/markets/trends.json';
const MAX_AGE_MS = 10 * 86_400_000; // an older entry has stopped updating; showing it would mislead

const finite = Number.isFinite;
const signed = (value) => `${Number(value.toFixed(1)) > 0 ? '+' : ''}${value.toFixed(1).replace(/^-0\.0$/, '0.0').replace('-', '−')}%`;

/** Trends by symbol from the file's JSON; entries of the wrong shape or too old are dropped. */
export function parseTrends(json, now = Date.now()) {
  const items = Array.isArray(json?.items) ? json.items : [];
  return new Map(items
    .filter((i) => typeof i?.symbol === 'string' && finite(i.fromHigh) && finite(i.asOf) && now - i.asOf <= MAX_AGE_MS)
    .map((i) => [i.symbol, i]));
}

function averages({ above50, above200 }) {
  if (above50 === above200) return `${above50 ? 'above' : 'below'} its 50- and 200-day averages`;
  return above50 ? 'above its 50-day but below its 200-day average' : 'below its 50-day but above its 200-day average';
}

/** "1 week +1.2% · 1 month −3.0% · this year +7.2% · 5.8% below its 52-week high · above its ..." or ''. */
export function trendLine(trend) {
  if (!trend) return '';
  const high = Math.abs(trend.fromHigh).toFixed(1);
  const day = new Date(trend.asOf).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return [
    finite(trend.week) && `1 week ${signed(trend.week)}`,
    finite(trend.month) && `1 month ${signed(trend.month)}`,
    finite(trend.ytd) && `this year ${signed(trend.ytd)}`,
    high === '0.0' ? 'at its 52-week high' : `${high}% below its 52-week high`,
    averages(trend),
    `daily closes to ${day}`,
  ].filter(Boolean).join(' · ');
}

/** The file's trends, or an empty map when it is missing or malformed. */
export async function loadTrends(fetchImpl = fetch) {
  try {
    const res = await fetchImpl(TRENDS_URL, { cache: 'no-cache' });
    return res.ok ? parseTrends(await res.json()) : new Map();
  } catch {
    return new Map();
  }
}
