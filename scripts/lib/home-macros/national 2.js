/**
 * Direct feeds from national statistics offices, for the four figures the OECD lacks or carries late:
 *   China   unemployment  NBS (data.stats.gov.cn), urban surveyed unemployment rate, monthly
 *   India   unemployment  MoSPI PLFS (api.mospi.gov.in), 15+, all persons, rural + urban, monthly (CWS)
 *   Brazil  unemployment  IBGE SIDRA (apisidra.ibge.gov.br) PNAD Contínua table 6381, rolling three months
 *   Japan   CPI           Statistics Bureau of Japan via the e-Stat Statistics Dashboard API, all items y/y
 * All are keyless. Each loader returns { [countryCode]: series } for its one country and throws when the
 * response is unusable, so the indicator falls back to the OECD, IMF and World Bank (combine.js).
 */
import { toSeries, HISTORY_POINTS } from './series.js';

const pad = (n) => String(n).padStart(2, '0');
const FULL_MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);

function oneCountry(code, label, points, note) {
  const series = toSeries(points);
  if (!series) throw new Error(`${label}: no data`);
  return { [code]: note ? { ...series, note } : series };
}

const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

// --- China: NBS easyquery (monthly database hgyd, indicator A0E0101 = urban surveyed unemployment rate) ---
export const NBS_API = 'https://data.stats.gov.cn/english/easyquery.htm';
export const NBS_INDICATOR = 'A0E0101';

export function nbsUrl(now) {
  const dfwds = JSON.stringify([{ wdcode: 'zb', valuecode: 'A0E01' }, { wdcode: 'sj', valuecode: `LAST${HISTORY_POINTS + 3}` }]);
  return `${NBS_API}?m=QueryData&dbcode=hgyd&rowcode=zb&colcode=sj&wds=${encodeURIComponent('[]')}&dfwds=${encodeURIComponent(dfwds)}&k1=${now}`;
}

export function parseNbs(payload) {
  const nodes = payload?.returndata?.datanodes;
  if (payload?.returncode !== 200 || !Array.isArray(nodes)) throw new Error('NBS: unexpected response');
  const points = nodes
    .filter((n) => n?.data?.hasdata && n.wds?.some((w) => w.wdcode === 'zb' && w.valuecode === NBS_INDICATOR))
    .map((n) => {
      const month = n.wds.find((w) => w.wdcode === 'sj')?.valuecode ?? '';
      return { period: /^\d{6}$/.test(month) ? `${month.slice(0, 4)}-${month.slice(4)}` : null, value: num(n.data.data) };
    });
  return oneCountry('CN', 'NBS', points);
}

// --- India: MoSPI PLFS monthly unemployment rate (indicator 3, frequency 3 = monthly) ---
export const MOSPI_API = 'https://api.mospi.gov.in';
const MOSPI_PAGE = 100;
const MOSPI_MAX_PAGES = 12;

export const mospiUrl = (year, page) =>
  `${MOSPI_API}/api/plfs/getData?indicator_code=3&frequency_code=3&year=${year - 1},${year}&month_code=1,2,3,4,5,6,7,8,9,10,11,12&Format=JSON&limit=${MOSPI_PAGE}&page=${page}`;

export function parseMospi(rows) {
  const points = rows
    .filter((r) => r?.AgeGroup === '15 years and above' && r.gender === 'person' && r.sector === 'rural + urban')
    .map((r) => {
      const month = FULL_MONTHS.indexOf(r.month) + 1;
      return { period: month && /^\d{4}$/.test(String(r.year)) ? `${r.year}-${pad(month)}` : null, value: num(r.value) };
    });
  return oneCountry('IN', 'MoSPI', points);
}

/** Every PLFS row for this and last year, following MoSPI's 100-row pages. */
export async function loadMospi(fetchJson, year) {
  const rows = [];
  for (let page = 1; page <= MOSPI_MAX_PAGES; page += 1) {
    const body = await fetchJson(mospiUrl(year, page));
    if (!Array.isArray(body?.data)) throw new Error(`MoSPI: ${body?.error || body?.message || body?.msg || 'unexpected response'}`);
    rows.push(...body.data);
    if (body.data.length < MOSPI_PAGE) break;
  }
  return parseMospi(rows);
}

// --- Brazil: IBGE SIDRA, PNAD Contínua table 6381, variable 4099 (unemployment rate, 14+) ---
export const SIDRA_URL = `https://apisidra.ibge.gov.br/values/t/6381/n1/all/v/4099/p/last%20${HISTORY_POINTS}`;
const BRAZIL_NOTE = 'IBGE rolling three-month rate, for the three months ending in the month shown.';

export function parseSidra(payload) {
  if (!Array.isArray(payload) || payload.length < 2 || payload[0]?.D3C === undefined) throw new Error('IBGE: unexpected response');
  const points = payload.slice(1).map((r) => ({
    period: /^\d{6}$/.test(r?.D3C ?? '') ? `${r.D3C.slice(0, 4)}-${r.D3C.slice(4)}` : null,
    value: num(r?.V),
  }));
  return oneCountry('BR', 'IBGE', points, BRAZIL_NOTE);
}

// --- Japan: e-Stat Statistics Dashboard, CPI all items, change from a year earlier (2020 and 2025 bases) ---
// The 2025 base replaced the 2020 base in August 2026; both codes are asked for, the 2025 one wins a month.
export const ESTAT_CPI_CODES = Object.freeze(['0703010601010030000', '0703010501010030000']);

export function estatUrl(now) {
  const end = new Date(now);
  const start = new Date(Date.UTC(end.getUTCFullYear() - 2, end.getUTCMonth(), 1));
  const code = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}00`;
  return `https://dashboard.e-stat.go.jp/api/1.0/Json/getData?IndicatorCode=${ESTAT_CPI_CODES.join(',')}&RegionCode=00000&Cycle=1&IsSeasonalAdjustment=1&TimeFrom=${code(start)}&TimeTo=${code(end)}`;
}

export function parseEstat(payload) {
  const stats = payload?.GET_STATS;
  if (String(stats?.RESULT?.status) !== '0') throw new Error(`e-Stat: ${stats?.RESULT?.errorMsg ?? 'unexpected response'}`);
  const raw = stats?.STATISTICAL_DATA?.DATA_INF?.DATA_OBJ;
  const values = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((o) => o?.VALUE ?? o);
  const byMonth = new Map();
  for (const code of ESTAT_CPI_CODES) {
    for (const v of values.filter((x) => x?.['@indicator'] === code && x['@regionCode'] === '00000')) {
      const time = /^(\d{4})(\d{2})00$/.exec(v['@time'] ?? '');
      const period = time ? `${time[1]}-${time[2]}` : null;
      if (period && !byMonth.has(period) && Number.isFinite(num(v.$))) byMonth.set(period, num(v.$));
    }
  }
  return oneCountry('JP', 'e-Stat', [...byMonth].map(([period, value]) => ({ period, value })));
}
