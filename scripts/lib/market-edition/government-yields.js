/**
 * Official 10-year government yields from each country's own publisher: Bank of Canada, Bundesbank (listed
 * federal securities, Svensson curve), Bank of England (nominal par yield) and Japan's Ministry of Finance.
 * Each comes back as { symbol, points: [{ t, close }] } so it slots into the roundup beside the Yahoo series.
 * A publisher that is down or changes format is left out; nothing is estimated.
 */

const REQUEST_TIMEOUT_MS = 15_000;
const HISTORY_DAYS = 800; // enough for a one-year change plus gaps over holidays
const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const utc = (y, m, d) => Date.UTC(y, m - 1, d);
const point = (t, value) => (Number.isFinite(t) && Number.isFinite(value) ? { t, close: value } : null);
const clean = (points) => points.filter(Boolean).sort((a, b) => a.t - b.t);

export function parseBankOfCanada(json) {
  const key = 'BD.CDN.10YR.DQ.YLD';
  return clean((json?.observations || []).map((o) => point(Date.parse(`${o.d}T00:00:00Z`), Number(o[key]?.v))));
}

export function parseBundesbank(csv) {
  return clean(String(csv).split(/\r?\n/).map((line) => {
    const [date, raw] = line.split(';');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return null;
    return point(Date.parse(`${date}T00:00:00Z`), Number(String(raw).replace(',', '.')));
  }));
}

export function parseBankOfEngland(csv) {
  return clean(String(csv).split(/\r?\n/).map((line) => {
    const [date, raw] = line.split(',');
    const m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(date || '');
    return m ? point(utc(Number(m[3]), MONTHS.indexOf(m[2]) + 1, Number(m[1])), Number(raw)) : null;
  }));
}

export function parseJapanMof(csv) {
  const lines = String(csv).split(/\r?\n/);
  const header = lines.findIndex((l) => /^Date,/.test(l));
  if (header < 0) return [];
  const column = lines[header].split(',').indexOf('10Y');
  if (column < 0) return [];
  return clean(lines.slice(header + 1).map((line) => {
    const cells = line.split(',');
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(cells[0] || '');
    return m ? point(utc(Number(m[1]), Number(m[2]), Number(m[3])), Number(cells[column])) : null;
  }));
}

const REIWA_FIRST_YEAR = 2019;

/** The ministry's current-month file: Japanese header ("基準日", "10年") and Reiwa dates such as R8.12.1. */
export function parseJapanMofCurrent(csv) {
  const lines = String(csv).split(/\r?\n/);
  const header = lines.findIndex((l) => l.startsWith('基準日'));
  if (header < 0) return [];
  const column = lines[header].split(',').indexOf('10年');
  if (column < 0) return [];
  return clean(lines.slice(header + 1).map((line) => {
    const cells = line.split(',');
    const m = /^R(\d+)\.(\d{1,2})\.(\d{1,2})$/.exec(cells[0] || '');
    return m ? point(utc(REIWA_FIRST_YEAR - 1 + Number(m[1]), Number(m[2]), Number(m[3])), Number(cells[column])) : null;
  }));
}

export const GOVERNMENT_YIELDS = Object.freeze([
  Object.freeze({
    symbol: 'GOV:CA', parse: parseBankOfCanada, as: 'json',
    url: () => `https://www.bankofcanada.ca/valet/observations/BD.CDN.10YR.DQ.YLD/json?recent=${HISTORY_DAYS}`,
  }),
  Object.freeze({
    symbol: 'GOV:DE', parse: parseBundesbank, as: 'text',
    url: (now) => `https://api.statistiken.bundesbank.de/rest/data/BBSIS/D.I.ZST.ZI.EUR.S1311.B.A604.R10XX.R.A.A._Z._Z.A?startPeriod=${isoDay(now - HISTORY_DAYS * DAY_MS)}&format=csv`,
  }),
  Object.freeze({
    symbol: 'GOV:UK', parse: parseBankOfEngland, as: 'text',
    url: (now) => {
      const d = new Date(now - HISTORY_DAYS * DAY_MS);
      return `https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=${String(d.getUTCDate()).padStart(2, '0')}/${MONTHS[d.getUTCMonth()]}/${d.getUTCFullYear()}&Dateto=now&SeriesCodes=IUDMNPY&CSVF=TN&UsingCodes=Y`;
    },
  }),
  Object.freeze({
    symbol: 'GOV:JP', parse: parseJapanMof, as: 'text',
    url: () => 'https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/historical/jgbcme_all.csv',
    // The history file lags by a few weeks; the current-month file closes the gap.
    extra: Object.freeze({ url: () => 'https://www.mof.go.jp/jgbs/reference/interest_rate/jgbcm.csv', parse: parseJapanMofCurrent, as: 'sjis' }),
  }),
]);

async function readSource(source, symbol, fetchImpl, now) {
  const response = await fetchImpl(source.url(now), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!response.ok) throw new Error(`${symbol} HTTP ${response.status}`);
  if (source.as === 'json') return source.parse(await response.json());
  if (source.as === 'sjis') return source.parse(new TextDecoder('shift_jis').decode(await response.arrayBuffer()));
  return source.parse(await response.text());
}

async function fetchOne(source, fetchImpl, now) {
  const main = await readSource(source, source.symbol, fetchImpl, now);
  // A failed supplement is not fatal: the main file alone is still a valid, if slightly older, series.
  const extra = source.extra ? await readSource(source.extra, source.symbol, fetchImpl, now).catch(() => []) : [];
  const byTime = new Map([...main, ...extra].map((p) => [p.t, p]));
  const points = [...byTime.values()].sort((a, b) => a.t - b.t);
  const since = now - HISTORY_DAYS * DAY_MS;
  const recent = points.filter((p) => p.t >= since);
  if (recent.length < 2) throw new Error(`${source.symbol} returned too few rows`);
  return { symbol: source.symbol, points: recent };
}

/** Histories for the countries whose publisher answered; failures are logged by the caller via `onError`. */
export async function fetchGovernmentYields({ fetchImpl = fetch, now = Date.now(), onError = () => {}, sources = GOVERNMENT_YIELDS } = {}) {
  const results = await Promise.allSettled(sources.map((source) => fetchOne(source, fetchImpl, now)));
  return results.flatMap((r) => {
    if (r.status === 'fulfilled') return [r.value];
    onError(r.reason);
    return [];
  });
}
