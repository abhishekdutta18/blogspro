/**
 * 10-year yields for the countries with no official machine-readable feed (India, Brazil, China, Indonesia,
 * Turkey), read from worldgovernmentbonds.com's country pages the way the bond pipeline already reads India
 * (scripts/lib/home-bonds/): a headless browser draws the table, and its 10-year row gives the level and the
 * 1-month and 12-month changes in basis points. A third-party aggregator, so the page says so. Saudi Arabia has no
 * page there. One browser at a time: the pipeline VPS is small.
 */
import { renderPage } from '../home-bonds/headless.js';
import { tableRows } from '../home-bonds/ccil.js';

const BASE_URL = 'https://www.worldgovernmentbonds.com/country';
const MATURITY_COLUMN = 1;
const YIELD_COLUMN = 2;
const MONTH_CHANGE_COLUMN = 3;
const YEAR_CHANGE_COLUMN = 5;
const MAX_YIELD = 60; // percent; Turkey's bills pass 30, anything beyond is a parsing error
const MONTHS = Object.freeze({ jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 });

export const AGGREGATOR_YIELDS = Object.freeze([
  Object.freeze({ id: 'in', name: 'India', slug: 'india' }),
  Object.freeze({ id: 'br', name: 'Brazil', slug: 'brazil' }),
  Object.freeze({ id: 'cn', name: 'China', slug: 'china' }),
  Object.freeze({ id: 'id', name: 'Indonesia', slug: 'indonesia' }),
  Object.freeze({ id: 'tr', name: 'Turkey', slug: 'turkey' }),
]);

const basisPoints = (text) => {
  const match = /^([+-]?\d+(?:\.\d+)?)\s*bp$/i.exec(String(text).trim());
  return match ? Math.round(Number(match[1])) : null;
};

/** "17 Dec" read against `now`: the latest such date not after it, as YYYY-MM-DD; null when unreadable. */
export function rowDate(text, now) {
  const match = /^(\d{1,2})\s+([A-Za-z]{3})/.exec(String(text).trim());
  const month = match && MONTHS[match[2].toLowerCase()];
  if (month === undefined || month === null) return null;
  const year = new Date(Date.UTC(now.getUTCFullYear(), month, Number(match[1]))) > now ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Number(match[1])).padStart(2, '0')}`;
}

/** { date, level, monthChange, yearChange } from a rendered country page's 10-year row, or null. */
export function parseTenYear(html, now = new Date()) {
  const table = /<table[^>]*id="table-curve"[^>]*>[\s\S]*?<\/table>/i.exec(html);
  if (!table) return null;
  const cells = tableRows(table[0]).find((row) => /^10\s+years?$/i.test(String(row[MATURITY_COLUMN] ?? '').trim()));
  if (!cells) return null;
  const level = Number(/^(\d+(?:\.\d+)?)\s*%$/.exec(String(cells[YIELD_COLUMN]).trim())?.[1]);
  const date = rowDate(cells[cells.length - 1], now);
  if (!(level > 0 && level < MAX_YIELD) || !date) return null;
  return { date, level, monthChange: basisPoints(cells[MONTH_CHANGE_COLUMN]), yearChange: basisPoints(cells[YEAR_CHANGE_COLUMN]) };
}

/** Rows for the countries whose page loaded and parsed; a failure leaves that country out. */
export async function fetchAggregatorYields({ render = renderPage, now = new Date(), onError = () => {} } = {}) {
  const rows = [];
  for (const country of AGGREGATOR_YIELDS) {
    try {
      const parsed = parseTenYear(await render(`${BASE_URL}/${country.slug}/`), now);
      if (!parsed) throw new Error(`${country.name}: no 10-year row on the page`);
      rows.push({ id: country.id, name: country.name, ...parsed });
    } catch (error) {
      onError(error);
    }
  }
  return rows;
}
