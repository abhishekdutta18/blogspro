/**
 * Macro feed parsers, run against saved copies of the real responses (tests/fixtures/macros/):
 * World Bank WDI JSON, IMF DataMapper JSON (trimmed to the ten countries plus one other) and the BIS
 * central bank policy rate CSV. Each parser must report a country with no data as null, not guess.
 * The OECD SDMX-JSON fixtures and the IMF NGDP_RPCH, PCPIPCH, LUR and BCA_NGDPD fixtures are trimmed copies in
 * the live responses' shape: the newest OECD values (and the IMF CPI and unemployment values for 2024 to 2026)
 * are what the live APIs returned on 2026-12-17, the earlier points are filler for the history.
 * National offices: the IBGE and e-Stat fixtures carry the live values of 2026-12-17; the NBS and MoSPI fixtures
 * follow those APIs' documented shapes (MoSPI's as read by lib/home-policy) with filler values.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COUNTRIES } from '../scripts/lib/home-macros/countries.js';
import { worldBankUrl, parseWorldBank } from '../scripts/lib/home-macros/worldbank.js';
import { imfUrl, parseImf } from '../scripts/lib/home-macros/imf.js';
import { bisUrls, parseCsv, parseBisPolicy } from '../scripts/lib/home-macros/bis.js';
import { oecdUrl, parseOecd } from '../scripts/lib/home-macros/oecd.js';
import { periodEnd, pickFreshest } from '../scripts/lib/home-macros/combine.js';
import { nbsUrl, parseNbs, mospiUrl, parseMospi, loadMospi, SIDRA_URL, parseSidra, estatUrl, parseEstat } from '../scripts/lib/home-macros/national.js';

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/macros/${name}`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(fixture(name));
const codes = COUNTRIES.map((c) => c.code);

test('the ten largest economies by nominal GDP, in rank order', () => {
  assert.deepEqual(codes, ['US', 'CN', 'DE', 'JP', 'IN', 'GB', 'FR', 'IT', 'CA', 'BR']);
  assert.equal(new Set(COUNTRIES.map((c) => c.iso3)).size, 10);
  assert.ok(Object.isFrozen(COUNTRIES));
});

test('worldBankUrl asks for all ten countries and a year window in one request', () => {
  const url = new URL(worldBankUrl('FP.CPI.TOTL.ZG', COUNTRIES, { fromYear: 2014, toYear: 2026 }));
  assert.equal(url.origin + url.pathname, 'https://api.worldbank.org/v2/country/USA;CHN;DEU;JPN;IND;GBR;FRA;ITA;CAN;BRA/indicator/FP.CPI.TOTL.ZG');
  assert.deepEqual([...url.searchParams], [['format', 'json'], ['date', '2014:2026'], ['per_page', '200']]);
});

test('parseWorldBank takes each country\'s newest non-empty year and keeps a short history', () => {
  const parsed = parseWorldBank(json('worldbank-inflation.json'), COUNTRIES);
  assert.deepEqual(Object.keys(parsed), codes);
  // The US 2025 figure is not published yet, so 2024 is the latest; it must not be filled from elsewhere.
  assert.deepEqual([parsed.US.period, parsed.US.value], ['2024', 2.94952520485207]);
  assert.deepEqual([parsed.CN.period, parsed.CN.value], ['2025', 0.0595646916565402]);
  assert.deepEqual(parsed.US.history.slice(-2), [{ period: '2023', value: 4.11633838374487 }, { period: '2024', value: 2.94952520485207 }]);
  assert.equal(parsed.US.history.length, 10);
  assert.ok(parsed.CN.history.every((p, i, all) => i === 0 || all[i - 1].period < p.period), 'oldest first');
});

test('parseWorldBank reads the other indicators the same way', () => {
  const account = parseWorldBank(json('worldbank-current-account.json'), COUNTRIES);
  assert.deepEqual([account.DE.period, Math.round(account.DE.value * 100) / 100], ['2025', 4.45]);
  assert.ok(account.US.value < 0 && account.JP.value > 0);
  const jobless = parseWorldBank(json('worldbank-unemployment.json'), COUNTRIES);
  assert.deepEqual([jobless.CN.period, jobless.CN.value], ['2025', 4.615]);
});

test('parseWorldBank reports a country with no observations as null', () => {
  const payload = json('worldbank-inflation.json');
  const withoutBrazil = [payload[0], payload[1].filter((r) => r.countryiso3code !== 'BRA')];
  const parsed = parseWorldBank(withoutBrazil, COUNTRIES);
  assert.equal(parsed.BR, null);
  assert.equal(parsed.IT.period, '2025');
  const brazilEmpty = [payload[0], payload[1].map((r) => (r.countryiso3code === 'BRA' ? { ...r, value: null } : r))];
  assert.equal(parseWorldBank(brazilEmpty, COUNTRIES).BR, null);
});

test('parseWorldBank rejects an error body or a response with no data at all', () => {
  const apiError = [{ message: [{ id: '120', key: 'Invalid value', value: 'The provided parameter value is not valid' }] }];
  assert.throws(() => parseWorldBank(apiError, COUNTRIES), /World Bank/);
  assert.throws(() => parseWorldBank([{ page: 1 }, null], COUNTRIES), /World Bank/);
  assert.throws(() => parseWorldBank('<html>', COUNTRIES), /World Bank/);
  const allEmpty = [{ page: 1 }, json('worldbank-inflation.json')[1].map((r) => ({ ...r, value: null }))];
  assert.throws(() => parseWorldBank(allEmpty, COUNTRIES), /no data/);
});

test('parseWorldBank does not mutate its input', () => {
  const payload = json('worldbank-inflation.json');
  const before = JSON.stringify(payload);
  parseWorldBank(payload, COUNTRIES);
  assert.equal(JSON.stringify(payload), before);
});

test('imfUrl points at one DataMapper indicator', () => {
  assert.equal(imfUrl('GGXWDG_NGDP'), 'https://www.imf.org/external/datamapper/api/v1/GGXWDG_NGDP');
});

test('parseImf uses the newest year before the current one, so projections are never shown as figures', () => {
  const debt = parseImf(json('imf-debt.json'), 'GGXWDG_NGDP', COUNTRIES, { currentYear: 2026 });
  assert.deepEqual([debt.US.period, debt.US.value], ['2025', 124.4]);
  assert.deepEqual([debt.JP.period, debt.JP.value], ['2025', 204.8]);
  assert.equal(debt.US.history.at(-1).period, '2025');
  assert.equal(debt.US.history.length, 10);
  const next = parseImf(json('imf-debt.json'), 'GGXWDG_NGDP', COUNTRIES, { currentYear: 2027 });
  assert.equal(next.US.period, '2026');
});

test('parseImf reports a missing country as null and rejects unusable payloads', () => {
  const payload = json('imf-debt.json');
  const { BRA, ...rest } = payload.values.GGXWDG_NGDP;
  const parsed = parseImf({ values: { GGXWDG_NGDP: rest } }, 'GGXWDG_NGDP', COUNTRIES, { currentYear: 2026 });
  assert.ok(BRA, 'the fixture carries Brazil');
  assert.equal(parsed.BR, null);
  assert.equal(parsed.CN.period, '2025');
  assert.throws(() => parseImf({ values: {} }, 'GGXWDG_NGDP', COUNTRIES, { currentYear: 2026 }), /IMF/);
  assert.throws(() => parseImf(null, 'GGXWDG_NGDP', COUNTRIES, { currentYear: 2026 }), /IMF/);
  assert.throws(() => parseImf({ values: { GGXWDG_NGDP: { SDN: { 2025: 1 } } } }, 'GGXWDG_NGDP', COUNTRIES, { currentYear: 2026 }), /no data/);
});

test('parseCsv handles quoted commas, doubled quotes and CRLF', () => {
  const rows = parseCsv('A,B,C\r\n1,"x, y",z\r\n"say ""hi""",,\r\n');
  assert.deepEqual(rows, [{ A: '1', B: 'x, y', C: 'z' }, { A: 'say "hi"', B: '', C: '' }]);
});

test('bisUrls asks the SDMX API once for the latest value and once for monthly history, euro area once', () => {
  const { latest, history } = bisUrls(COUNTRIES);
  assert.equal(latest, 'https://stats.bis.org/api/v1/data/WS_CBPOL/D.US+CN+XM+JP+IN+GB+CA+BR/all?lastNObservations=1&format=csv');
  assert.equal(history, 'https://stats.bis.org/api/v1/data/WS_CBPOL/M.US+CN+XM+JP+IN+GB+CA+BR/all?lastNObservations=13&format=csv');
});

test('parseBisPolicy gives the newest policy rate with its date and a monthly history', () => {
  const rates = parseBisPolicy(fixture('bis-policy-daily.csv'), fixture('bis-policy-monthly.csv'), COUNTRIES);
  assert.deepEqual(Object.keys(rates), codes);
  assert.deepEqual([rates.US.value, rates.US.period], [4.125, '2026-12-10']);
  assert.deepEqual([rates.IN.value, rates.IN.period], [5.5, '2026-10-19']);
  assert.deepEqual([rates.CN.value, rates.JP.value, rates.BR.value], [3, 1.25, 13.75]);
  assert.equal(rates.US.history.length, 13);
  assert.match(rates.US.history[0].period, /^\d{4}-\d{2}$/);
  assert.ok(rates.US.history.every((p, i, all) => i === 0 || all[i - 1].period < p.period));
});

test('Germany, France and Italy carry the ECB rate with a note, since their own BIS series stopped in 1998', () => {
  const rates = parseBisPolicy(fixture('bis-policy-daily.csv'), fixture('bis-policy-monthly.csv'), COUNTRIES);
  for (const code of ['DE', 'FR', 'IT']) {
    assert.deepEqual([rates[code].value, rates[code].period], [2.5, '2026-12-10'], code);
    assert.match(rates[code].note, /euro area.*ECB/i);
  }
  assert.equal(rates.US.note, undefined);
});

test('parseBisPolicy reports an area without an observation as null and rejects an error body', () => {
  const daily = fixture('bis-policy-daily.csv');
  const lines = daily.trim().split('\n');
  const withoutJapan = [lines[0], ...lines.slice(1).filter((l) => !l.startsWith('D,JP,'))].join('\n');
  assert.equal(parseBisPolicy(withoutJapan, fixture('bis-policy-monthly.csv'), COUNTRIES).JP, null);
  assert.throws(() => parseBisPolicy('<?xml version="1.0"?><message:Error/>', '', COUNTRIES), /BIS/);
  assert.throws(() => parseBisPolicy(lines[0], fixture('bis-policy-monthly.csv'), COUNTRIES), /no data/);
});

test('oecdUrl asks for the ten countries in one SDMX-JSON request with every dimension per observation', () => {
  const url = new URL(oecdUrl('OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0', (areas) => `${areas}.M..CPI.PA._T.N.GY`, COUNTRIES));
  assert.equal(decodeURIComponent(url.origin + url.pathname),
    'https://sdmx.oecd.org/public/rest/data/OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0/USA+CHN+DEU+JPN+IND+GBR+FRA+ITA+CAN+BRA.M..CPI.PA._T.N.GY');
  assert.deepEqual([...url.searchParams], [['lastNObservations', '10'], ['dimensionAtObservation', 'AllDimensions'], ['format', 'jsondata']]);
});

test('parseOecd reads quarterly GDP growth for all ten countries with a history, oldest first', () => {
  const gdp = parseOecd(json('oecd-gdp-growth.json'), COUNTRIES);
  assert.deepEqual(Object.keys(gdp), codes);
  assert.deepEqual([gdp.US.period, gdp.US.value], ['2026-Q3', 2.290199389]);
  assert.deepEqual([gdp.IN.period, gdp.IN.value], ['2026-Q3', 8.07746]);
  assert.equal(gdp.US.history.length, 10);
  assert.equal(gdp.US.history[0].period, '2024-Q2');
  assert.ok(gdp.US.history.every((p, i, all) => i === 0 || all[i - 1].period < p.period));
});

test('parseOecd picks the newest series per country, preferring the requested one on a tie', () => {
  const cpi = parseOecd(json('oecd-inflation.json'), COUNTRIES, { prefer: { METHODOLOGY: 'N' } });
  assert.deepEqual([cpi.US.period, cpi.US.value], ['2026-11', 3.677011]);
  assert.deepEqual([cpi.DE.period, cpi.DE.value], ['2026-11', 2.607987], 'the HICP series is newer than the national one');
  assert.deepEqual([cpi.FR.period, cpi.FR.value], ['2025-12', 0.7], 'tie: national CPI');
  assert.equal(cpi.JP.period, '2021-06', 'reported as the source has it; combine.js decides whether it is used');
  const hicp = parseOecd(json('oecd-inflation.json'), COUNTRIES, { prefer: { METHODOLOGY: 'HICP' } });
  assert.equal(hicp.FR.value, 0.7919967);
});

test('parseOecd reports a country without a series as null and rejects unusable payloads', () => {
  const jobless = parseOecd(json('oecd-unemployment.json'), COUNTRIES);
  assert.deepEqual([jobless.CN, jobless.IN, jobless.BR], [null, null, null]);
  assert.deepEqual([jobless.GB.period, jobless.GB.value], ['2026-08', 4.6]);
  assert.throws(() => parseOecd({ data: {} }, COUNTRIES), /OECD/);
  assert.throws(() => parseOecd('NoResultsFound', COUNTRIES), /OECD/);
  const empty = json('oecd-unemployment.json');
  empty.data.dataSets[0].observations = {};
  assert.throws(() => parseOecd(empty, COUNTRIES), /no data/);
});

test('periodEnd orders years, quarters, months and days by when they end', () => {
  assert.deepEqual(['2025', '2026-Q3', '2026-11', '2026-12-10'].map(periodEnd), ['2025-12-31', '2026-09-31', '2026-11-31', '2026-12-10']);
  assert.ok(periodEnd('2026-Q3') > periodEnd('2026-08') && periodEnd('2026-Q3') < periodEnd('2026-10'));
});

test('pickFreshest takes the latest period, the earlier source on a tie, and skips empty candidates', () => {
  const c = (value, period, order) => ({ value, period, order });
  assert.deepEqual(pickFreshest([c(1, '2021-06', 0), c(2, '2025', 1), c(3, '2024', 2)]), c(2, '2025', 1));
  assert.deepEqual(pickFreshest([c(1, '2025-12', 0), c(2, '2025', 1)]), c(1, '2025-12', 0));
  assert.deepEqual(pickFreshest([c(1, '2026-Q3', 0), c(2, '2026-11', 1)]), c(2, '2026-11', 1));
  assert.equal(pickFreshest([c(null, '2026', 0), c(Number.NaN, '2026', 1)]), null);
  assert.equal(pickFreshest([]), null);
});

test('national feed URLs: NBS monthly query, MoSPI PLFS pages, IBGE table 6381, e-Stat CPI on both bases', () => {
  const nbs = new URL(nbsUrl(1_700_000_000_000));
  assert.equal(nbs.origin + nbs.pathname, 'https://data.stats.gov.cn/english/easyquery.htm');
  assert.deepEqual(JSON.parse(nbs.searchParams.get('dfwds')), [{ wdcode: 'zb', valuecode: 'A0E01' }, { wdcode: 'sj', valuecode: 'LAST13' }]);
  assert.equal(nbs.searchParams.get('dbcode'), 'hgyd');
  assert.match(mospiUrl(2026, 2), /^https:\/\/api\.mospi\.gov\.in\/api\/plfs\/getData\?indicator_code=3&frequency_code=3&year=2025,2026&.*&page=2$/);
  assert.equal(SIDRA_URL, 'https://apisidra.ibge.gov.br/values/t/6381/n1/all/v/4099/p/last%2010');
  const estat = new URL(estatUrl(Date.UTC(2026, 11, 17)));
  assert.equal(estat.searchParams.get('IndicatorCode'), '0703010601010030000,0703010501010030000');
  assert.deepEqual([estat.searchParams.get('TimeFrom'), estat.searchParams.get('TimeTo'), estat.searchParams.get('RegionCode')], ['20241200', '20261200', '00000']);
});

test('parseNbs reads the urban surveyed rate by month, skipping other indicators and empty months', () => {
  const { CN } = parseNbs(json('nbs-unemployment.json'));
  assert.deepEqual([CN.period, CN.value], ['2026-10', 5.1]);
  assert.equal(CN.history.length, 10);
  assert.ok(CN.history.every((p, i, all) => i === 0 || all[i - 1].period < p.period));
  assert.throws(() => parseNbs({ returncode: 501, returndata: 'error' }), /NBS/);
  assert.throws(() => parseNbs({ returncode: 200, returndata: { datanodes: [] } }), /no data/);
});

test('parseMospi keeps only the all-persons, 15+, rural + urban row of each month', () => {
  const { IN } = parseMospi(json('mospi-unemployment.json').data);
  assert.equal(IN.period, '2026-11');
  assert.equal(IN.history.length, 10);
  assert.ok(IN.history.every((p) => p.value >= 5.2 && p.value < 5.7), 'no urban, female or youth rows');
  assert.throws(() => parseMospi([]), /MoSPI: no data/);
});

test('loadMospi follows 100-row pages and rejects an error body', async () => {
  const rows = json('mospi-unemployment.json').data;
  const pages = [rows.concat(rows.slice(0, 8)).slice(0, 100), rows.slice(8)];
  const asked = [];
  const result = await loadMospi(async (url) => { asked.push(url); return { data: pages[asked.length - 1] ?? [] }; }, 2026);
  assert.equal(asked.length, 2);
  assert.equal(result.IN.period, '2026-11');
  await assert.rejects(loadMospi(async () => ({ error: 'Invalid parameter' }), 2026), /MoSPI: Invalid parameter/);
});

test('parseSidra dates the rolling quarter by its last month and adds a note saying so', () => {
  const { BR } = parseSidra(json('ibge-unemployment.json'));
  assert.deepEqual([BR.period, BR.value], ['2026-10', 5.1]);
  assert.deepEqual(BR.history.slice(0, 2), [{ period: '2026-01', value: 5.4 }, { period: '2026-02', value: 5.8 }]);
  assert.match(BR.note, /three months ending/);
  assert.throws(() => parseSidra('Tabela não encontrada'), /IBGE/);
  assert.throws(() => parseSidra([json('ibge-unemployment.json')[0], { D3C: '202610', V: '...' }]), /IBGE: no data/);
});

test('parseEstat prefers the 2025-base CPI over the 2020 base for the same month', () => {
  const { JP } = parseEstat(json('estat-cpi.json'));
  assert.deepEqual([JP.period, JP.value], ['2026-10', 2.3]);
  assert.deepEqual(JP.history.find((p) => p.period === '2026-06'), { period: '2026-06', value: 1.6 });
  const only2020 = json('estat-cpi.json');
  only2020.GET_STATS.STATISTICAL_DATA.DATA_INF.DATA_OBJ = only2020.GET_STATS.STATISTICAL_DATA.DATA_INF.DATA_OBJ.filter((o) => o.VALUE['@indicator'] === '0703010501010030000');
  assert.equal(parseEstat(only2020).JP.value, 2.4);
  assert.throws(() => parseEstat({ GET_STATS: { RESULT: { status: '100', errorMsg: 'bad IndicatorCode' } } }), /e-Stat: bad IndicatorCode/);
  assert.throws(() => parseEstat({ GET_STATS: { RESULT: { status: '0' }, STATISTICAL_DATA: {} } }), /no data/);
});
