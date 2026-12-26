/**
 * Reserve Bank of India - Weekly Statistical Supplement extract (rbi.org.in/Scripts/BS_ViewWssExtractdetails.aspx).
 * Reads the money-stock table (M3, its components and sources) and the foreign-exchange-reserves table.
 * Returns null when the page holds no money-stock table, so the caller can fall back or keep the previous value.
 */
import { tableRows } from '../home-bonds/ccil.js';

const MONTHS = Object.freeze({ Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 });

// RBI's money-stock line numbers -> the keys the site uses.
const COMPONENTS = Object.freeze({
  '1.1': 'currencyWithPublic',
  '1.2': 'demandDeposits',
  '1.3': 'timeDeposits',
  '1.4': 'otherDepositsWithRbi',
});
const SOURCES = Object.freeze({
  '2.1': 'netBankCreditToGovernment',
  '2.1.1': 'netBankCreditToGovernmentRbi',
  '2.1.2': 'netBankCreditToGovernmentOtherBanks',
  '2.2': 'bankCreditToCommercialSector',
  '2.2.1': 'bankCreditToCommercialSectorRbi',
  '2.2.2': 'bankCreditToCommercialSectorOtherBanks',
});

const iso = (year, month, day) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const number = (text) => {
  const cleaned = String(text ?? '').replace(/[,*^\s]/g, '');
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};
const monthDay = (text) => {
  const m = /^([A-Z][a-z]{2})[a-z]*\.?\s*(\d{1,2})/.exec(String(text).trim());
  return m && MONTHS[m[1]] ? { month: MONTHS[m[1]], day: Number(m[2]) } : null;
};
const lineNumber = (label) => /^(\d+(?:\.\d+)*)\s/.exec(label)?.[1] ?? null;
const change = (amount, pct) => ({ amountCr: number(amount), pct: number(pct) });

function line(cells) {
  return {
    outstandingCr: number(cells[2]),
    priorYearEndCr: number(cells[1]),
    fortnight: change(cells[3], cells[4]),
    yearOnYear: change(cells[11], cells[12]),
  };
}

function moneyStock(rows) {
  const start = rows.findIndex((c) => c[0] === 'M3');
  if (start < 0) return null;
  // The header rows sit directly above M3; earlier tables on the page have their own dates, so search upward from here.
  const above = rows.slice(0, start);
  const dates = above.findLast((c) => c.length > 2 && c[0].startsWith('Mar') && monthDay(c[1]));
  const yearRow = above.findLast((c) => c.some((x) => /^\d{4}$/.test(x)) && c.some((x) => x.startsWith('Fortnight')));
  const headerYear = yearRow?.find((x) => /^\d{4}$/.test(x));
  if (!headerYear || !dates) return null;
  const year = Number(headerYear);
  const now = monthDay(dates[1]);
  const prior = monthDay(dates[0]);
  // The March column belongs to the financial year that began the previous April, so Jan-Mar figures sit a year later.
  const priorYear = now.month <= prior.month ? year - 1 : year;
  const out = {
    asOn: iso(year, now.month, now.day),
    priorYearEnd: iso(priorYear, prior.month, prior.day),
    m3: line(rows[start]),
    components: {},
    sources: {},
  };
  for (const cells of rows.slice(start + 1)) {
    const n = lineNumber(cells[0]);
    if (n && COMPONENTS[n]) out.components[COMPONENTS[n]] = line(cells);
    if (n && SOURCES[n]) out.sources[SOURCES[n]] = line(cells);
  }
  return out;
}

const RESERVE_LINES = Object.freeze([
  [/^1 Total Reserves/, 'total'],
  [/^1\.1 Foreign Currency Assets/, 'foreignCurrencyAssets'],
  [/^1\.2 Gold/, 'gold'],
]);

function reserves(html, rows) {
  const stamp = /As on ([A-Z][a-z]{2})[a-z]*\.?\s*(\d{1,2}),\s*(\d{4})/.exec(html.replace(/<[^>]+>/g, ' '));
  if (!stamp) return null;
  const out = { asOn: iso(stamp[3], MONTHS[stamp[1]], Number(stamp[2])) };
  for (const [pattern, key] of RESERVE_LINES) {
    const cells = rows.find((c) => pattern.test(c[0]));
    if (cells) out[key] = { cr: number(cells[1]), usdMn: number(cells[2]) };
  }
  return out.total ? out : null;
}

const publishedOn = (html) => {
  const m = /Date\s*:\s*([A-Z][a-z]{2})[a-z]*\s+(\d{1,2}),\s*(\d{4})/.exec(html.replace(/<[^>]+>/g, ' '));
  return m && MONTHS[m[1]] ? iso(m[3], MONTHS[m[1]], Number(m[2])) : null;
};

export function parseRbiWss(html) {
  if (typeof html !== 'string' || html === '') return null;
  const rows = tableRows(html);
  const money = moneyStock(rows);
  if (!money) return null;
  return { publishedOn: publishedOn(html), moneyStock: money, reserves: reserves(html, rows) };
}
