/**
 * The 08:00 brief's Markets section as region tabs, so 115 quotes take one screen or two instead of a long stack:
 * an overview (index tiles and one chart with a market picker), then a tab per region with its headline table,
 * longer view and heatmap tiles for sectors and companies.
 *
 * No script: the tabs are radio buttons and CSS, because edition pages carry no inline script and the PDF renderer
 * turns JavaScript off. Print shows every panel under its name. Every value is escaped.
 */

import { lineChart } from './charts.js';
import { PERIODS, formatLastTrade, latestQuoteTime, quotesBySymbol, withLatestClose } from './market-data.js';
import { direction, escapeHtml, flowsTable, groupNotes, internalsTable, marketTables, moveLabel, priceLabel, trendTable } from './market-tables.js';

const OVERVIEW_GROUPS = Object.freeze(['asia', 'us-futures', 'global', 'europe', 'india']);

/** Tabs in reading order. A group listed nowhere falls into "Other", so new data is never silently dropped. */
const REGIONS = Object.freeze([
  { id: 'india', label: 'India', groups: ['india', 'sectors', 'india-adrs'] },
  { id: 'asia', label: 'Asia', groups: ['asia', 'asia-depth', 'southeast-asia', 'asia-sectors', 'asia-stocks'] },
  { id: 'us', label: 'US', groups: ['us-futures', 'global', 'us-risk', 'us-credit', 'us-sectors', 'us-stocks'] },
  { id: 'europe', label: 'Europe', groups: ['europe', 'europe-sectors', 'europe-stocks'] },
  { id: 'fx', label: 'Currencies & commodities', groups: ['fx', 'macro'] },
].map(Object.freeze));

const TILE_GROUPS = new Set(['sectors', 'india-adrs', 'asia-depth', 'southeast-asia', 'asia-sectors', 'asia-stocks', 'us-sectors', 'us-stocks', 'europe-sectors', 'europe-stocks']);

// Day moves in % at which a tile takes the next deeper shade. Fixed, so the same shade means the same move everywhere.
const HEAT_STEPS = Object.freeze([0.5, 1, 2]);

/** 0 for no move or an unknown one, then 1 to 4 as the move grows, whichever its sign. */
export function heatLevel(changePct) {
  if (!Number.isFinite(changePct) || changePct === 0) return 0;
  return 1 + HEAT_STEPS.filter((step) => Math.abs(changePct) >= step).length;
}

// A rise in a volatility index is not good news, so these tiles stay unshaded.
const UNSHADED = new Set(['^INDIAVIX', '^VIX', '^VIX3M']);

function tile(q) {
  if (!q.ok) return `<li class="tile"><span>${escapeHtml(q.name)}</span><b>Unavailable</b></li>`;
  const shade = UNSHADED.has(q.symbol) ? 'flat h0' : `${direction(q.changePct ?? null)} h${heatLevel(q.changePct)}`;
  return `<li class="tile ${shade}"><span>${escapeHtml(q.name)}</span>` +
    `<b>${escapeHtml(moveLabel(q))}</b><small>${escapeHtml(priceLabel(q))}</small></li>`;
}

function tileGroup(group, { notes = true } = {}) {
  const time = latestQuoteTime(group);
  const asOf = time ? ` <span class="asof">as of ${escapeHtml(formatLastTrade(time))}</span>` : '';
  return `<h3 class="tiles-title">${escapeHtml(group.title)}${asOf}</h3><ul class="tiles">${group.quotes.map(tile).join('')}</ul>${notes ? groupNotes(group) : ''}`;
}

/** `items`: [{ id, label, html }]. The first starts selected. One item needs no controls. */
function tabs({ name, legend, items }) {
  if (items.length < 2) return items.map((item) => item.html).join('');
  const inner = items.map((item, i) => {
    const id = `${name}-${item.id}`;
    return `<input type="radio" name="${name}" id="${id}"${i === 0 ? ' checked' : ''}><label for="${id}">${escapeHtml(item.label)}</label><div class="panel">${item.html}</div>`;
  }).join('');
  return `<div class="tabs tabs-${name}" role="radiogroup" aria-label="${escapeHtml(legend)}">${inner}</div>`;
}

/** One chart at a time. Each line ends on the live quote: the one-month series can stop a session early. */
function chartPicker(markets, histories) {
  const quotes = quotesBySymbol(markets);
  const items = histories
    .map((h, i) => ({ id: i, label: h.name, html: lineChart({ title: h.name, points: withLatestClose(h.points, quotes.get(h.symbol)), tips: true }) }))
    .filter((item) => item.html);
  return tabs({ name: 'ch', legend: 'Market shown in the chart', items });
}

