/**
 * World Bank World Development Indicators (https://api.worldbank.org/v2, no key). One request per indicator
 * returns every country's yearly values for the window; null values are years not published yet.
 */
import { toSeries, requireAnyData } from './series.js';

export const WORLD_BANK_API = 'https://api.worldbank.org/v2';
const PAGE_SIZE = 200;

export function worldBankUrl(indicator, countries, { fromYear, toYear }) {
  const list = countries.map((c) => c.iso3).join(';');
  return `${WORLD_BANK_API}/country/${list}/indicator/${indicator}?format=json&date=${fromYear}:${toYear}&per_page=${PAGE_SIZE}`;
}

/** @returns {Record<string, ReturnType<typeof toSeries>>} keyed by country code, in the order given. */
export function parseWorldBank(payload, countries) {
  const rows = Array.isArray(payload) && Array.isArray(payload[1]) ? payload[1] : null;
  if (!rows) throw new Error('World Bank: unexpected response (no data array)');
  const byCountry = Object.fromEntries(
    countries.map((c) => [
      c.code,
      toSeries(rows.filter((r) => r?.countryiso3code === c.iso3).map((r) => ({ period: String(r.date), value: r.value }))),
    ]),
  );
  return requireAnyData(byCountry, 'World Bank');
}
