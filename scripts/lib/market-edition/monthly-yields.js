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
  Object.freeze({ id: 'au', iso: 'AUS', name: 'Australia', series: 'IRLTLT01AUM156N' }),
  Object.freeze({ id: 'fr', iso: 'FRA', name: 'France', series: 'IRLTLT01FRM156N' }),
  Object.freeze({ id: 'it', iso: 'ITA', name: 'Italy', series: 'IRLTLT01ITM156N' }),
  Object.freeze({ id: 'kr', iso: 'KOR', name: 'South Korea', series: 'IRLTLT01KRM156N' }),
  Object.freeze({ id: 'mx', iso: 'MEX', name: 'Mexico', series: 'IRLTLT01MXM156N' }),
  Object.freeze({ id: 'za', iso: 'ZAF', name: 'South Africa', series: 'IRLTLT01ZAM156N' }),
]);

const OECD_URL = `https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_FINMARK,4.0/${'AUS+FRA+ITA+KOR+MEX+ZAF'}.M.IRLT.PA.....?startPeriod=2024-01`;

/** Map of ISO3 -> [{ month: 'YYYY-MM', value }] oldest first, from the OECD's SDMX CSV; rows that are not numbers are dropped. */
export function parseOecdCsv(csv) {
  const [header, ...lines] = String(csv).split(/\r?\n/);
  const cols = header.split(',');
  const [area, period, obs] = ['REF_AREA', 'TIME_PERIOD', 'OBS_VALUE'].map((c) => cols.indexOf(c));
  const byCountry = new Map();
  if (area < 0 || period < 0 || obs < 0) return byCountry;
  for (const line of lines) {
    const cells = line.split(',');
    const value = Number(cells[obs]);
    if (!/^\d{4}-\d{2}$/.test(cells[period] || '') || cells[obs] === '' || !Number.isFinite(value)) continue;
    byCountry.set(cells[area], [...(byCountry.get(cells[area]) ?? []), { month: cells[period], value }]);
  }
  for (const points of byCountry.values()) points.sort((a, b) => a.month.localeCompare(b.month));
  return byCountry;
}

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

const MAX_ATTEMPTS = 4;
const RETRY_BASE_MS = 1_500;
const RETRYABLE = (status) => status === 403 || status === 429 || status >= 500;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One series' CSV text. FRED answers bursts with sporadic 403s, so a refused request waits (longer each time) and tries again. */
async function fetchSeriesCsv(country, { fetchImpl, sleep }) {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${country.series}&cosd=${HISTORY_START}`;
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { 'User-Agent': 'blogspro-market-desk/1.0 (+https://blogspro.in)' } });
    if (response.ok) return response.text();
    if (!RETRYABLE(response.status) || attempt === MAX_ATTEMPTS) throw new Error(`${country.name} HTTP ${response.status}`);
    await sleep(RETRY_BASE_MS * attempt);
  }
}

/** All six countries in one OECD request: an empty map (after reporting) when it fails. */
async function fetchOecdSeries({ fetchImpl, onError }) {
  try {
    const response = await fetchImpl(OECD_URL, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { Accept: 'application/vnd.sdmx.data+csv;version=2.0.0' } });
    if (!response.ok) throw new Error(`OECD yields HTTP ${response.status}`);
    return parseOecdCsv(await response.text());
  } catch (error) {
    onError(error);
    return new Map();
  }
}

/**
 * Rows for the countries whose series loaded. The OECD publishes the series itself and answers all six in one request;
 * any country it lacks is fetched from FRED's republished copy one at a time, since FRED sits behind bot protection that
 * refuses some requests at random. A failure leaves that country out.
 */
export async function fetchMonthlyYields({ fetchImpl = fetch, onError = () => {}, sleep = pause } = {}) {
  const oecd = await fetchOecdSeries({ fetchImpl, onError });
  const rows = [];
  for (const country of MONTHLY_YIELDS) {
    try {
      const points = oecd.get(country.iso) ?? parseFredCsv(await fetchSeriesCsv(country, { fetchImpl, sleep }));
      const row = monthlyRow(country, points);
      if (!row) throw new Error(`${country.name} returned too few rows`);
      rows.push(row);
    } catch (error) {
      onError(error);
    }
  }
  return rows;
}
