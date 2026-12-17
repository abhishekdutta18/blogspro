/**
 * Macro publisher tests with an injected fetch serving the saved responses: every section refreshed, the freshest
 * source winning per country, a country no source has recorded as null with a reason, a failing source falling
 * back (or keeping its last good figure), every source of an indicator failing keeping its last good copy, and
 * every source failing leaving the file alone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishHomeMacros } from '../scripts/publish-home-macros.js';
import { INDICATORS } from '../scripts/lib/home-macros/indicators.js';

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/macros/${name}`, import.meta.url), 'utf8');
const NOW = Date.UTC(2026, 11, 15, 16, 40);
const LATER = NOW + 24 * 3_600_000;
const CODES = ['US', 'CN', 'DE', 'JP', 'IN', 'GB', 'FR', 'IT', 'CA', 'BR'];

const ROUTES = [
  ['data.stats.gov.cn/', 'nbs-unemployment.json'],
  ['api.mospi.gov.in/api/plfs/', 'mospi-unemployment.json'],
  ['apisidra.ibge.gov.br/values/t/6381/', 'ibge-unemployment.json'],
  ['dashboard.e-stat.go.jp/api/1.0/Json/getData', 'estat-cpi.json'],
  ['@DF_QNA_EXPENDITURE_GROWTH_G20', 'oecd-gdp-growth.json'],
  ['@DF_PRICES_ALL', 'oecd-inflation.json'],
  ['@DF_IALFS_UNE_M', 'oecd-unemployment.json'],
  ['/datamapper/api/v1/NGDP_RPCH', 'imf-ngdp-rpch.json'],
  ['/datamapper/api/v1/PCPIPCH', 'imf-pcpipch.json'],
  ['/datamapper/api/v1/LUR', 'imf-lur.json'],
  ['/datamapper/api/v1/BCA_NGDPD', 'imf-bca-ngdpd.json'],
  ['/indicator/NY.GDP.MKTP.KD.ZG', 'worldbank-gdp-growth.json'],
  ['/indicator/FP.CPI.TOTL.ZG', 'worldbank-inflation.json'],
  ['/indicator/SL.UEM.TOTL.ZS', 'worldbank-unemployment.json'],
  ['/indicator/BN.CAB.XOKA.GD.ZS', 'worldbank-current-account.json'],
  ['/datamapper/api/v1/GGXWDG_NGDP', 'imf-debt.json'],
  ['/data/WS_CBPOL/D.', 'bis-policy-daily.csv'],
  ['/data/WS_CBPOL/M.', 'bis-policy-monthly.csv'],
];

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => JSON.parse(body), text: async () => body });

/** A fetch serving the fixtures; `overrides` maps a URL fragment to a body string, a status number or a thrown Error. */
function fakeFetch(overrides = {}) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url, headers: options.headers ?? {} });
    const route = ROUTES.find(([fragment]) => url.includes(fragment));
    assert.ok(route, `unexpected request ${url}`);
    const override = overrides[route[0]];
    const step = Array.isArray(override) ? override[Math.min(calls.filter((c) => c.url.includes(route[0])).length - 1, override.length - 1)] : override;
    if (step instanceof Error) throw step;
    if (typeof step === 'number') return reply('', step);
    return reply(typeof step === 'string' ? step : fixture(route[1]));
  };
  return { impl, calls };
}

const tempOut = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'macros-')), 'data', 'macros.json');
const read = (out) => JSON.parse(fs.readFileSync(out, 'utf8'));
const run = (out, fetchImpl, now = NOW) => publishHomeMacros({ out, fetchImpl, now, retryDelayMs: 0 });

