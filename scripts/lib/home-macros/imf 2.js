/**
 * IMF DataMapper (https://www.imf.org/external/datamapper/api/v1, no key). Each indicator comes back for every
 * country and year, with World Economic Outlook projections mixed in and no flag telling them apart. To avoid
 * showing a forecast as a figure, only years before the current one are used.
 */
import { toSeries, requireAnyData } from './series.js';

export const IMF_API = 'https://www.imf.org/external/datamapper/api/v1';

export const imfUrl = (indicator) => `${IMF_API}/${indicator}`;

export function parseImf(payload, indicator, countries, { currentYear }) {
  const values = payload?.values?.[indicator];
  if (!values || typeof values !== 'object') throw new Error(`IMF: unexpected response (no ${indicator} values)`);
  const byCountry = Object.fromEntries(
    countries.map((c) => [
      c.code,
      toSeries(
        Object.entries(values[c.iso3] ?? {})
          .filter(([year]) => Number(year) < currentYear)
          .map(([year, value]) => ({ period: year, value })),
      ),
    ]),
  );
  return requireAnyData(byCountry, 'IMF');
}
