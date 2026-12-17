/**
 * OECD SDMX API (https://sdmx.oecd.org/public/rest, no key): quarterly real GDP growth, monthly CPI inflation and
 * monthly unemployment, months or a quarter old where the World Bank's yearly figures are one to two years old.
 * Responses are SDMX-JSON with every dimension at observation level, so each observation key is a list of value
 * indices ("0:0:3:...") into data.structure.dimensions.observation. A country can come back with more than one
 * series (CPI has a national and a harmonised one); the one with the newest period wins, and on a tie the series
 * matching `prefer` (e.g. { METHODOLOGY: 'N' }) does. Coverage is uneven (no monthly unemployment for China,
 * India or Brazil; some CPI series stop early), which is why every OECD indicator has IMF and World Bank fallbacks.
 */
import { toSeries, requireAnyData, HISTORY_POINTS } from './series.js';

export const OECD_API = 'https://sdmx.oecd.org/public/rest/data';

/** @param {string} flow e.g. 'OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0'  @param {(areas: string) => string} key */
export function oecdUrl(flow, key, countries, last = HISTORY_POINTS) {
  const areas = countries.map((c) => c.iso3).join('+');
  return `${OECD_API}/${flow}/${key(areas)}?lastNObservations=${last}&dimensionAtObservation=AllDimensions&format=jsondata`;
}

const numeric = (v) => {
  const raw = Array.isArray(v) ? v[0] : v;
  return typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
};

/** Groups the observations into series: { [iso3]: [{ dims: string[], points: [{ period, value }] }] }. */
function seriesByArea(payload) {
  const data = payload?.data;
  const structure = data?.structure ?? data?.structures?.[0];
  const dims = structure?.dimensions?.observation;
  const observations = data?.dataSets?.[0]?.observations;
  if (!Array.isArray(dims) || !observations || typeof observations !== 'object') throw new Error('OECD: unexpected response (no SDMX-JSON observations)');
  const areaAt = dims.findIndex((d) => d?.id === 'REF_AREA');
  const timeAt = dims.findIndex((d) => d?.id === 'TIME_PERIOD');
  if (areaAt < 0 || timeAt < 0) throw new Error('OECD: unexpected response (no REF_AREA or TIME_PERIOD dimension)');
  const grouped = {};
  for (const [key, value] of Object.entries(observations)) {
    const at = key.split(':').map(Number);
    const area = dims[areaAt].values?.[at[areaAt]]?.id;
    const period = dims[timeAt].values?.[at[timeAt]]?.id;
    if (!area || !period) continue;
    const seriesKey = at.filter((_, i) => i !== timeAt).join(':');
    const bucket = (grouped[area] ??= {});
    bucket[seriesKey] ??= { dims: Object.fromEntries(dims.map((d, i) => [d.id, d.values?.[at[i]]?.id])), points: [] };
    bucket[seriesKey].points.push({ period, value: numeric(value) });
  }
  return grouped;
}

const matches = (dims, prefer) => Object.entries(prefer).filter(([id, want]) => dims[id] === want).length;

/** @returns {Record<string, ReturnType<typeof toSeries>>} keyed by country code; a country with no series is null. */
export function parseOecd(payload, countries, { prefer = {} } = {}) {
  const grouped = seriesByArea(payload);
  const byCountry = Object.fromEntries(
    countries.map((c) => {
      const candidates = Object.values(grouped[c.iso3] ?? {})
        .map(({ dims, points }) => ({ dims, series: toSeries(points) }))
        .filter((s) => s.series);
      candidates.sort((a, b) => b.series.period.localeCompare(a.series.period) || matches(b.dims, prefer) - matches(a.dims, prefer));
      return [c.code, candidates[0]?.series ?? null];
    }),
  );
  return requireAnyData(byCountry, 'OECD');
}