test('publishes six indicators for each of the ten countries, each figure with its period, source and fetch time', async () => {
  const out = tempOut();
  const result = await run(out, fakeFetch().impl);
  assert.deepEqual([result.written, result.fresh.length, result.failed, result.partial], [true, 6, [], []]);
  const file = read(out);
  assert.equal(file.generatedAt, NOW);
  assert.deepEqual(Object.keys(file.countries), CODES);
  assert.deepEqual(Object.keys(file.indicators), ['gdpGrowth', 'inflation', 'unemployment', 'policyRate', 'currentAccount', 'debt']);
  for (const code of CODES) {
    for (const key of Object.keys(file.indicators)) {
      const figure = file.countries[code][key];
      assert.equal(typeof figure.value, 'number', `${code}.${key}`);
      assert.match(figure.period, /^\d{4}(-Q[1-4]|-\d{2}(-\d{2})?)?$/);
      assert.ok(figure.source && figure.fetchedAt === NOW && figure.history.length > 1, `${code}.${key}`);
    }
  }
  assert.deepEqual(file.countries.US.name, 'United States');
  assert.deepEqual(file.indicators.inflation, {
    label: 'CPI inflation', unit: '% y/y', frequency: 'latest', source: 'OECD, IMF, World Bank', code: 'DSD_PRICES@DF_PRICES_ALL', sourceUrl: 'https://data-explorer.oecd.org/',
  });
  assert.equal(file.indicators.debt.frequency, 'annual');
  assert.match(file.countries.DE.policyRate.note, /ECB/);
  assert.deepEqual(file.sections.debt, { fetchedAt: NOW, error: null, sources: { IMF: null } });
  assert.deepEqual(file.sections.inflation.sources, { 'Statistics Bureau of Japan': null, OECD: null, IMF: null, 'World Bank': null });
  assert.deepEqual(Object.keys(file.sections.unemployment.sources), ['NBS', 'MoSPI', 'IBGE', 'OECD', 'IMF', 'World Bank']);
  assert.equal(file.countries.US.debt.period, '2025', 'IMF projections for the current year are not shown');
});

test('each country gets the freshest figure any source has, and the figure names that source', async () => {
  const out = tempOut();
  await run(out, fakeFetch().impl);
  const { countries } = read(out);
  const pick = (code, key) => [countries[code][key].source, countries[code][key].frequency, countries[code][key].period];
  // US 2025 CPI is not in the World Bank yet; the OECD has November 2026.
  assert.deepEqual(pick('US', 'inflation'), ['OECD', 'monthly', '2026-11']);
  assert.equal(countries.US.inflation.value, 3.677011);
  assert.deepEqual(pick('IN', 'inflation'), ['OECD', 'monthly', '2026-10']);
  // Germany's national CPI series stops in 2025 but its harmonised one runs to November 2026.
  assert.deepEqual([...pick('DE', 'inflation'), countries.DE.inflation.value], ['OECD', 'monthly', '2026-11', 2.607987]);
  // France's two OECD series both stop at Dec 2025; on a tie the national one (N) is preferred over the HICP.
  assert.deepEqual([...pick('FR', 'inflation'), countries.FR.inflation.value], ['OECD', 'monthly', '2025-12', 0.7]);
  // The OECD's Japan series stopped in 2021; Japan's Statistics Bureau has October 2026 (2025 base).
  assert.deepEqual([...pick('JP', 'inflation'), countries.JP.inflation.value], ['Statistics Bureau of Japan', 'monthly', '2026-10', 2.3]);
  assert.deepEqual(pick('CN', 'gdpGrowth'), ['OECD', 'quarterly', '2026-Q3']);
  assert.deepEqual(pick('US', 'unemployment'), ['OECD', 'monthly', '2026-11']);
  // No OECD monthly unemployment for China, India or Brazil: their statistics offices.
  assert.deepEqual([...pick('CN', 'unemployment'), countries.CN.unemployment.value], ['NBS', 'monthly', '2026-10', 5.1]);
  assert.deepEqual(pick('IN', 'unemployment'), ['MoSPI', 'monthly', '2026-11']);
  assert.deepEqual([...pick('BR', 'unemployment'), countries.BR.unemployment.value], ['IBGE', 'monthly', '2026-10', 5.1]);
  assert.match(countries.BR.unemployment.note, /rolling three-month/);
  assert.deepEqual(pick('BR', 'currentAccount'), ['IMF', 'annual', '2025']);
  assert.deepEqual(pick('US', 'policyRate'), ['BIS', 'current', '2026-12-10']);
  assert.ok(countries.US.inflation.history.every((p) => /^\d{4}-\d{2}$/.test(p.period)), 'the history comes from the same source as the figure');
});

