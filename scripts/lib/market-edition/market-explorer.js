/**
 * The 08:00 brief's Markets section as region tabs, so 115 quotes take one screen or two instead of a long stack:
 * an overview (index tiles and one chart with a market picker), then a tab per region with its headline table,
 * longer view and heatmap tiles for sectors and companies.
 *
 * No script: the tabs are radio buttons and CSS, because edition pages carry no inline script and the PDF renderer
 * turns JavaScript off. Print shows every panel under its name. Every value is escaped.
 */

import { lineChart } from './charts.js';
import { sessionTag } from './brief-top.js';
import { PERIODS, formatLastTrade, latestQuoteTime, quotesBySymbol, withLatestClose } from './market-data.js';
import { direction, escapeHtml, flowsTable, groupNotes, internalsTable, isNeutralMove, marketTables, moveLabel, priceLabel, trendTable } from './market-tables.js';

const OVERVIEW_GROUPS = Object.freeze(['asia', 'us-futures', 'global', 'europe', 'india']);

/** Tabs in reading order. A group listed nowhere falls into "Other", so new data is never silently dropped. */
const REGIONS = Object.freeze([
  { id: 'india', label: 'India', groups: ['india', 'sectors', 'india-stocks', 'india-adrs'] },
  { id: 'asia', label: 'Asia', groups: ['asia', 'asia-depth', 'southeast-asia', 'asia-sectors', 'asia-stocks'] },
  { id: 'us', label: 'US', groups: ['us-futures', 'global', 'us-risk', 'us-credit', 'us-sectors', 'us-stocks'] },
  { id: 'europe', label: 'Europe', groups: ['europe', 'europe-sectors', 'europe-stocks'] },
  { id: 'fx', label: 'FX & commodities', groups: ['fx', 'macro'] },
].map(Object.freeze));

const TILE_GROUPS = new Set(['sectors', 'india-stocks', 'india-adrs', 'asia-depth', 'southeast-asia', 'asia-sectors', 'asia-stocks', 'us-sectors', 'us-stocks', 'europe-sectors', 'europe-stocks']);

// Day moves in % at which a tile takes the next deeper shade. Fixed, so the same shade means the same move everywhere.
const HEAT_STEPS = Object.freeze([0.5, 1, 2]);

/** 0 for no move or an unknown one, then 1 to 4 as the move grows, whichever its sign. */
export function heatLevel(changePct) {
  if (!Number.isFinite(changePct) || changePct === 0) return 0;
  return 1 + HEAT_STEPS.filter((step) => Math.abs(changePct) >= step).length;
}

/** A group's session: the tag its quotes share, or "Live" when some are live (the others then say so on their tile). */
function groupTag(group, now) {
  const tags = [...new Set(group.quotes.map((q) => sessionTag(q, now)).filter(Boolean))];
  return tags.length === 1 ? tags[0] : tags.includes('Live') ? 'Live' : '';
}

const tagHtml = (tag) => (tag ? ` <span class="session${tag === 'Live' ? ' is-live' : ''}">${tag}</span>` : '');

function tile(q, now, shared) {
  if (!q.ok) return `<li class="tile"><span>${escapeHtml(q.name)}</span><b>Unavailable</b></li>`;
  const tag = sessionTag(q, now);
  const shade = isNeutralMove(q) ? 'flat h0' : `${direction(q.changePct ?? null)} h${heatLevel(q.changePct)}`;
  return `<li class="tile ${shade}"><span>${escapeHtml(q.name)}</span>` +
    `<b>${escapeHtml(moveLabel(q))}</b><small>${escapeHtml(priceLabel(q))}${tag && tag !== shared ? ` · ${tag}` : ''}</small></li>`;
}

function tileGroup(group, now, { notes = true } = {}) {
  const shared = groupTag(group, now);
  const time = latestQuoteTime(group);
  const asOf = time ? ` <span class="asof">as of ${escapeHtml(formatLastTrade(time))}</span>` : '';
  return `<h3 class="tiles-title">${escapeHtml(group.title)}${asOf}${tagHtml(shared)}</h3><ul class="tiles">${group.quotes.map((q) => tile(q, now, shared)).join('')}</ul>${notes ? groupNotes(group) : ''}`;
}

