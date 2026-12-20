/**
 * Pure helpers behind the homepage chart controls: x-only snapping, stepping, jump chips, the readout
 * text, the table model, CSV/JSON export and the narrow-screen height.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nearestByX, stepIndex, jumpTargets, formatReadout, chartHeight, tableModel, toCsv, toJson, exportFileName, normalizeEntry,
} from '../frontend/src/lib/chartData.js';

const entry = (over) => ({ x: 0, y: 1, xLabel: 'a', xValue: 'a', value: '1.00%', kind: 'actual', ...over });
const history = [
  entry({ x: 0, y: 3, xLabel: 'Jan', xValue: '2026-01', value: '3.0%' }),
  entry({ x: 1, y: 5, xLabel: 'Feb', xValue: '2026-02', value: '5.0%', change: '+2.0 pp vs Jan' }),
  entry({ x: 2, y: 2, xLabel: 'Mar', xValue: '2026-03', value: '2.0%' }),
  entry({ x: 3, y: 4, xLabel: 'Apr', xValue: '2026-04', value: '4.0%' }),
];
const forecast = [
  entry({ x: 4, y: 4.5, xLabel: 'May', xValue: '2026-05', value: '4.5%', kind: 'forecast', lower: 4, upper: 5, lowerText: '4.0%', upperText: '5.0%' }),
  entry({ x: 5, y: 4.8, xLabel: 'Jun', xValue: '2026-06', value: '4.8%', kind: 'forecast', lower: 4.1, upper: 5.5, lowerText: '4.1%', upperText: '5.5%' }),
];

test('nearestByX picks by horizontal distance only and clamps beyond the ends', () => {
  const xs = [10, 20, 40, 80];
  assert.equal(nearestByX(xs, 12), 0);
  assert.equal(nearestByX(xs, 31), 2);
  assert.equal(nearestByX(xs, -500), 0);
  assert.equal(nearestByX(xs, 9999), 3);
  assert.equal(nearestByX(xs, 30), 1, 'a tie goes to the earlier point');
});

test('nearestByX returns -1 for no points or a non-finite position', () => {
  assert.equal(nearestByX([], 5), -1);
  assert.equal(nearestByX([1, 2], Number.NaN), -1);
});

test('stepIndex moves by one and stops at both ends', () => {
  assert.equal(stepIndex(2, 1, 5), 3);
  assert.equal(stepIndex(0, -1, 5), 0);
  assert.equal(stepIndex(4, 1, 5), 4);
  assert.equal(stepIndex(2, 1, 0), -1);
});

test('jumpTargets: latest, high and low look at actual points; forecast end is the last projection', () => {
  const chips = jumpTargets([...history, ...forecast]);
  assert.deepEqual(chips.map((c) => [c.label, c.index]), [['Latest', 3], ['High', 1], ['Low', 2], ['Forecast end', 5]]);
});

test('jumpTargets leaves out Forecast end without a forecast and honours a custom latest label and extras', () => {
  const chips = jumpTargets(history, { latestLabel: 'Longest', extra: [{ label: '10y', index: 1 }] });
  assert.deepEqual(chips.map((c) => c.label), ['Longest', 'High', 'Low', '10y']);
  assert.deepEqual(jumpTargets([]), []);
});

test('formatReadout joins series, x label, value and change', () => {
  const r = formatReadout(entry({ series: '10y', xLabel: '2026-12-15', value: '7.17%', change: '+1 bp vs 2026-12-14' }));
  assert.equal(r.primary, '10y · 2026-12-15 · 7.17% · +1 bp vs 2026-12-14');
  assert.equal(r.secondary, '');
  assert.equal(formatReadout(entry({ xLabel: '10y', value: '7.17%', change: '+1 bp vs 2026-12-14' })).primary, '10y · 7.17% · +1 bp vs 2026-12-14');
});

test('formatReadout adds the forecast and its 80% range for forecast points', () => {
  const r = formatReadout(forecast[0]);
  assert.equal(r.primary, 'May · 4.5%');
  assert.equal(r.secondary, 'Forecast · 80% range 4.0% to 5.0%');
  assert.match(r.text, /May · 4\.5%.*80% range 4\.0% to 5\.0%/);
  assert.equal(formatReadout(null).text, '');
});

test('chartHeight is about 4:3 on narrow screens and the base height on wide ones', () => {
  assert.equal(chartHeight(343, 170), 257);
  assert.equal(chartHeight(343, 300), 300, 'never shorter than the base height');
  assert.equal(chartHeight(800, 170), 170);
});

test('tableModel lists every point; forecast columns appear only with a forecast', () => {
  const plain = tableModel(history, { xHeader: 'Month' });
  assert.deepEqual(plain.columns, ['Month', 'Value', 'Change']);
  assert.deepEqual(plain.rows[1], ['Feb', '5.0%', '+2.0 pp vs Jan']);
  assert.equal(plain.rows[0][2], '');
  const full = tableModel([...history, ...forecast], { xHeader: 'Month' });
  assert.deepEqual(full.columns, ['Month', 'Value', 'Change', 'Type', '80% low', '80% high']);
  assert.deepEqual(full.rows[4], ['May', '4.5%', '', 'Forecast', '4.0%', '5.0%']);
  assert.deepEqual(full.rows[0].slice(3), ['Actual', '', '']);
});

test('toCsv writes units and source in the header comment and raw numbers in the rows', () => {
  const csv = toCsv({ title: 'CPI, India', units: '% year on year', source: 'MoSPI', xHeader: 'period' }, [...history.slice(0, 2), forecast[0]], new Date('2026-12-15T10:00:00Z'));
  const lines = csv.trimEnd().split('\n');
  assert.deepEqual(lines.slice(0, 4), ['# Title: CPI, India', '# Units: % year on year', '# Source: MoSPI', '# Exported: 2026-12-15']);
  assert.equal(lines[4], 'period,value,kind,change,lower_80,upper_80');
  assert.equal(lines[5], '2026-01,3,actual,,,');
  assert.equal(lines[7], '2026-05,4.5,forecast,,4,5');
  assert.ok(lines[6].includes('"+2.0 pp vs Jan"') === false, 'no quoting needed without a comma');
});

test('toCsv quotes cells that contain commas or quotes and keeps header comments on one line each', () => {
  const csv = toCsv({ title: 'a\nb', units: 'u', source: 's' }, [entry({ xValue: 'x,y', change: 'say "hi"' })], new Date('2026-01-02T00:00:00Z'));
  assert.ok(csv.startsWith('# Title: a b\n'));
  assert.ok(csv.includes('"x,y",1,actual,"say ""hi""",,'));
});

test('toJson carries meta and numeric points', () => {
  const doc = JSON.parse(toJson({ title: 'T', units: '%', source: 'S' }, [...history.slice(0, 1), forecast[0]], new Date('2026-12-15T10:00:00Z')));
  assert.deepEqual(doc.meta, { title: 'T', units: '%', source: 'S', exported: '2026-12-15' });
  assert.deepEqual(doc.points[0], { x: '2026-01', value: 3, kind: 'actual', change: null, lower80: null, upper80: null });
  assert.deepEqual(doc.points[1], { x: '2026-05', value: 4.5, kind: 'forecast', change: null, lower80: 4, upper80: 5 });
});

test('exportFileName slugs the title and dates the file', () => {
  assert.equal(exportFileName('Nifty 50 forecast!', 'csv', new Date('2026-12-15T10:00:00Z')), 'nifty-50-forecast-2026-12-15.csv');
  assert.equal(exportFileName('', 'json', new Date('2026-12-15T10:00:00Z')), 'chart-2026-12-15.json');
});

test('normalizeEntry fills the readout fields from a bare { x, y, title, detail } item without mutating it', async () => {
  const { normalizeEntry } = await import('../frontend/src/lib/chartData.js');
  const item = Object.freeze({ x: 3, y: 9.5, title: '₹9.50', detail: 'Close 3 Dec 2026' });
  const e = normalizeEntry(item);
  assert.deepEqual([e.xLabel, e.xValue, e.value, e.kind, e.y], ['Close 3 Dec 2026', 'Close 3 Dec 2026', '₹9.50', 'actual', 9.5]);
  assert.equal(normalizeEntry({ x: 1, y: 2 }).value, '2');
  assert.equal(normalizeEntry({ x: 1, y: 2, value: 'v', xLabel: 'L', xValue: 'V', kind: 'forecast' }).kind, 'forecast');
});

// --- the specs feed the controls: readout text, forecast ranges, chips and key numbers ---
import { yieldCurveSpec, macroSpec, dailyForecastSpec, macroKeyNumbers } from '../frontend/src/lib/insightCharts.js';

const curve = [[0.25, 5.6], [2, 6.4], [5, 6.8], [10, 7.17], [40, 7.9]];
const bonds = {
  latest: { date: '2026-12-15', curve },
  previous: { date: '2026-12-14', curve: curve.map(([m, y]) => [m, y - 0.01]) },
  benchmarks: [{ years: 10, yield: 7.2 }],
};

test('yield curve readout names the tenor, the yield and the move on the previous day', () => {
  const spec = yieldCurveSpec(bonds);
  const ten = spec.hover.find((h) => h.x === 10);
  assert.equal(formatReadout(normalizeEntry(ten)).primary, '10y · 7.17% · +1 bp vs 2026-12-14');
  assert.deepEqual(jumpTargets(spec.hover.map(normalizeEntry), { latestLabel: spec.latestLabel, extra: spec.extraChips }).map((c) => c.label), ['Longest', 'High', 'Low', '2y', '5y', '10y']);
  assert.equal(spec.meta.units, '% per annum; maturity in years');
});

test('macro forecast points carry the 80% range and the move on the month before', () => {
  const series = { label: 'CPI inflation', points: [['2026-09', 4.0], ['2026-10', 4.2]] };
  const forecast = [{ period: '2026-11', value: 4.5, lower: 4.1, upper: 4.9 }];
  const spec = macroSpec(series, forecast);
  const [, last, projected] = spec.hover.map(normalizeEntry);
  assert.equal(formatReadout(last).primary, 'CPI inflation · Oct 2026 · 4.2% · +0.2 pp vs Sep 2026');
  assert.equal(formatReadout(projected).secondary, 'Forecast · 80% range 4.1% to 4.9%');
  assert.equal(projected.kind, 'forecast');
});

test('daily forecast exports carry ISO dates, units and the forecast range', () => {
  const entry = { history: [['2026-12-10', 100], ['2026-12-11', 101]], forecast: [{ step: 1, value: 102, lower: 100, upper: 104 }] };
  const spec = dailyForecastSpec('Nifty 50', entry, (v) => v.toFixed(1), 'index points or price');
  const csv = toCsv(spec.meta, spec.hover.map(normalizeEntry), new Date('2026-12-15T00:00:00Z'));
  assert.match(csv, /# Units: index points or price/);
  assert.match(csv, /2026-12-11,101,actual,\+1\.00% vs 10 Dec,,/);
  assert.match(csv, /\+1,102,forecast,\+0\.99% vs 11 Dec,100,104/);
});

test('macroKeyNumbers prints the latest reading and where the forecast ends', () => {
  const series = { label: 'GDP growth', points: [['2026-06', 7.1], ['2026-09', 6.8]] };
  assert.deepEqual(macroKeyNumbers(series, [{ period: '2027-03', value: 6.5, lower: 5.9, upper: 7.0 }]), {
    latest: '6.80%', period: 'Sep 2026', forecastEnd: { period: 'Mar 2027', value: '6.5%', range: '5.9% to 7.0%' },
  });
  assert.equal(macroKeyNumbers(series).forecastEnd, null);
  assert.equal(macroKeyNumbers({ points: [] }), null);
});