test('a country no source has a figure for is recorded as null with a reason, never filled from an older file', async () => {
  const out = tempOut();
  await run(out, fakeFetch().impl);
  const previous = read(out);
  fs.writeFileSync(out, JSON.stringify({ ...previous, countries: { ...previous.countries, BR: { ...previous.countries.BR, debt: { ...previous.countries.BR.debt, value: 99 } } } }));
  const payload = JSON.parse(fixture('imf-debt.json'));
  const { BRA, ...rest } = payload.values.GGXWDG_NGDP;
  await run(out, fakeFetch({ '/datamapper/api/v1/GGXWDG_NGDP': JSON.stringify({ values: { GGXWDG_NGDP: rest } }) }).impl, LATER);
  const gap = read(out).countries.BR.debt;
  assert.deepEqual([gap.value, gap.period, gap.history], [null, null, []]);
  assert.match(gap.reason, /^IMF has no government gross debt figure for Brazil$/);
  assert.deepEqual([gap.source, gap.fetchedAt], ['IMF', LATER]);

  const noBrazil = (name, code) => {
    const imf = JSON.parse(fixture(name));
    delete imf.values[code].BRA;
    return JSON.stringify(imf);
  };
  const wb = JSON.parse(fixture('worldbank-unemployment.json'));
  const fresh = tempOut();
  await run(fresh, fakeFetch({
    'apisidra.ibge.gov.br/values/t/6381/': 503,
    '/datamapper/api/v1/LUR': noBrazil('imf-lur.json', 'LUR'),
    '/indicator/SL.UEM.TOTL.ZS': JSON.stringify([wb[0], wb[1].filter((r) => r.countryiso3code !== 'BRA')]),
  }).impl);
  assert.match(read(fresh).countries.BR.unemployment.reason, /^OECD, IMF or World Bank has no unemployment rate figure for Brazil$/);
  assert.equal(read(fresh).sections.unemployment.sources.IBGE, 'HTTP 503');
});

test('a failing source falls back to the next one, unless the last good figure from it is still the freshest', async () => {
  const out = tempOut();
  await run(out, fakeFetch().impl);
  const first = read(out);
  const result = await run(out, fakeFetch({ '@DF_PRICES_ALL': 503 }).impl, LATER);
  assert.deepEqual([result.failed, result.partial], [[], ['inflation/OECD']]);
  const second = read(out);
  // Last month's OECD figure (with its original fetch time) still beats the IMF's 2025 one.
  assert.deepEqual(second.countries.US.inflation, first.countries.US.inflation);
  assert.equal(second.countries.JP.inflation.fetchedAt, LATER, "Japan's Statistics Bureau answered");
  assert.deepEqual(second.sections.inflation, { fetchedAt: LATER, error: null, sources: { 'Statistics Bureau of Japan': null, OECD: 'HTTP 503', IMF: null, 'World Bank': null } });

  const fresh = tempOut();
  await run(fresh, fakeFetch({ '@DF_PRICES_ALL': 503 }).impl);
  assert.deepEqual([read(fresh).countries.US.inflation.source, read(fresh).countries.US.inflation.period], ['IMF', '2025'], 'nothing saved yet: the next source');
});