/** `items`: [{ id, label, html }]. The first starts selected. One item needs no controls. */
function tabs({ name, legend, items }) {
  if (items.length < 2) return items.map((item) => item.html).join('');
  const inputs = items.map((item, i) => `<input type="radio" name="${name}" id="${name}-${item.id}"${i === 0 ? ' checked' : ''}>`).join('');
  const labels = items.map((item) => `<label for="${name}-${item.id}">${escapeHtml(item.label)}</label>`).join('');
  const panels = items.map((item) => `<div class="panel panel-${item.id}"><p class="panel-title">${escapeHtml(item.label)}</p>${item.html}</div>`).join('');
  return `<div class="tabs tabs-${name}" role="radiogroup" aria-label="${escapeHtml(legend)}">${inputs}<div class="tabbar">${labels}</div><div class="panels">${panels}</div></div>`;
}

/** One chart at a time. Each line ends on the live quote: the one-month series can stop a session early. */
function chartPicker(markets, histories) {
  const quotes = quotesBySymbol(markets);
  const items = histories
    .map((h, i) => ({ id: i, label: h.name, html: lineChart({ title: h.name, points: withLatestClose(h.points, quotes.get(h.symbol)), interactive: true }) }))
    .filter((item) => item.html);
  return tabs({ name: 'ch', legend: 'Market shown in the chart', items });
}

function overview(markets, histories, now) {
  const groups = OVERVIEW_GROUPS.map((id) => markets.find((g) => g.id === id)).filter(Boolean);
  if (groups.length === 0 && histories.length === 0) return '';
  const key = groups.length ? '<p class="asof">Move from the previous close. Blue is up, red is down; deeper shade, bigger move.</p>' : '';
  return `<div class="index-tiles">${key}${groups.map((g) => tileGroup(g, now, { notes: false })).join('')}</div>${chartPicker(markets, histories)}`;
}

function regionPanel(groups, period, now, extra = '') {
  const tables = groups.filter((g) => !TILE_GROUPS.has(g.id));
  const tiles = groups.filter((g) => TILE_GROUPS.has(g.id));
  const tagOf = (group) => tagHtml(groupTag(group, now));
  return `${marketTables(tables, period, { neutral: true, tagOf })}${extra}${tiles.map((g) => tileGroup(g, now)).join('')}${trendTable(groups, { regime: true })}`;
}

/** The whole section. Regions without data get no tab. */
export function renderMarketExplorer({ markets, histories = [], period = PERIODS.session, internals = null, fpi = null, now }) {
  const yields = markets.filter((g) => g.kind === 'yield');
  const claimed = new Set([...REGIONS.flatMap((r) => r.groups), ...yields.map((g) => g.id)]);
  const other = markets.filter((g) => !claimed.has(g.id));
  const regions = REGIONS.map((region) => ({
    id: region.id,
    label: region.label,
    html: regionPanel(
      region.groups.map((id) => markets.find((g) => g.id === id)).filter(Boolean),
      period,
      now,
      region.id === 'india' ? `${internalsTable(internals)}${flowsTable(fpi)}` : '',
    ),
  }));
  const items = [
    { id: 'overview', label: 'Overview', html: overview(markets, histories, now) },
    ...regions,
    { id: 'bonds', label: 'Bonds', html: marketTables(yields, period, { neutral: true }) },
    { id: 'other', label: 'Other', html: regionPanel(other, period, now) },
  ].filter((item) => item.html);
  return tabs({ name: 'mk', legend: 'Market region', items });
}

// The nth radio shows the nth panel, so every radio comes first and the labels can scroll in a row of their own.
const MAX_TABS = 10;
const nth = (selector) => Array.from({ length: MAX_TABS }, (_, i) => selector(i + 1)).join(',');
const SELECTED = nth((n) => `.tabs>input:nth-of-type(${n}):checked~.tabbar>label:nth-child(${n})`);
const FOCUSED = nth((n) => `.tabs>input:nth-of-type(${n}):focus-visible~.tabbar>label:nth-child(${n})`);
const SHOWN = nth((n) => `.tabs>input:nth-of-type(${n}):checked~.panels>.panel:nth-child(${n})`);

