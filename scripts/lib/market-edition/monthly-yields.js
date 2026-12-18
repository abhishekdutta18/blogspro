/**
 * Monthly 10-year government bond yields for G20 countries with no daily official feed here (Australia, France,
 * Italy, Korea, Mexico, South Africa), from the OECD series that FRED republishes as plain CSV. The values are
 * monthly averages and arrive a month or two late, so they are shown in their own table and never mixed into the
 * daily roundup. India, Brazil, Turkey, China, Indonesia and Saudi Arabia have no such series.
 */

const REQUEST_TIMEOUT_MS = 15_000;
const BASIS_POINTS = 100;
const MONTHS_PER_YEAR = 12;
const HISTORY_START = '2024-01-01';

export const MONTHLY_YIELDS = Object.freeze([
  Object.freeze({ id: 'au', name: 'Australia', series: 'IRLTLT01AUM156N' }),
  Object.freeze({ id: 'fr', name: 'France', series: 'IRLTLT01FRM156N' }),
  Object.freeze({ id: 'it', name: 'Italy', series: 'IRLTLT01ITM156N' }),
  Object.freeze({ id: 'kr', name: 'South Korea', series: 'IRLTLT01KRM156N' }),
  Object.freeze({ id: 'mx', name: 'Mexico', series: 'IRLTLT01MXM156N' }),
  Object.freeze({ id: 'za', name: 'South Africa', series: 'IRLTLT01ZAM156N' }),
]);

/** [{ month: 'YYYY-MM', value }] oldest first, from a FRED CSV; rows with no value (".") are dropped. */
export function parseFredCsv(csv) {
  return String(csv).split(/\r?\n/).flatMap((line) => {
    const [date, raw] = line.split(',');
    const value = Number(raw);
    return /^\d{4}-\d{2}-\d{2}$/.test(date || '') && raw !== '.' && Number.isFinite(value) ? [{ month: date.slice(0, 7), value }] : [];
  });
}

const monthIndex = (month) => Number(month.slice(0, 4)) * MONTHS_PER_YEAR + Number(month.slice(5, 7)) - 1;

/** The row for a country: latest month and level, and the changes in basis points against 1 and 12 months before. */
export function monthlyRow(country, points) {
  if (points.length < 2) return null;
  const last = points[points.length - 1];
  const at = (back) => points.find((p) => monthIndex(p.month) === monthIndex(last.month) - back);
  const change = (back) => {
    const before = at(back);
    return before ? Math.round((last.value - before.value) * BASIS_POINTS) : null;
  };
  return { id: country.id, name: country.name, month: last.month, level: last.value, monthChange: change(1), yearChange: change(MONTHS_PER_YEAR) };
}

/** Rows for the countries whose series loaded; a failure leaves that country out. */
export async function fetchMonthlyYields({ fetchImpl = fetch, onError = () => {} } = {}) {
  const results = await Promise.allSettled(MONTHLY_YIELDS.map(async (country) => {
    const response = await fetchImpl(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${country.series}&cosd=${HISTORY_START}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${country.name} HTTP ${response.status}`);
    const row = monthlyRow(country, parseFredCsv(await response.text()));
    if (!row) throw new Error(`${country.name} returned too few rows`);
    return row;
  }));
  return results.flatMap((r) => {
    if (r.status === 'fulfilled') return [r.value];
    onError(r.reason);
    return [];
  });
}