test('when every source of an indicator fails it keeps its last good figures and original fetch time while the others refresh', async () => {
  const out = tempOut();
  await run(out, fakeFetch().impl);
  const first = read(out);
  const down = { 'dashboard.e-stat.go.jp/api/1.0/Json/getData': 503, '@DF_PRICES_ALL': 503, '/datamapper/api/v1/PCPIPCH': 503, '/indicator/FP.CPI.TOTL.ZG': 503 };
  const result = await run(out, fakeFetch(down).impl, LATER);
  assert.deepEqual([result.written, result.failed, result.fresh.includes('inflation')], [true, ['inflation'], false]);
  const second = read(out);
  assert.equal(second.generatedAt, LATER);
  assert.deepEqual(second.countries.US.inflation, first.countries.US.inflation);
  assert.equal(second.countries.US.inflation.fetchedAt, NOW);
  assert.equal(second.countries.US.gdpGrowth.fetchedAt, LATER);
  assert.deepEqual(second.sections.inflation, {
    fetchedAt: NOW,
    error: 'Statistics Bureau of Japan: HTTP 503; OECD: HTTP 503; IMF: HTTP 503; World Bank: HTTP 503',
    sources: { 'Statistics Bureau of Japan': 'HTTP 503', OECD: 'HTTP 503', IMF: 'HTTP 503', 'World Bank': 'HTTP 503' },
  });
});

test('a source failing with nothing saved yet leaves explicit nulls saying why', async () => {
  const out = tempOut();
  await run(out, fakeFetch({ '/datamapper/api/v1/GGXWDG_NGDP': 500 }).impl);
  const file = read(out);
  assert.deepEqual([file.countries.JP.debt.value, file.countries.JP.debt.fetchedAt], [null, null]);
  assert.match(file.countries.JP.debt.reason, /source unavailable: IMF: HTTP 500/);
  assert.deepEqual(file.sections.debt, { fetchedAt: null, error: 'IMF: HTTP 500', sources: { IMF: 'HTTP 500' } });
  assert.equal(typeof file.countries.JP.gdpGrowth.value, 'number');
});

test('when every source fails the file is left exactly as it was and nothing is created', async () => {
  const down = fakeFetch(Object.fromEntries(ROUTES.map(([fragment]) => [fragment, new Error('network down')]))).impl;
  const missing = tempOut();
  assert.deepEqual(await run(missing, down), { written: false, fresh: [], failed: INDICATORS.map((i) => i.key), partial: [], out: missing });
  assert.equal(fs.existsSync(missing), false);
  const out = tempOut();
  await run(out, fakeFetch().impl);
  const before = fs.readFileSync(out, 'utf8');
  assert.equal((await run(out, down, LATER)).written, false);
  assert.equal(fs.readFileSync(out, 'utf8'), before);
});

test('a source that answers with unusable data counts as failed, not as ten gaps', async () => {
  const out = tempOut();
  await run(out, fakeFetch().impl);
  const result = await run(out, fakeFetch({ '/data/WS_CBPOL/D.': '<?xml version="1.0"?><message:Error/>', '@DF_QNA_EXPENDITURE_GROWTH_G20': '{"data":{}}' }).impl, LATER);
  assert.deepEqual([result.failed, result.partial], [['policyRate'], ['gdpGrowth/OECD']]);
  assert.equal(read(out).countries.US.policyRate.fetchedAt, NOW);
  assert.equal(read(out).countries.US.gdpGrowth.period, '2026-Q3', 'the last good OECD figure is still the freshest');
});

test('a request that fails once is retried before the section is given up on', async () => {
  const out = tempOut();
  const { impl, calls } = fakeFetch({ '/data/WS_CBPOL/D.': [new Error('timeout'), undefined] });
  const result = await run(out, impl);
  assert.deepEqual(result.failed, []);
  assert.equal(calls.filter((c) => c.url.includes('/data/WS_CBPOL/D.')).length, 2);
});

test('makes eighteen documented-API requests with an honest user agent and no cookies', async () => {
  const { impl, calls } = fakeFetch();
  await run(tempOut(), impl);
  assert.equal(calls.length, 18);
  for (const { url, headers } of calls) {
    assert.match(url, /^https:\/\/(api\.worldbank\.org|www\.imf\.org|stats\.bis\.org|sdmx\.oecd\.org|data\.stats\.gov\.cn|api\.mospi\.gov\.in|apisidra\.ibge\.gov\.br|dashboard\.e-stat\.go\.jp)\//);
    assert.match(headers['User-Agent'], /^BlogsProMacros\/1\.0 \(\+https:\/\/blogspro\.in\/\)$/);
    assert.equal(headers.Cookie, undefined);
  }
});
