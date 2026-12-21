/**
 * BIS central bank policy rates (SDMX dataflow WS_CBPOL, https://stats.bis.org/api/v1, no key). Two small
 * requests cover all eight areas: the newest daily observation (the rate and the date it was recorded) and
 * thirteen monthly observations for the chart. The euro area (XM) serves Germany, France and Italy.
 */
import { toSeries, requireAnyData } from './series.js';

export const BIS_API = 'https://stats.bis.org/api/v1';
const HISTORY_MONTHS = 13;

const areas = (countries) => [...new Set(countries.map((c) => c.bisArea))];
const dataUrl = (freq, countries, last) => `${BIS_API}/data/WS_CBPOL/${freq}.${areas(countries).join('+')}/all?lastNObservations=${last}&format=csv`;

export const bisUrls = (countries) => ({ latest: dataUrl('D', countries, 1), history: dataUrl('M', countries, HISTORY_MONTHS) });

/** RFC 4180 CSV into objects keyed by the header row. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); if (row.length > 1 || row[0] !== '') rows.push(row); row = []; };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') endCell();
    else if (ch === '\n') endRow();
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) endRow();
  const [header, ...body] = rows;
  return body.map((values) => Object.fromEntries(header.map((name, i) => [name, values[i] ?? ''])));
}

function observations(csv, label) {
  const rows = parseCsv(csv);
  if (rows.length && !('REF_AREA' in rows[0])) throw new Error(`BIS: unexpected ${label} response (no REF_AREA column)`);
  return rows.map((r) => ({ area: r.REF_AREA, period: r.TIME_PERIOD, value: r.OBS_VALUE === '' ? NaN : Number(r.OBS_VALUE) }));
}

function guard(csv, label) {
  if (!/^\s*FREQ,/.test(csv)) throw new Error(`BIS: unexpected ${label} response (not CSV data)`);
}

/** @returns {Record<string, ({ note?: string } & NonNullable<ReturnType<typeof toSeries>>) | null>} keyed by country code */
export function parseBisPolicy(latestCsv, historyCsv, countries) {
  guard(latestCsv, 'latest');
  const latest = observations(latestCsv, 'latest');
  const monthly = historyCsv ? observations(historyCsv, 'history') : [];
  const byCountry = Object.fromEntries(
    countries.map((c) => {
      const now = toSeries(latest.filter((o) => o.area === c.bisArea), 1);
      if (!now) return [c.code, null];
      const history = toSeries(monthly.filter((o) => o.area === c.bisArea), HISTORY_MONTHS)?.history ?? [];
      return [c.code, { ...now, history, ...(c.policyNote ? { note: c.policyNote } : {}) }];
    }),
  );
  return requireAnyData(byCountry, 'BIS');
}
