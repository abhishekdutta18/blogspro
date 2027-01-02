/**
 * Market tables shared by the edition body (edition-template.js) and the interactive Markets section
 * (market-explorer.js): quotes, yields, the longer view, NSE internals and FPI flows. Every value is escaped.
 */

import { averagesText, signedPct } from './market-trends.js';
import { formatLastTrade, isYieldQuote, latestQuoteTime, moveText } from './market-data.js';
import { internalsRows, internalsSessionLabel } from './nse-internals.js';
import { flowsRows, flowsDateLabel } from './fpi-flows.js';

const NUMBER = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const BASIS_POINTS = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function signed(value, suffix = '') {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${NUMBER.format(Math.abs(value))}${suffix}`;
}

/** "overweight" as shown on the page: cased in the HTML itself, so copied text and feeds read right too. */
export const capital = (word) => String(word ?? '').replace(/^./, (c) => c.toUpperCase());

export function direction(value) {
  if (value === null || !Number.isFinite(value) || value === 0) return 'flat';
  return value > 0 ? 'up' : 'down';
}

const isNum = Number.isFinite;
const bpLabel = (bp) => `${bp > 0 ? '+' : bp < 0 ? '−' : ''}${BASIS_POINTS.format(Math.abs(bp))} bp`;

/** A quote's move as shown on the page ("−1.20%", "+3.0 bp"), or a dash when it is unknown. */
export const moveLabel = (q) => (isNum(q.changeBp) ? bpLabel(q.changeBp) : moveText(q)?.replace('-', '−') ?? '—');

export const priceLabel = (q) => `${NUMBER.format(q.price)}${isYieldQuote(q) ? '%' : ''}`;

const VOLATILITY = new Set(['^INDIAVIX', '^VIX', '^VIX3M']);

/** Moves where up is not simply good: volatility, yields and currencies. The brief leaves them uncoloured. */
export const isNeutralMove = (q) => VOLATILITY.has(q.symbol) || isYieldQuote(q) || /=X$|^DX-Y/.test(q.symbol || '');

function quoteRow(q, neutral) {
  if (!q.ok) return `<tr><th scope="row">${escapeHtml(q.name)}</th><td colspan="3" class="na">Unavailable</td></tr>`;
  const dir = neutral && isNeutralMove(q) ? 'flat' : direction(q.change);
  return `<tr><th scope="row">${escapeHtml(q.name)}</th><td>${NUMBER.format(q.price)}</td>` +
    `<td class="${dir}">${signed(q.change)}</td><td class="${dir}">${moveLabel(q)}</td></tr>`;
}

function yieldRow(q, neutral) {
  if (!q.ok) return `<tr><th scope="row">${escapeHtml(q.name)}</th><td colspan="2" class="na">Unavailable</td></tr>`;
  const bp = Number.isFinite(q.changeBp) ? q.changeBp : null;
  return `<tr><th scope="row">${escapeHtml(q.name)}</th><td>${NUMBER.format(q.price)}%</td>` +
    `<td class="${neutral ? 'flat' : direction(bp)}">${bp === null ? '—' : bpLabel(bp)}</td></tr>`;
}

/** A group's notes under its table: bond spreads, or which markets were open. */
export const groupNotes = (g) => ((g.notes || []).length ? `<ul class="bond-notes">${g.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>` : '');

/** Bond yields: percent and basis points, then the spreads. */
export function yieldTable(g, neutral) {
  return `
    <table class="quotes">
      <caption>${escapeHtml(g.title)}</caption>
      <thead><tr><th scope="col">Bond</th><th scope="col">Yield</th><th scope="col">Change</th></tr></thead>
      <tbody>${g.quotes.map((q) => yieldRow(q, neutral)).join('')}</tbody>
    </table>${groupNotes(g)}`;
}

/** `neutral` leaves moves uncoloured where up is not simply good; `tagOf(group)` adds a session label to a caption. */
export function marketTables(groups, period, { neutral = false, tagOf = () => '' } = {}) {
  return groups.map((g) => (g.kind === 'yield' ? yieldTable(g, neutral) : `
    <table class="quotes">
      <caption>${escapeHtml(g.title)}${latestQuoteTime(g) ? ` <span class="asof">as of ${escapeHtml(formatLastTrade(latestQuoteTime(g)))}</span>` : ''}${tagOf(g)}</caption>
      <thead><tr><th scope="col">Instrument</th><th scope="col">Last</th><th scope="col">Change</th><th scope="col">${escapeHtml(period.column)}</th></tr></thead>
      <tbody>${g.quotes.map((q) => quoteRow(q, neutral)).join('')}</tbody>
    </table>${groupNotes(g)}`)).join('');
}

const LEVEL = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const AT_AVERAGE = 0.005; // within half a percent the market is at its average, not above or below it
const averageTag = (above, days, level, price) => (Math.abs(price / level - 1) < AT_AVERAGE
  ? `<span class="ma">≈${days}D ${LEVEL.format(level)}</span>`
  : `<span class="ma ${above ? 'up' : 'down'}">${above ? '&gt;' : '&lt;'}${days}D${Number.isFinite(level) ? ` ${LEVEL.format(level)}` : ''}</span>`);
const averageTags = ({ above50, above200, average50, average200 }, price) => `${averageTag(above50, 50, average50, price)}${averageTag(above200, 200, average200, price)}`;

/** Where the last close sits between the year's lowest and highest closes, as a dot on a line. */
function rangeTrack(range) {
  if (!Number.isFinite(range)) return '';
  const at = Math.round(range);
  return `<span class="range" role="img" aria-label="${at}% of the way from its 52-week low to its high" style="--at:${at}%"></span>`;
}

/** The benchmarks' longer view (market-trends.js) for quotes that carry one, or ''. */
export function trendTable(markets, { regime = false } = {}) {
  const quotes = markets.flatMap((g) => g.quotes).filter((q) => q.trend);
  if (quotes.length === 0) return '';
  const cell = (value) => {
    const text = signedPct(value, 1);
    return `<td class="${text === null || value === 0 ? '' : value > 0 ? 'up' : 'down'}">${text === null ? '—' : escapeHtml(text.replace('-', '−'))}</td>`;
  };
  const under = (trend, price) => (regime ? `${averageTags(trend, price)}${rangeTrack(trend.range)}` : `<small>${escapeHtml(averagesText(trend))}</small>`);
  const row = ({ name, trend, price }) => `<tr><th scope="row">${escapeHtml(name)}<br>${under(trend, price)}</th>${[trend.week, trend.month, trend.ytd, trend.fromHigh].map(cell).join('')}</tr>`;
  const key = regime
    ? 'under each name: above (&gt;), below (&lt;) or within 0.5% of (≈) its 50- and 200-day averages and their levels, then its place between the 52-week low and high'
    : 'distance from the 52-week closing high; under each name, its place against its 50- and 200-day averages';
  return `
    <table class="quotes trends">
      <caption>The longer view <span class="asof">${key}</span></caption>
      <thead><tr><th scope="col">Market</th><th scope="col">Week</th><th scope="col">Month</th><th scope="col">YTD</th><th scope="col">From high</th></tr></thead>
      <tbody>${quotes.map(row).join('')}</tbody>
    </table>`;
}

/** NSE breadth, delivery, futures positioning and put-call ratio for their session, or '' when there are none. */
export function internalsTable(internals) {
  const rows = internalsRows(internals);
  if (rows.length === 0) return '';
  const body = rows.map(([label, value]) => `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join('');
  return `
    <table class="quotes internals">
      <caption>NSE internals <span class="asof">${escapeHtml(internalsSessionLabel(internals))}</span></caption>
      <tbody>${body}</tbody>
    </table>`;
}

/** NSDL's net FPI investment and futures trading for its reporting date, or '' when there are none. */
export function flowsTable(fpi) {
  const rows = flowsRows(fpi);
  if (rows.length === 0) return '';
  const body = rows.map(([label, value]) => `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join('');
  return `
    <table class="quotes internals">
      <caption>FPI flows <span class="asof">${escapeHtml(flowsDateLabel(fpi))}</span></caption>
      <tbody>${body}</tbody>
    </table>`;
}
