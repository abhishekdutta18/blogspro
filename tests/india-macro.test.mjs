/**
 * Indian macro indicators from MoSPI's official API (api.mospi.gov.in): CPI headline and food inflation,
 * WPI inflation (computed year on year from the index), IIP growth, real GDP growth and the unemployment
 * rate. MoSPI does not say which period is latest, so monthly series step back from last month until data
 * appears. Also covers G-Sec yields and T-bill cut-offs read from the RBI homepage.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchIndiaMacro, monthCandidates, financialYear } from '../scripts/lib/home-policy/mospi.js';
import { parseRbiMarkets } from '../scripts/lib/home-policy/rbi.js';

const NOW = Date.UTC(2026, 10, 23, 8, 0); // 23 Nov 2026

const ROWS = {
  'cpi 2026-10': [
    { year: '2026', month: 'October', sector: 'Combined', division: 'CPI (General)', group: null, inflation: '6.09' },
    { year: '2026', month: 'October', sector: 'Combined', division: 'Food and beverages', group: null, inflation: '8.51' },
    { year: '2026', month: 'October', sector: 'Combined', division: 'Food and beverages', group: 'Food', inflation: '9.90' },
    { year: '2026', month: 'October', sector: 'Rural', division: 'CPI (General)', group: null, inflation: '6.63' },
    { year: '2026', month: 'October', sector: 'Urban', division: 'CPI (General)', group: null, inflation: '5.41' },
  ],
  'wpi 2026-10': [{ year: 2026, month: 'October', major_group: 'Wholesale Price Index', group: null, index_value: '113.3' }, { major_group: 'Primary Articles', group: 'Food Articles', index_value: '126.9' }],
  'wpi 2025-10': [{ year: 2025, month: 'October', major_group: 'Wholesale Price Index', group: null, index_value: '100.9' }],
  'iip 2026-9': [
    { year: 2026, month: 'September', type: 'Sectoral', category: 'Mining & Quarrying', sub_category: 'Coal mining', growth_rate: '22.6' },
    { year: 2026, month: 'September', type: 'Sectoral', category: 'Mining & Quarrying', sub_category: '', growth_rate: '-0.6' },
    { year: 2026, month: 'September', type: 'Sectoral', category: 'Manufacturing', sub_category: '', growth_rate: '14.3' },
    { year: 2026, month: 'September', type: 'Sectoral', category: 'Electricity & Gas Supply', sub_category: '', growth_rate: '21.0' },
    { year: 2026, month: 'September', type: 'General', category: 'General', growth_rate: '6.7' },
  ],
  // WPI group aggregates arrive over 12 pages of 100 rows; the stub serves them on pages 1, 2 and 12.
  'wpi-page 2026-10-1': [{ major_group: 'Wholesale Price Index', group: null, sub_group: null, item: null, index_value: '113.3' }],
  'wpi-page 2026-10-2': [
    { major_group: 'Primary Articles', group: null, sub_group: null, item: null, index_value: '120.6' },
    { major_group: 'Fuel & Power', group: 'Electricity', sub_group: null, item: null, index_value: '96.5' },
    { major_group: 'Fuel & Power', group: null, sub_group: null, item: null, index_value: '115.7' },
  ],
  'wpi-page 2026-10-12': [
    { major_group: 'Manufactured Products', group: null, sub_group: null, item: null, index_value: '110.2' },
    { major_group: 'Food Index', group: null, sub_group: null, item: null, index_value: '120.2' },
  ],
  'wpi-page 2025-10-1': [
    { major_group: 'Primary Articles', group: null, sub_group: null, item: null, index_value: '110.0' },
    { major_group: 'Fuel & Power', group: null, sub_group: null, item: null, index_value: '100.0' },
    { major_group: 'Manufactured Products', group: null, sub_group: null, item: null, index_value: '100.0' },
    { major_group: 'Food Index', group: null, sub_group: null, item: null, index_value: '110.0' },
  ],
  'plfs1 2026-10': [{ month: 'October', AgeGroup: '15 years and above', gender: 'person', sector: 'rural + urban', value: '55.7' }],
  'plfs2 2026-10': [{ month: 'October', AgeGroup: '15 years and above', gender: 'person', sector: 'rural + urban', value: '53' }],
  'plfs 2026-10': [
    { month: 'October', AgeGroup: '15 years and above', gender: 'male', sector: 'rural + urban', value: '4.9' },
    { month: 'October', AgeGroup: '15 years and above', gender: 'person', sector: 'rural + urban', value: '5.2' },
  ],
  nas: [
    { year: '2025-26', quarter: 'Q4', constant_price: '7.4', current_price: '9.1' },
    { year: '2026-27', quarter: 'Q1', constant_price: '7.8', current_price: '10.3' },
    { year: '2025-26', quarter: 'Q3', constant_price: '6.2', current_price: '8.0' },
  ],
  gva: [
    { year: '2026-27', quarter: 'Q1', industry: 'Manufacturing', constant_price: '9.3' },
    { year: '2026-27', quarter: 'Q1', industry: 'Total Gross Value Added', constant_price: '7.6' },
    { year: '2025-26', quarter: 'Q4', industry: 'Total Gross Value Added', constant_price: '7.0' },
  ],
};

const FILLER = { major_group: 'Manufactured Products', group: 'Manufacture Of Food Products', sub_group: 'x', item: 'y', index_value: '1' };
const fillPage = (rows) => [...rows, ...Array.from({ length: 100 - rows.length }, () => FILLER)];

/** Stub for MoSPI GETs: picks rows by dataset and year/month in the path; anything unknown has no data. */
function stubGet(rows = ROWS, calls = []) {
  return async (path) => {
    calls.push(path);
    const p = new URLSearchParams(path.split('?')[1]);
    if (path.startsWith('/api/nas/')) return (p.get('indicator_code') === '21' ? rows.gva : rows.nas) ?? [];
    const dataset = path.match(/^\/api\/(\w+)\//)[1];
    const period = `${p.get('year')}-${p.get('month_code')}`;
    if (dataset === 'wpi' && p.get('page')) {
      const page = rows[`wpi-page ${period}-${p.get('page')}`] ?? [];
      // Every page before October 2026's last one is full, like the real 12-page month.
      return period === '2026-10' && Number(p.get('page')) < 12 ? fillPage(page) : page;
    }
    if (dataset === 'plfs' && p.get('indicator_code') !== '3') return rows[`plfs${p.get('indicator_code')} ${period}`] ?? [];
    return rows[`${dataset} ${period}`] ?? [];
  };
}

test('monthCandidates starts at last month in IST and steps back across the year boundary', () => {
  assert.deepEqual(monthCandidates(Date.UTC(2026, 0, 10), 3), [{ year: 2025, month: 12 }, { year: 2025, month: 11 }, { year: 2025, month: 10 }]);
  assert.deepEqual(monthCandidates(Date.UTC(2026, 1, 28, 20, 0), 1), [{ year: 2026, month: 2 }], '01:30 IST on 1 Mar is already March');
});

test('financialYear runs April to March', () => {
  assert.equal(financialYear(Date.UTC(2026, 10, 23)), '2026-27');
  assert.equal(financialYear(Date.UTC(2026, 2, 31)), '2025-26');
});

test('fetchIndiaMacro returns each headline indicator for its latest period', async () => {
  const { indicators, failed } = await fetchIndiaMacro(stubGet(), NOW);
  const byKey = Object.fromEntries(indicators.map((i) => [i.key, [i.value, i.period]]));
  assert.deepEqual(byKey, {
    cpi: [6.09, 'Oct 2026'],
    cpiFood: [8.51, 'Oct 2026'],
    wpi: [12.29, 'Oct 2026'],
    iip: [6.7, 'Sep 2026'],
    gdp: [7.8, 'Q1 2026-27'],
    unemployment: [5.2, 'Oct 2026'],
    cpiRural: [6.63, 'Oct 2026'],
    cpiUrban: [5.41, 'Oct 2026'],
    iipManufacturing: [14.3, 'Sep 2026'],
    iipMining: [-0.6, 'Sep 2026'],
    iipElectricity: [21, 'Sep 2026'],
    wpiPrimary: [9.64, 'Oct 2026'],
    wpiFuel: [15.7, 'Oct 2026'],
    wpiManufactured: [10.2, 'Oct 2026'],
    wpiFood: [9.27, 'Oct 2026'],
    gdpNominal: [10.3, 'Q1 2026-27'],
    gva: [7.6, 'Q1 2026-27'],
    lfpr: [55.7, 'Oct 2026'],
    wpr: [53, 'Oct 2026'],
  });
  assert.deepEqual(failed, []);
  assert.ok(indicators.every((i) => i.label && i.unit === '%'));
});

test('a series with no recent data is reported as failed, not guessed', async () => {
  const { indicators, failed } = await fetchIndiaMacro(stubGet({ ...ROWS, 'iip 2026-9': [], 'wpi 2025-10': [] }), NOW);
  assert.deepEqual(failed.sort(), ['iip', 'iipElectricity', 'iipManufacturing', 'iipMining', 'wpi']);
  assert.ok(!indicators.some((i) => i.key === 'iip' || i.key === 'wpi'));
});

test('a MoSPI error on one series does not stop the others', async () => {
  const get = async (path) => {
    if (path.startsWith('/api/plfs/')) throw new Error('HTTP 503');
    return stubGet()(path);
  };
  const { indicators, failed } = await fetchIndiaMacro(get, NOW);
  assert.deepEqual(failed.sort(), ['lfpr', 'unemployment', 'wpr']);
  assert.equal(indicators.length, 16);
});

test('monthly series look back at most four months', async () => {
  const calls = [];
  await fetchIndiaMacro(stubGet({}, calls), NOW);
  const cpiCalls = calls.filter((c) => c.startsWith('/api/cpi/'));
  assert.equal(cpiCalls.length, 4);
  assert.match(cpiCalls[0], /year=2026&month_code=10&/);
});

test('parseRbiMarkets reads G-Sec yields, T-bill cut-offs and their date from the RBI homepage', () => {
  const html = `<p>Money Market Operations as on November 22, 2026</p><div>Government Securities Market <span>6.20% GS 2029</span> : <span>6.9010%#</span>
    6.94% GS 2036 : 7.2629%# 7.63% GS 2056 : 7.7409%# 91 day T-bills : 5.8602%* 182 day T-bills : 6.5300%*
    364 day T-bills : 6.6300%* * cut-off at the last auction # as on November 19, 2026</div>`;
  const markets = parseRbiMarkets(html);
  assert.deepEqual(markets.gsecs, [
    { label: '6.20% GS 2029', maturity: 2029, value: 6.901 },
    { label: '6.94% GS 2036', maturity: 2036, value: 7.2629 },
    { label: '7.63% GS 2056', maturity: 2056, value: 7.7409 },
  ]);
  assert.deepEqual(markets.tbills, [{ label: '91-day T-bill', value: 5.8602 }, { label: '182-day T-bill', value: 6.53 }, { label: '364-day T-bill', value: 6.63 }]);
  assert.equal(markets.asOn, Date.UTC(2026, 10, 19));
  assert.equal(parseRbiMarkets('<p>nothing</p>'), null);
});