function overview(markets, histories) {
  const groups = OVERVIEW_GROUPS.map((id) => markets.find((g) => g.id === id)).filter(Boolean);
  if (groups.length === 0 && histories.length === 0) return '';
  const key = groups.length ? '<p class="asof">Move from the previous close. Deeper shade, bigger move.</p>' : '';
  return `${key}${groups.map((g) => tileGroup(g, { notes: false })).join('')}${chartPicker(markets, histories)}`;
}

function regionPanel(groups, period, extra = '') {
  const tables = groups.filter((g) => !TILE_GROUPS.has(g.id));
  const tiles = groups.filter((g) => TILE_GROUPS.has(g.id));
  return `${marketTables(tables, period)}${tiles.map((g) => tileGroup(g)).join('')}${trendTable(groups)}${extra}`;
}

/** The whole section. Regions without data get no tab. */
export function renderMarketExplorer({ markets, histories = [], period = PERIODS.session, internals = null, fpi = null }) {
  const yields = markets.filter((g) => g.kind === 'yield');
  const claimed = new Set([...REGIONS.flatMap((r) => r.groups), ...yields.map((g) => g.id)]);
  const other = markets.filter((g) => !claimed.has(g.id));
  const regions = REGIONS.map((region) => ({
    id: region.id,
    label: region.label,
    html: regionPanel(
      region.groups.map((id) => markets.find((g) => g.id === id)).filter(Boolean),
      period,
      region.id === 'india' ? `${internalsTable(internals)}${flowsTable(fpi)}` : '',
    ),
  }));
  const items = [
    { id: 'overview', label: 'Overview', html: overview(markets, histories) },
    ...regions,
    { id: 'bonds', label: 'Bonds', html: marketTables(yields, period) },
    { id: 'other', label: 'Other', html: regionPanel(other, period) },
  ].filter((item) => item.html);
  return tabs({ name: 'mk', legend: 'Market region', items });
}

/** CSS for the section (uses the page's colour tokens). Panels follow all labels through `order`. */
export const EXPLORER_STYLES = `
.tabs{display:flex;flex-wrap:wrap;gap:.4rem;position:relative}.tabs>input{position:absolute;opacity:0;width:1px;height:1px;margin:0}
.tabs>label{display:flex;align-items:center;min-height:2.75rem;padding:0 .8rem;border:1px solid var(--rule);border-radius:4px;font-size:.88rem;color:var(--ink-2);cursor:pointer}
.tabs>label:hover{border-color:var(--ink-3);color:var(--ink)}.tabs>input:checked+label{background:var(--ink);border-color:var(--ink);color:var(--bg);font-weight:600}
.tabs>input:focus-visible+label{outline:2px solid var(--accent);outline-offset:2px}
.tabs>.panel{display:none;order:1;flex:0 0 100%;min-width:0;padding-top:1rem}.tabs>input:checked+label+.panel{display:block}
.tabs-ch{margin-top:1.75rem}.tabs-ch>label{min-height:2.25rem;padding:0 .65rem;font-size:.82rem}
.tiles-title{margin:0 0 .5rem;font-family:inherit;font-size:.95rem;color:var(--ink-2)}
.tiles{list-style:none;margin:0 0 1.25rem;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(7rem,1fr));gap:.35rem}
.tile{--heat:0%;--tone:var(--ink-3);display:flex;flex-direction:column;padding:.45rem .55rem;border:1px solid var(--rule);border-radius:4px;line-height:1.3;font-variant-numeric:tabular-nums;background:var(--bg);background:color-mix(in srgb,var(--tone) var(--heat),var(--bg))}
.tile span{font-size:.78rem;color:var(--ink);overflow-wrap:anywhere}.tile b{margin-top:auto;font-size:.95rem;color:var(--ink)}.tile small{font-size:.74rem;color:var(--ink-2)}
.tile.up{--tone:var(--pos)}.tile.down{--tone:var(--neg)}.tile.h1{--heat:10%}.tile.h2{--heat:20%}.tile.h3{--heat:32%}.tile.h4{--heat:46%}
@media print{.tabs{display:block}.tabs>input{display:none}.tabs>label,.tabs>input:checked+label{display:block;min-height:0;margin:1rem 0 .25rem;padding:0;border:0;background:none;color:var(--ink);font-size:12pt;font-weight:700;break-after:avoid}
.tabs>.panel{display:block;padding-top:.25rem}.tabs-ch>label{display:none!important}.tabs-ch>.panel,.tabs-ch>input:checked+label+.panel{display:inline-block;width:49%}
.tile{break-inside:avoid;print-color-adjust:exact;-webkit-print-color-adjust:exact}.tiles-title{break-after:avoid}}`;
