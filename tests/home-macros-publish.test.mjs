/**
 * Macro publisher tests with an injected fetch serving the saved real responses: every section refreshed,
 * a country with no data recorded as null with a reason, one source failing keeping its last good copy,
 * and every source failing leaving the file alone.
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
  assert.deepEqual([result.written, result.fresh.length, result.failed], [true, 6, []]);
  const file = read(out);
  assert.equal(file.generatedAt, NOW);
  assert.deepEqual(Object.keys(file.countries), CODES);
  assert.deepEqual(Object.keys(file.indicators), ['gdpGrowth', 'inflation', 'unemployment', 'policyRate', 'currentAccount', 'debt']);
  for (const code of CODES) {
    for (const key of Object.keys(file.indicators)) {
      const figure = file.countries[code][key];
      assert.equal(typeof figure.value, 'number', `${code}.${key}`);
      assert.match(figure.period, /^\d{4}(-\d{2}(-\d{2})?)?$/);
      assert.ok(figure.source && figure.fetchedAt === NOW && figure.history.length > 1, `${code}.${key}`);
    }
  }
  assert.deepEqual(file.countries.US.name, 'United States');
  assert.equal(file.indicators.inflation.frequency, 'annual');
  assert.equal(file.countries.US.inflation.period, '2024', 'US 2025 CPI is not published; the label says 2024');
  assert.match(file.countries.DE.policyRate.note, /ECB/);
  assert.deepEqual(file.sections.debt, { fetchedAt: NOW, error: null });
  assert.equal(file.countries.US.debt.period, '2025', 'IMF projections for the current year are not shown');
});

test('a country the source has no figure for is recorded as null with a reason, never filled from an older file', async () => {
  const out = tempOut();
  await run(out, fakeFetch().impl);
  const previous = read(out);
  fs.writeFileSync(out, JSON.stringify({ ...previous, countries: { ...previous.countries, BR: { ...previous.countries.BR, unemployment: { ...previous.countries.BR.unemployment, value: 99 } } } }));
  const payload = JSON.parse(fixture('worldbank-unemployment.json'));
  const withoutBrazil = JSON.stringify([payload[0], payload[1].filter((r) => r.countryiso3code !== 'BRA')]);
  await run(out, fakeFetch({ '/indicator/SL.UEM.TOTL.ZS': withoutBrazil }).impl, LATER);
  const gap = read(out).countries.BR.unemployment;
  assert.deepEqual([gap.value, gap.period, gap.history], [null, null, []]);
  assert.match(gap.reason, /World Bank has no .*Brazil/);
  assert.deepEqual([gap.source, gap.fetchedAt], ['World Bank', LATER]);
});

test('a failing source keeps its last good figures and original fetch time while the others refresh', async () => {
  const out = tempOut();
  await run(out, fakeFetch().impl);
  const first = read(out);
  const result = await run(out, fakeFetch({ '/indicator/FP.CPI.TOTL.ZG': 503 }).impl, LATER);
  assert.deepEqual([result.written, result.failed, result.fresh.includes('inflation')], [true, ['inflation'], false]);
  const second = read(out);
  assert.equal(second.generatedAt, LATER);
  assert.deepEqual(second.countries.US.inflation, first.countries.US.inflation);
  assert.equal(second.countries.US.inflation.fetchedAt, NOW);
  assert.equal(second.countries.US.gdpGrowth.fetchedAt, LATER);
  assert.deepEqual(second.sections.inflation, { fetchedAt: NOW, error: 'HTTP 503' });
});

test('a source failing with nothing saved yet leaves explicit nulls saying why', async () => {
  const out = tempOut();
  await run(out, fakeFetch({ '/datamapper/api/v1/GGXWDG_NGDP': 500 }).impl);
  const file = read(out);
  assert.deepEqual([file.countries.JP.debt.value, file.countries.JP.debt.fetchedAt], [null, null]);
  assert.match(file.countries.JP.debt.reason, /source unavailable: HTTP 500/);
  assert.deepEqual(file.sections.debt, { fetchedAt: null, error: 'HTTP 500' });
  assert.equal(typeof file.countries.JP.gdpGrowth.value, 'number');
});

test('when every source fails the file is left exactly as it was and nothing is created', async () => {
  const down = fakeFetch(Object.fromEntries(ROUTES.map(([fragment]) => [fragment, new Error('network down')]))).impl;
  const missing = tempOut();
  assert.deepEqual(await run(missing, down), { written: false, fresh: [], failed: INDICATORS.map((i) => i.key), out: missing });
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
  const result = await run(out, fakeFetch({ '/data/WS_CBPOL/D.': '<?xml version="1.0"?><message:Error/>' }).impl, LATER);
  assert.deepEqual(result.failed, ['policyRate']);
  assert.equal(read(out).countries.US.policyRate.fetchedAt, NOW);
});

test('a request that fails once is retried before the section is given up on', async () => {
  const out = tempOut();
  const { impl, calls } = fakeFetch({ '/data/WS_CBPOL/D.': [new Error('timeout'), undefined] });
  const result = await run(out, impl);
  assert.deepEqual(result.failed, []);
  assert.equal(calls.filter((c) => c.url.includes('/data/WS_CBPOL/D.')).length, 2);
});

test('makes seven documented-API requests with an honest user agent and no cookies', async () => {
  const { impl, calls } = fakeFetch();
  await run(tempOut(), impl);
  assert.equal(calls.length, 7);
  for (const { url, headers } of calls) {
    assert.match(url, /^https:\/\/(api\.worldbank\.org|www\.imf\.org|stats\.bis\.org)\//);
    assert.match(headers['User-Agent'], /^BlogsProMacros\/1\.0 \(\+https:\/\/blogspro\.in\/\)$/);
    assert.equal(headers.Cookie, undefined);
  }
});