/** CSS for the section (uses the page's colour tokens). */
export const EXPLORER_STYLES = `
.tabs{position:relative}.tabs>input{position:absolute;opacity:0;width:1px;height:1px;margin:0}
.tabbar{display:flex;flex-wrap:wrap;gap:.4rem}.tabbar>label{display:flex;align-items:center;min-height:2.75rem;padding:0 .8rem;border:1px solid var(--rule);border-radius:4px;font-size:.88rem;color:var(--ink-2);cursor:pointer;white-space:nowrap}
.tabbar>label:hover{border-color:var(--ink-3);color:var(--ink)}${SELECTED}{background:var(--ink);border-color:var(--ink);color:var(--bg);font-weight:600}
${FOCUSED}{outline:2px solid var(--accent);outline-offset:-4px}
.panel{display:none;padding-top:1rem}${SHOWN}{display:block}.panel-title{display:none}
.tabs-ch{margin-top:1.75rem}.tabs-ch>.tabbar>label{min-height:2.25rem;padding:0 .65rem;font-size:.82rem}
.session{margin-left:.35rem;padding:.05rem .4rem;border:1px solid var(--rule);border-radius:4px;font-size:.72rem;font-weight:500;color:var(--ink-3);white-space:nowrap}.session.is-live{border-color:var(--ink-2);color:var(--ink)}
.tiles-title{margin:0 0 .5rem;font-family:inherit;font-size:.95rem;color:var(--ink-2)}
.tiles{list-style:none;margin:0 0 1.25rem;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(6.8rem,1fr));gap:.35rem}
.tile{--heat:0%;--tone:var(--ink-3);display:flex;flex-direction:column;padding:.45rem;border:1px solid var(--rule);border-radius:4px;line-height:1.3;font-variant-numeric:tabular-nums;background:var(--bg);background:color-mix(in srgb,var(--tone) var(--heat),var(--bg))}
.tile span{font-size:.78rem;color:var(--ink);overflow-wrap:anywhere}.tile b{margin-top:auto;font-size:.95rem;color:var(--ink)}.tile small{font-size:.74rem;color:var(--ink-2)}
.tile.up{--tone:var(--pos)}.tile.down{--tone:var(--neg)}.tile.h1{--heat:10%}.tile.h2{--heat:20%}.tile.h3{--heat:32%}.tile.h4{--heat:46%}
.ma{display:inline-block;margin-right:.5rem;font-size:.76rem;font-weight:600}
.range{display:inline-block;position:relative;width:4.5rem;height:.6rem;vertical-align:middle;background:linear-gradient(var(--axis),var(--axis)) 0 50%/100% 1px no-repeat}
.range::after{content:"";position:absolute;left:var(--at);top:50%;width:.5rem;height:.5rem;margin:-.25rem 0 0 -.25rem;border-radius:50%;background:var(--ink)}
@media (max-width:40rem){.tabbar{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;margin-right:-1rem;padding-right:1rem}.tabbar>label{flex:none;padding:0 .7rem}}
@media print{.tabs>input,.tabbar,.index-tiles{display:none}.panel,${SHOWN}{display:block;padding-top:.25rem}
.tabs-mk>.panels>.panel>.panel-title{display:block;margin:1rem 0 .25rem;font-size:12pt;font-weight:700;break-after:avoid}.tabs-ch{margin-top:0}
.tabs-ch>.panels{display:grid;grid-template-columns:1fr 1fr;gap:.5rem 1rem}.tile{break-inside:avoid;print-color-adjust:exact;-webkit-print-color-adjust:exact}.tiles-title{break-after:avoid}
.range,.range::after{print-color-adjust:exact;-webkit-print-color-adjust:exact}details::details-content{content-visibility:visible;height:auto}}`;
