/**
 * Macro feed parsers, run against saved copies of the real responses (tests/fixtures/macros/):
 * World Bank WDI JSON, IMF DataMapper JSON (trimmed to the ten countries plus one other) and the BIS
 * central bank policy rate CSV. Each parser must report a country with no data as null, not guess.
 * The OECD SDMX-JSON fixtures and the IMF NGDP_RPCH, PCPIPCH, LUR and BCA_NGDPD fixtures are trimmed copies in
 * the live responses' shape: the newest OECD values (and the IMF CPI and unemployment values for 2024 to 2026)
 * are what the live APIs returned on 2026-12-17, the earlier points are filler for the history.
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
