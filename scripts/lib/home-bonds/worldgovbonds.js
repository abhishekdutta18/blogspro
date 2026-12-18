/**
 * Second source for the benchmark tenor yields: https://www.worldgovernmentbonds.com/country/india/ (a third-party
 * aggregator). Its yield table is drawn by JavaScript, so the page must come from headless Chrome. It has no curve
 * parameters, so it can stand in for CCIL's tenor-wise table but not for the fitted curve (zcyc) or its history.
 *
 * The page shows "Last Update: 15 Dec 2026, 6:15 GMT+0" and a table (id="table-curve") with one row per
 * residual maturity: [flag, "3 months", "6.100%", 3 changes, spacer, price, 3 changes, growth, "15 Dec"].
 */
import { tableRows } from './ccil.js';

export const WGB_SOURCE = 'https://www.worldgovernmentbonds.com/country/india/';

const MAX_YIELD = 30; // percent; anything beyond is a parsing error, not a yield
const MONTHS = Object.freeze({ jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 });
const MATURITY_COLUMN = 1;
const YIELD_COLUMN = 2;
const MIN_CELLS = 3;
const MONTHS_PER_YEAR = 12;
const SECURITY_LABEL = 'Benchmark yield (worldgovernmentbonds.com)';

/** ISO date from the page's "Last Update: 15 Dec 2026, 6:15 GMT+0" stamp, or null. */
export function parseStampDay(html) {
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const match = /Last Update:\s*(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/.exec(text);
  const month = match && MONTHS[match[2].toLowerCase()];
  if (!month) return null;
  return `${match[3]}-${String(month).padStart(2, '0')}-${String(Number(match[1])).padStart(2, '0')}`;
}

/** "3 months" -> { bucket: '3M', years: 0.25 }, "10 years" -> { bucket: '10Y', years: 10 }, anything else null. */
export function parseMaturity(text) {
  const match = /^(\d+)\s+(month|year)s?$/i.exec(text.trim());
  if (!match) return null;
  const count = Number(match[1]);
  if (count <= 0) return null;
  const isMonths = match[2].toLowerCase() === 'month';
  return { bucket: `${count}${isMonths ? 'M' : 'Y'}`, years: isMonths ? Math.round((count / MONTHS_PER_YEAR) * 100) / 100 : count };
}

function parseYield(text) {
  const match = /^(\d+(?:\.\d+)?)\s*%$/.exec(text.trim());
  const value = match ? Number(match[1]) : NaN;
  return value > 0 && value < MAX_YIELD ? value : null;
}

/**
 * Same shape as CCIL's parseTenorwise: { asOn, gsec: [{ bucket, years, security, yield }], sgs: [] }, or null
 * when the page has no dated yield table (for example the un-rendered page, whose table is empty).
 */
export function parseWorldGovBonds(html) {
  const asOn = parseStampDay(html);
  if (!asOn) return null;
  const table = /<table[^>]*id="table-curve"[^>]*>[\s\S]*?<\/table>/i.exec(html);
  if (!table) return null;
  const gsec = tableRows(table[0])
    .filter((cells) => cells.length >= MIN_CELLS)
    .map((cells) => ({ maturity: parseMaturity(cells[MATURITY_COLUMN]), value: parseYield(cells[YIELD_COLUMN]) }))
    .filter((r) => r.maturity && r.value !== null)
    .map(({ maturity, value }) => ({ bucket: maturity.bucket, years: maturity.years, security: SECURITY_LABEL, yield: value }))
    .sort((a, b) => a.years - b.years);
  return gsec.length > 0 ? { asOn, gsec, sgs: [] } : null;
}
