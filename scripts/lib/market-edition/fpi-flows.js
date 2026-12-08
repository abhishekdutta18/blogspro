/**
 * Foreign portfolio investor (FPI) flows from NSDL's FPI monitor (https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx),
 * one page holding two tables:
 *   - "Daily Trends in FPI Investments": gross purchases, sales and net investment in ₹ crore (and US$ million) for
 *     equity, debt (general limit, VRR, FAR), hybrid and others, split into stock-exchange and primary-market routes.
 *     NSDL compiles these from custodians' reports of trades "on and up to the previous trading day(s)", so they are
 *     labelled with NSDL's reporting date, not presented as today's session.
 *   - "Daily Trends in FPI Derivative Trades": contracts and value bought and sold, and open interest, for index and
 *     stock futures and options on the reporting date.
 * One request per edition; any failure gives null and the edition goes on without the figures.
 */
import * as cheerio from 'cheerio';

export const NSDL_LATEST = 'https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx';
const REQUEST = Object.freeze({ headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BlogsProData/1.0; +https://blogspro.in/)' } });
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 2 * 1024 * 1024;

const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
const DEBT_LIMITS = Object.freeze(['Debt-General Limit', 'Debt-VRR', 'Debt-FAR']);
const CATEGORIES = Object.freeze(['Equity', ...DEBT_LIMITS, 'Hybrid', 'Mutual Funds', 'AIFs']);
const PRODUCTS = Object.freeze({
  'Index Futures': 'indexFutures', 'Index Options': 'indexOptions', 'Stock Futures': 'stockFutures', 'Stock Options': 'stockOptions',
});

const round2 = (n) => Math.round(n * 100) / 100;
const sum = (values) => round2(values.reduce((a, b) => a + b, 0));

/** '12,645.11' -> 12645.11, '(2.91)' -> -2.91; null for anything else. */
function amount(cell) {
  const m = /^(\()?\s*(-?[\d,]+(?:\.\d+)?)\s*(\))?$/.exec(cell);
  if (!m || Boolean(m[1]) !== Boolean(m[3])) return null;
  const n = Number(m[2].replace(/,/g, ''));
  return Number.isFinite(n) ? (m[1] ? -n : n) : null;
}

/** '08-Dec-2026' -> '2026-12-08', or null. */
function nsdlDate(text) {
  const m = /(\d{2})-([A-Za-z]{3})-(\d{4})/.exec(text ?? '');
  const month = m ? MONTHS.indexOf(m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()) : -1;
  return month < 0 ? null : `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[1]}`;
}

/** Every data row as its non-empty cell texts; layout cells that wrap a whole table are skipped. */
function tableRows($) {
  return $('tr').toArray().map((tr) => $(tr).children('td,th').toArray()
    .filter((cell) => $(cell).find('table').length === 0)
    .map((cell) => $(cell).text().replace(/\s+/g, ' ').trim())
    .filter(Boolean)).filter((cells) => cells.length > 0);
}

/** A row split into its leading labels and its numbers (the ₹/US$ conversion cell kept apart). */
function splitRow(cells) {
  const usdInr = cells.map((c) => /^Rs\.?\s*([\d.]+)$/.exec(c)?.[1]).find(Boolean);
  const numbers = cells.map(amount).filter((n) => n !== null);
  const labels = cells.filter((c) => amount(c) === null && !/^Rs\.?\s*[\d.]+$/.test(c));
  return { labels, numbers, usdInr: usdInr ? Number(usdInr) : null };
}

function readInvestments(rows) {
  const start = rows.findIndex((r) => r.some((c) => /Gross Purchases/i.test(c)));
  if (start < 0) return null;
  const out = { equity: {}, debt: [], hybrid: null, total: null, usdInr: null };
  let category = null;
  for (const row of rows.slice(start + 1)) {
    const { labels, numbers, usdInr } = splitRow(row);
    out.usdInr ??= usdInr;
    category = labels.find((l) => CATEGORIES.includes(l)) ?? category;
    const [net, netUsd] = numbers.slice(2, 4);
    if (labels.includes('Total')) { out.total = { net, netUsd }; break; }
    if (numbers.length < 4) continue;
    if (category === 'Equity' && labels.includes('Stock Exchange')) out.equity.exchange = net;
    if (category === 'Equity' && labels.some((l) => /^Primary market/i.test(l))) out.equity.primary = net;
    if (!labels.includes('Sub-total')) continue;
    if (category === 'Equity') Object.assign(out.equity, { net, netUsd });
    else if (DEBT_LIMITS.includes(category)) out.debt.push({ net, netUsd });
    else if (category === 'Hybrid') out.hybrid = { net, netUsd };
  }
  return out;
}

function readDerivatives(rows) {
  const start = rows.findIndex((r) => r.some((c) => /Derivative Products/i.test(c)));
  if (start < 0) return null;
  const products = {};
  for (const row of rows.slice(start + 1)) {
    const { labels, numbers } = splitRow(row);
    const key = PRODUCTS[labels.find((l) => PRODUCTS[l])];
    if (!key || numbers.length < 6) continue;
    const [buyContracts, buyCr, sellContracts, sellCr, oiContracts, oiCr] = numbers;
    products[key] = { buyContracts, buyCr, sellContracts, sellCr, oiContracts, oiCr };
  }
  return Object.keys(products).length ? products : null;
}

/**
 * The FPI monitor page as `{ reportingDate, usdInr, equity: { exchange, primary, net, netUsd }, debt: { net, netUsd },
 * hybrid, total, derivativesDate, derivatives: { indexFutures, indexOptions, stockFutures, stockOptions } }`
 * (₹ crore, US$ million), or null when the investment table cannot be read.
 */
export function parseNsdlLatest(html) {
  const $ = cheerio.load(String(html ?? ''));
  const text = $('body').text().replace(/\s+/g, ' ');
  const reportingDate = nsdlDate(/Daily Trends in FPI Investments on (\S+)/i.exec(text)?.[1]);
  const rows = tableRows($);
  const inv = reportingDate ? readInvestments(rows) : null;
  if (!inv || inv.equity.net === undefined || !inv.total) return null;
  const derivatives = readDerivatives(rows);
  return {
    reportingDate,
    usdInr: inv.usdInr,
    equity: inv.equity,
    debt: inv.debt.length ? { net: sum(inv.debt.map((d) => d.net)), netUsd: sum(inv.debt.map((d) => d.netUsd)) } : null,
    hybrid: inv.hybrid,
    total: inv.total,
    derivativesDate: derivatives ? nsdlDate(/Daily Trends in FPI Derivative Trades on (\S+)/i.exec(text)?.[1]) ?? reportingDate : null,
    derivatives,
  };
}

/** NSDL's latest FPI figures, or null when the page cannot be fetched or read. */
export async function fetchFpiFlows({ fetchImpl = fetch } = {}) {
  // Every failure is logged with its reason and gives null: the edition goes on without the figures.
  const skip = (reason) => {
    console.warn(`⚠️ [FPI] NSDL monitor skipped: ${reason}`);
    return null;
  };
  try {
    const res = await fetchImpl(NSDL_LATEST, { ...REQUEST, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res?.ok) return skip(`HTTP ${res?.status ?? 'no response'}`);
    const html = await res.text();
    if (html.length > MAX_BYTES) return skip(`page over ${MAX_BYTES} bytes`);
    return parseNsdlLatest(html) ?? skip('page did not parse (layout changed?)');
  } catch (error) {
    return skip(error.message);
  }
}

const CRORE = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const COUNT = new Intl.NumberFormat('en-IN');
const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '');
const signedRs = (n) => `${sign(n)}₹${CRORE.format(Math.abs(n))}`;
const usd = (n) => `${n < 0 ? '−' : ''}US$${CRORE.format(Math.abs(n))} million`;

/** '2026-12-08' as 'Tue 8 Dec 2026'. */
function dayLabel(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const PRODUCT_LABELS = Object.freeze({
  indexFutures: 'Index futures', stockFutures: 'Stock futures', indexOptions: 'Index options (notional)', stockOptions: 'Stock options (notional)',
});

function derivativeLine(label, p) {
  return `- ${label}: bought ₹${CRORE.format(p.buyCr)} crore, sold ₹${CRORE.format(p.sellCr)} crore (net ${signedRs(round2(p.buyCr - p.sellCr))} crore); ` +
    `open interest ₹${CRORE.format(p.oiCr)} crore (${COUNT.format(p.oiContracts)} contracts)`;
}

/** The figures as MARKET DATA blocks the writer may cite, each under its own date, or '' when there are none. */
export function flowsToText(fpi) {
  if (!fpi) return '';
  const { equity, debt, hybrid, total } = fpi;
  const lines = [`FPI investment (NSDL, reported ${dayLabel(fpi.reportingDate)}; custodian-confirmed trades up to the previous session):`];
  const routes = isNum(equity.exchange) && isNum(equity.primary)
    ? `; via stock exchanges ${signedRs(equity.exchange)} crore, primary market and others ${signedRs(equity.primary)} crore` : '';
  lines.push(`- Equity: net ${signedRs(equity.net)} crore (${usd(equity.netUsd)})${routes}`);
  if (debt) lines.push(`- Debt: net ${signedRs(debt.net)} crore (${usd(debt.netUsd)}), general limit, VRR and FAR combined`);
  if (hybrid) lines.push(`- Hybrid: net ${signedRs(hybrid.net)} crore`);
  const rate = isNum(fpi.usdInr) ? ` at ₹${fpi.usdInr.toFixed(2)} per US$` : '';
  lines.push(`- All FPI investment: net ${signedRs(total.net)} crore (${usd(total.netUsd)})${rate}`);
  const products = Object.entries(PRODUCT_LABELS).filter(([key]) => fpi.derivatives?.[key]);
  if (products.length === 0) return lines.join('\n');
  return [...lines, '', `FPI derivative trades (NSDL, ${dayLabel(fpi.derivativesDate)}):`,
    ...products.map(([key, label]) => derivativeLine(label, fpi.derivatives[key]))].join('\n');
}

/** The headline figures as [label, value] rows for the page (plain text: the template escapes it), or []. */
export function flowsRows(fpi) {
  if (!fpi) return [];
  const rows = [];
  const exchange = isNum(fpi.equity.exchange) ? ` (exchanges ${signedRs(fpi.equity.exchange)} cr)` : '';
  rows.push(['FPI equity, net', `${signedRs(fpi.equity.net)} cr${exchange}`]);
  if (fpi.debt) rows.push(['FPI debt, net', `${signedRs(fpi.debt.net)} cr`]);
  rows.push(['FPI investment, total net', `${signedRs(fpi.total.net)} cr`]);
  for (const [key, label] of [['indexFutures', 'FPI index futures, net bought'], ['stockFutures', 'FPI stock futures, net bought']]) {
    const p = fpi.derivatives?.[key];
    if (p) rows.push([label, `${signedRs(round2(p.buyCr - p.sellCr))} cr (OI ₹${CRORE.format(p.oiCr)} cr)`]);
  }
  return rows;
}

/** 'NSDL, reported Tue 8 Dec 2026', for the table caption. */
export const flowsDateLabel = (fpi) => (fpi ? `NSDL, reported ${dayLabel(fpi.reportingDate)}` : '');
