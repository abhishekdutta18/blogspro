/**
 * FRED (fred.stlouisfed.org) keyless CSV downloads for central-bank balance sheets and broad money.
 * Each series is one CSV: observation_date,<ID>, with "." where FRED has no value.
 */

export const FRED_CSV = (id) => `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`;

export const FRED_SERIES = Object.freeze([
  { id: 'WALCL', country: 'US', label: 'Federal Reserve total assets', unit: 'US$ million', frequency: 'weekly', kind: 'balanceSheet' },
  { id: 'M2SL', country: 'US', label: 'US M2 money stock', unit: 'US$ billion', frequency: 'monthly', kind: 'broadMoney' },
  { id: 'ECBASSETSW', country: 'EU', label: 'Eurosystem total assets', unit: 'euro million', frequency: 'weekly', kind: 'balanceSheet' },
  { id: 'JPNASSETS', country: 'JP', label: 'Bank of Japan total assets', unit: '100 million yen', frequency: 'monthly', kind: 'balanceSheet' },
]);

const DAY_MS = 86_400_000;
const YEAR_MATCH_DAYS = 20;

/** [{ date, value }] oldest first; rows with no number (FRED prints ".") are dropped. */
export function parseFredCsv(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .slice(1)
    .map((row) => row.split(','))
    .filter(([date, value]) => /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && value !== undefined && value.trim() !== '' && value.trim() !== '.')
    .map(([date, value]) => ({ date, value: Number(value) }))
    .filter((p) => Number.isFinite(p.value))
    .sort((a, b) => a.date.localeCompare(b.date));
}

const round1 = (n) => Math.round(n * 10) / 10;

/** Latest point against the point nearest one year earlier (within 20 days), or null when there is none. */
export function yearOnYear(points) {
  const latest = points.at(-1);
  if (!latest) return null;
  const target = Date.parse(`${latest.date}T00:00:00Z`) - 365 * DAY_MS;
  let best = null;
  for (const p of points.slice(0, -1)) {
    const gap = Math.abs(Date.parse(`${p.date}T00:00:00Z`) - target);
    if (gap <= YEAR_MATCH_DAYS * DAY_MS && (best === null || gap < best.gap)) best = { gap, point: p };
  }
  if (!best || best.point.value === 0) return null;
  return {
    asOn: latest.date,
    value: latest.value,
    yearAgoValue: best.point.value,
    pct: round1(((latest.value - best.point.value) / Math.abs(best.point.value)) * 100),
  };
}
