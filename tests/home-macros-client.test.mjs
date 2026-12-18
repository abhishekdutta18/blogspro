/**
 * Tests for the homepage macro comparison loader (frontend/src/lib/macros.js). /data/macros.json is network
 * data, so malformed figures and links are dropped, a gap stays visible as a dash with its reason, and
 * every figure keeps its period and source for display.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMacros, formatValue, formatPeriod, shortSource, macroRows } from '../frontend/src/lib/macros.js';

const NOW = Date.UTC(2026, 11, 15, 16, 40);
const figure = (value, period, source = 'World Bank', extra = {}) => ({ value, period, source, frequency: 'annual', fetchedAt: NOW, history: [], ...extra });
const gap = (source, reason) => ({ value: null, period: null, source, frequency: 'annual', fetchedAt: NOW, history: [], reason });
const meta = (label, unit, frequency, source, extra = {}) => ({ label, unit, frequency, source, code: 'X', sourceUrl: 'https://data.worldbank.org/indicator/X', ...extra });
const raw = (over = {}) => ({
  generatedAt: NOW,
  indicators: {
    gdpGrowth: meta('Real GDP growth', '% y/y', 'annual', 'World Bank'),
    policyRate: meta('Policy interest rate', '%', 'current', 'BIS', { sourceUrl: 'https://data.bis.org/topics/CBPOL' }),
    debt: meta('Government gross debt', '% of GDP', 'annual', 'IMF', { sourceUrl: 'https://www.imf.org/external/datamapper/GGXWDG_NGDP' }),
  },
  countries: {
    US: { name: 'United States', gdpGrowth: figure(2.1566, '2025'), policyRate: figure(4.125, '2026-12-10', 'BIS'), debt: figure(124.4, '2025', 'IMF') },
    DE: { name: 'Germany', gdpGrowth: figure(0.24, '2025'), policyRate: figure(2.5, '2026-12-10', 'BIS', { note: 'Euro area policy rate, set by the ECB.' }), debt: gap('IMF', 'IMF has no government gross debt figure for Germany') },
  },
  ...over,
});

test('parseMacros keeps countries in file order with each figure\'s value, period and source', () => {
  const data = parseMacros(raw());
  assert.deepEqual(data.countries.map((c) => c.code), ['US', 'DE']);
  assert.deepEqual(data.indicators.map((i) => i.key), ['gdpGrowth', 'policyRate', 'debt'], 'in the page\'s fixed column order');
  assert.deepEqual(data.countries[0].cells.gdpGrowth, { value: 2.1566, period: '2025', source: 'World Bank', note: null, reason: null });
  assert.equal(data.countries[1].cells.policyRate.note, 'Euro area policy rate, set by the ECB.');
  assert.deepEqual([data.countries[1].cells.debt.value, data.countries[1].cells.debt.reason], [null, 'IMF has no government gross debt figure for Germany']);
  assert.equal(data.generatedAt, NOW);
});

test('parseMacros drops implausible figures, unknown indicators and bad country codes, and returns null for junk', () => {
  const bad = raw();
  bad.countries.US.gdpGrowth = figure(Number.NaN, '2025');
  bad.countries.US.debt = figure(5000, '2025', 'IMF');
  bad.countries.DE.gdpGrowth = figure(1, 'last year');
  bad.countries.XX1 = { name: 'Nowhere', gdpGrowth: figure(1, '2025') };
  bad.indicators.surprise = meta('Surprise', '%', 'annual', 'World Bank');
  const data = parseMacros(bad);
  assert.deepEqual(data.countries.map((c) => c.code), ['US', 'DE']);
  assert.equal(data.countries[0].cells.gdpGrowth, null);
  assert.equal(data.countries[0].cells.debt, null);
  assert.equal(data.countries[1].cells.gdpGrowth, null);
  assert.ok(!data.indicators.some((i) => i.key === 'surprise'));
  assert.deepEqual([null, {}, { countries: {} }, { generatedAt: NOW, countries: {} }, 'x'].map(parseMacros), [null, null, null, null, null]);
});

test('source links must be https on the four data providers', () => {
  const hostile = raw();
  hostile.indicators.gdpGrowth.sourceUrl = 'javascript:alert(1)';
  hostile.indicators.debt.sourceUrl = 'https://evil.example/imf.org';
  const data = parseMacros(hostile);
  assert.equal(data.indicators.find((i) => i.key === 'gdpGrowth').sourceUrl, null);
  assert.equal(data.indicators.find((i) => i.key === 'debt').sourceUrl, null);
  assert.equal(data.indicators.find((i) => i.key === 'policyRate').sourceUrl, 'https://data.bis.org/topics/CBPOL');
});

test('figures from several sources: OECD quarters and months, the "latest" frequency and OECD links are accepted', () => {
  const mixed = raw();
  mixed.indicators.gdpGrowth = meta('Real GDP growth', '% y/y', 'latest', 'OECD, IMF, World Bank', { sourceUrl: 'https://data-explorer.oecd.org/' });
  mixed.countries.US.gdpGrowth = figure(2.29, '2026-Q3', 'OECD', { frequency: 'quarterly' });
  mixed.countries.DE.gdpGrowth = figure(0.2, '2025', 'IMF');
  mixed.countries.US.debt = figure(1, '2026-Q5', 'IMF');
  const data = parseMacros(mixed);
  assert.deepEqual(data.indicators[0], { key: 'gdpGrowth', label: 'Real GDP growth', unit: '% y/y', frequency: 'latest', source: 'OECD, IMF, World Bank', sourceUrl: 'https://data-explorer.oecd.org/' });
  assert.equal(data.countries[0].cells.debt, null, 'no fifth quarter');
  assert.deepEqual(macroRows(data).map((r) => r.cells[0].meta), ['Q3 2026 · OECD', '2025 · IMF']);
});

test('formatValue shows one decimal and a real minus sign; formatPeriod labels years and dates', () => {
  assert.deepEqual([2.1566, -3.83, 0, 124.4, 13.75].map(formatValue), ['2.2%', '−3.8%', '0.0%', '124.4%', '13.8%']);
  assert.equal(formatValue(4.125, 'policyRate'), '4.13%');
  assert.deepEqual([formatPeriod('2025', 'annual'), formatPeriod('2026-12-10', 'current'), formatPeriod('2026-09', 'current')], ['2025', '10 Dec 2026', 'Sep 2026']);
  assert.deepEqual(['World Bank', 'IMF', 'BIS', 'OECD', 'NBS', 'MoSPI', 'IBGE', 'Statistics Bureau of Japan', 'Other'].map(shortSource), ['WB', 'IMF', 'BIS', 'OECD', 'NBS', 'MoSPI', 'IBGE', 'SBJ', 'Other']);
  assert.equal(formatPeriod('2026-Q3'), 'Q3 2026');
});

test('macroRows flattens a country into one table row per indicator column, gaps included', () => {
  const data = parseMacros(raw());
  const rows = macroRows(data);
  assert.deepEqual(rows.map((r) => r.name), ['United States', 'Germany']);
  assert.deepEqual(rows[1].cells.map((c) => [c.key, c.text, c.meta]), [
    ['gdpGrowth', '0.2%', '2025 · WB'],
    ['policyRate', '2.50%', '10 Dec 2026 · BIS'],
    ['debt', '—', 'IMF has no government gross debt figure for Germany'],
  ]);
  assert.equal(rows[1].cells[1].note, 'Euro area policy rate, set by the ECB.');
});
