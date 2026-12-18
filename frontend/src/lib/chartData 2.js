/**
 * Pure helpers behind the homepage chart controls (lib/chartControls.js): snapping a touch to the nearest
 * point by x alone, stepping, the Latest/High/Low/Forecast-end chips, the readout text, the table model,
 * CSV/JSON export and the taller narrow-screen height. Tested in tests/chart-data.test.mjs.
 *
 * A chart point ("entry") is { x, y, xLabel, xValue, value, kind: 'actual' | 'forecast', series?, change?,
 * lower?, upper?, lowerText?, upperText? }: `value`, `change` and the range texts are what the chart shows,
 * `y`, `lower`, `upper` and `xValue` are the exact numbers and keys that go into the exports.
 */

const NARROW_WIDTH = 520;
const NARROW_RATIO = 0.75;
const SEP = ' · ';

/** Index of the position in `xs` closest to `x` (the earlier one on a tie), or -1 when there is none. */
export function nearestByX(xs, x) {
  if (!Number.isFinite(x) || xs.length === 0) return -1;
  let best = 0;
  xs.forEach((value, i) => { if (Math.abs(value - x) < Math.abs(xs[best] - x)) best = i; });
  return best;
}

/** `index` moved by `delta`, kept inside 0..length-1 (-1 with no points). */
export function stepIndex(index, delta, length) {
  return length === 0 ? -1 : Math.max(0, Math.min(length - 1, index + delta));
}

const isActual = (e) => e.kind !== 'forecast';

/** A chart's hover item as a full entry: charts that only give { x, y, title, detail } still get a readout, table and export. */
export function normalizeEntry(item) {
  const xLabel = item.xLabel ?? item.detail ?? String(item.x);
  return { ...item, xLabel, xValue: item.xValue ?? xLabel, value: item.value ?? item.title ?? String(item.y), kind: item.kind ?? 'actual' };
}

/**
 * The shortcut chips as [{ label, index }]: Latest (last actual point), High and Low over actual points,
 * any `extra` chips, then Forecast end when the chart projects ahead.
 */
export function jumpTargets(entries, { latestLabel = 'Latest', extra = [] } = {}) {
  const actual = entries.map((e, index) => ({ e, index })).filter(({ e }) => isActual(e));
  if (actual.length === 0) return [];
  const by = (better) => actual.reduce((best, cur) => (better(cur.e.y, best.e.y) ? cur : best)).index;
  const chips = [
    { label: latestLabel, index: actual.at(-1).index },
    { label: 'High', index: by((a, b) => a > b) },
    { label: 'Low', index: by((a, b) => a < b) },
    ...extra,
  ];
  const lastForecast = entries.findLastIndex((e) => !isActual(e));
  return lastForecast >= 0 ? [...chips, { label: 'Forecast end', index: lastForecast }] : chips;
}

/** { primary, secondary, text } for the readout bar: "10y · 7.17% · +1 bp vs 2026-12-14" and a forecast's range. */
export function formatReadout(entry) {
  if (!entry) return { primary: '', secondary: '', text: '' };
  const primary = [entry.series, entry.xLabel, entry.value, entry.change].filter(Boolean).join(SEP);
  const range = entry.lowerText && entry.upperText ? ` · 80% range ${entry.lowerText} to ${entry.upperText}` : '';
  const secondary = isActual(entry) ? '' : `Forecast${range}`;
  return { primary, secondary, text: secondary ? `${primary}. ${secondary}` : primary };
}

/** Plot height: about 4:3 below the narrow breakpoint (never under `base`), `base` otherwise. */
export function chartHeight(width, base) {
  return width < NARROW_WIDTH ? Math.max(base, Math.round(width * NARROW_RATIO)) : base;
}

/** { columns, rows } of strings for the "View as table" panel; forecast columns only when needed. */
export function tableModel(entries, { xHeader = 'Point' } = {}) {
  const forecast = entries.some((e) => !isActual(e));
  const columns = [xHeader, 'Value', 'Change', ...(forecast ? ['Type', '80% low', '80% high'] : [])];
  const rows = entries.map((e) => [
    e.xLabel, e.value, e.change ?? '',
    ...(forecast ? [isActual(e) ? 'Actual' : 'Forecast', e.lowerText ?? '', e.upperText ?? ''] : []),
  ]);
  return { columns, rows };
}

const day = (date) => date.toISOString().slice(0, 10);
const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const cell = (v) => {
  const text = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** CSV of the points the chart draws, with title, units, source and date as leading `#` comment lines. */
export function toCsv(meta, entries, date = new Date()) {
  const header = [
    `# Title: ${oneLine(meta.title)}`, `# Units: ${oneLine(meta.units)}`, `# Source: ${oneLine(meta.source)}`, `# Exported: ${day(date)}`,
    [meta.xHeader ?? 'x', 'value', 'kind', 'change', 'lower_80', 'upper_80'].join(','),
  ];
  const rows = entries.map((e) => [e.xValue, e.y, e.kind ?? 'actual', e.change, e.lower, e.upper].map(cell).join(','));
  return `${[...header, ...rows].join('\n')}\n`;
}

/** JSON of the same points: { meta, points }, numbers as numbers and missing values as null. */
export function toJson(meta, entries, date = new Date()) {
  const points = entries.map((e) => ({
    x: e.xValue, value: e.y, kind: e.kind ?? 'actual', change: e.change ?? null, lower80: e.lower ?? null, upper80: e.upper ?? null,
  }));
  return `${JSON.stringify({ meta: { title: meta.title, units: meta.units, source: meta.source, exported: day(date) }, points }, null, 2)}\n`;
}

/** "nifty-50-forecast-2026-12-15.csv" from a title, an extension and a date. */
export function exportFileName(title, ext, date = new Date()) {
  const base = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'chart';
  return `${base}-${day(date)}.${ext}`;
}
