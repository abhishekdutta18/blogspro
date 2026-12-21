/**
 * Morning starter visuals: pure functions from numbers to SVG and HTML strings. The table carries its own context
 * (30-day sparkline, 52-week range, shaded change cells) so a reader sees level, direction and position in one row.
 * Colour never carries meaning alone: every change shows a sign and an arrow, and every chart ends in a printed value.
 */
import { escapeHtml } from './edition-template.js';

// Site tokens (frontend global.css, mirrored in site-page.js), so the visuals follow the page's light and dark themes.
const UP = 'var(--up)';
const DOWN = 'var(--down)';
const FLAT = 'var(--ink-3)';
const INK = 'var(--ink)';
const RULE = 'var(--rule)';
const SPARK_W = 112;
const SPARK_H = 28;
const RANGE_W = 96;
/** Change that fills a cell's shade completely, per column and kind. */
const SHADE_CAP = { pct: { day: 2, month: 8, year: 35 }, yield: { day: 10, month: 40, year: 150 } };

const fmt = (n, d = 2) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '');
const direction = (n) => (n > 0 ? UP : n < 0 ? DOWN : FLAT);
const last = (a) => a[a.length - 1];

/** Decimals for a level: currency pairs and small yields need more than an index. */
export function levelDecimals(value, kind) {
  if (kind === 'yield') return 3;
  return value < 20 ? 4 : 2;
}

/** A change cell: signed value, arrow, and a tint whose strength follows the size of the move. */
export function changeCell(value, kind, column) {
  if (!Number.isFinite(value)) return '<td class="chg na">n/a</td>';
  const cap = SHADE_CAP[kind]?.[column] ?? 1;
  const strength = Math.min(1, Math.abs(value) / cap);
  const tint = value === 0 ? 'transparent' : `color-mix(in srgb, ${direction(value)} ${Math.round(8 + strength * 22)}%, transparent)`;
  const text = kind === 'yield' ? `${sign(value)}${fmt(Math.abs(value), 0)} bp` : `${sign(value)}${fmt(Math.abs(value))}%`;
  const arrow = value > 0 ? '▲' : value < 0 ? '▼' : '▬';
  return `<td class="chg" style="background:${tint};color:${direction(value)}"><span aria-hidden="true">${arrow}</span> ${text}</td>`;
}

/** Inline line of the last closes; the end dot takes the colour of the period's direction. */
export function sparkline(closes, { width = SPARK_W, height = SPARK_H } = {}) {
  if (!Array.isArray(closes) || closes.length < 2) return '';
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || 1;
  const pad = 3;
  const x = (i) => pad + (i / (closes.length - 1)) * (width - pad * 2);
  const y = (v) => height - pad - ((v - min) / span) * (height - pad * 2);
  const d = closes.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const color = direction(last(closes) - closes[0]);
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="30-day trend"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(closes.length - 1).toFixed(1)}" cy="${y(last(closes)).toFixed(1)}" r="2.4" fill="${color}"/></svg>`;
}

/** A 52-week range bar: the track runs low to high, the marker sits where the latest close is. */
export function rangeBar(closes) {
  if (!Array.isArray(closes) || closes.length < 2) return '';
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const pos = hi === lo ? 0.5 : (last(closes) - lo) / (hi - lo);
  const x = (3 + pos * (RANGE_W - 6)).toFixed(1);
  return `<svg class="range" viewBox="0 0 ${RANGE_W} 16" width="${RANGE_W}" height="16" role="img" aria-label="${Math.round(pos * 100)}% of the way from the 52-week low to the high"><line x1="3" y1="8" x2="${RANGE_W - 3}" y2="8" stroke="var(--rule)" stroke-width="3" stroke-linecap="round"/><line x1="${x}" y1="3" x2="${x}" y2="13" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/></svg>`;
}

const UTC_QUOTE_TIME = { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' };

/** " live Sun 16:22 UTC" for a quote newer than the last close; the time is shown because a weekend quote can be stale. */
function liveTag(asOf, liveAfter) {
  if (!(asOf >= liveAfter)) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', UTC_QUOTE_TIME).formatToParts(asOf).map((p) => [p.type, p.value]));
  return ` <span class="live" title="Latest quote, newer than the last close">live ${parts.weekday} ${parts.hour}:${parts.minute} UTC</span>`;
}

/**
 * The global table: one block per group, one row per instrument.
 * @param {Array} groups output of buildRoundup
 * @param {Map<string, number[]>} closesById year of closes by instrument id, oldest first
 * @param {Map<string, string>} [notes] a short note by instrument id, shown under its row
 * @param {number} [liveAfter] a row whose latest quote is at or after this time is labelled live, with the quote's time
 */
export function roundupTable(groups, closesById, notes = new Map(), liveAfter = Infinity) {
  const body = groups.map((g) => {
    const rows = g.rows.map((r) => {
      const closes = closesById.get(r.id) || [];
      const d = levelDecimals(r.level, r.kind);
      return `<tr><th scope="row">${escapeHtml(r.name)}${liveTag(r.asOf, liveAfter)}</th><td class="num">${fmt(r.level, d)}</td>${changeCell(r.day, r.kind, 'day')}${changeCell(r.month, r.kind, 'month')}${changeCell(r.year, r.kind, 'year')}<td class="viz">${sparkline(closes.slice(-30))}</td><td class="viz">${rangeBar(closes)}</td></tr>${notes.get(r.id) ? `<tr class="metric-note"><td colspan="7">${escapeHtml(notes.get(r.id))}</td></tr>` : ''}`;
    }).join('');
    return `<tbody><tr class="group"><th colspan="7" scope="colgroup">${escapeHtml(g.title)}</th></tr>${rows}</tbody>`;
  }).join('');
  return `<table class="roundup"><thead><tr><th scope="col">Market</th><th scope="col" class="num">Last close</th><th scope="col">1 day</th><th scope="col">1 month</th><th scope="col">1 year</th><th scope="col">30 days</th><th scope="col">52-week range</th></tr></thead>${body}</table>`;
}

/**
 * Several markets on one scale: each line is rebased to 100 at the start and labelled at its end, so no legend or
 * second axis is needed. Labels are spaced so they never overlap.
 * @param {Array<{ name: string, points: Array<{ t: number, close: number }> }>} series
 */
export function rebasedChart(series, { width = 720, height = 300, title = 'Rebased to 100' } = {}) {
  const usable = series.filter((s) => s.points?.length > 1);
  if (usable.length === 0) return '';
  const m = { l: 40, r: 132, t: 16, b: 28 };
  const rebased = usable.map((s) => ({ name: s.name, pts: s.points.map((p) => ({ t: p.t, v: (p.close / s.points[0].close) * 100 })) }));
  const t0 = Math.min(...rebased.map((s) => s.pts[0].t));
  const t1 = Math.max(...rebased.map((s) => last(s.pts).t));
  const values = rebased.flatMap((s) => s.pts.map((p) => p.v));
  const lo = Math.floor(Math.min(...values) / 5) * 5;
  const hi = Math.ceil(Math.max(...values) / 5) * 5;
  const x = (t) => m.l + ((t - t0) / (t1 - t0 || 1)) * (width - m.l - m.r);
  const y = (v) => m.t + (1 - (v - lo) / (hi - lo || 1)) * (height - m.t - m.b);
  const palette = [INK, '#1d6fb8', '#b7791f', '#7a3e9d', '#2f855a', '#c05621'];
  const grid = [lo, (lo + hi) / 2, hi, 100].filter((v, i, a) => a.indexOf(v) === i).map((v) => `<line x1="${m.l}" x2="${width - m.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${v === 100 ? 'var(--ink-3)' : 'var(--rule)'}" stroke-dasharray="${v === 100 ? '3 3' : '0'}"/><text x="${m.l - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="axis">${Math.round(v)}</text>`).join('');
  const lines = rebased.map((s, i) => `<path d="${s.pts.map((p, j) => `${j ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('')}" fill="none" stroke="${palette[i % palette.length]}" stroke-width="${i === 0 ? 2.2 : 1.6}" stroke-linejoin="round"/>`).join('');
  const ends = rebased.map((s, i) => ({ s, i, y: y(last(s.pts).v) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k += 1) ends[k].y = Math.max(ends[k].y, ends[k - 1].y + 14);
  const labels = ends.map(({ s, i, y: ly }) => `<text x="${width - m.r + 8}" y="${(ly + 4).toFixed(1)}" fill="${palette[i % palette.length]}" class="endlabel">${escapeHtml(s.name)} ${sign(last(s.pts).v - 100)}${fmt(Math.abs(last(s.pts).v - 100), 1)}%</text>`).join('');
  const months = [t0, t1].map((t, i) => `<text x="${x(t).toFixed(1)}" y="${height - 8}" text-anchor="${i ? 'end' : 'start'}" class="axis">${new Date(t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })}</text>`).join('');
  return `<figure class="chart"><figcaption>${escapeHtml(title)}</figcaption><svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeHtml(title)}">${grid}${lines}${labels}${months}</svg></figure>`;
}

/** One small tile: name, latest level, one-year change and the year as an area line on its own scale. */
export function miniTile({ name, level, kind, year, closes }) {
  if (!Array.isArray(closes) || closes.length < 2) return '';
  const w = 220;
  const h = 70;
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const x = (i) => (i / (closes.length - 1)) * w;
  const y = (v) => 6 + (1 - (v - lo) / (hi - lo || 1)) * (h - 12);
  const line = closes.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const color = direction(Number.isFinite(year) ? year : last(closes) - closes[0]);
  const change = Number.isFinite(year) ? (kind === 'yield' ? `${sign(year)}${fmt(Math.abs(year), 0)} bp` : `${sign(year)}${fmt(Math.abs(year), 1)}%`) : 'n/a';
  return `<div class="tile"><div class="tile-head"><span class="tile-name">${escapeHtml(name)}</span><span class="tile-chg" style="color:${color}">${change} <small>1Y</small></span></div><div class="tile-level">${fmt(level, levelDecimals(level, kind))}</div><svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${escapeHtml(name)} over one year"><path d="${line}L${w} ${h}L0 ${h}Z" fill="${color}" opacity="0.08"/><path d="${line}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="${x(closes.length - 1).toFixed(1)}" cy="${y(last(closes)).toFixed(1)}" r="2.6" fill="${color}"/></svg></div>`;
}

/** Styles for the starter body, scoped to .starter and built on the site's tokens (page chrome comes from site-page.js). */
export const STARTER_STYLES = `
.starter .live { color: var(--ink-3); font-size: .75em; font-weight: 400; white-space: nowrap; }
.starter{font-family:var(--sans)}
.starter h2{font:600 12px/1 var(--sans);letter-spacing:.1em;text-transform:uppercase;color:var(--ink-3);margin:2.2rem 0 .8rem;padding-bottom:.55rem;border-bottom:1px solid ${RULE}}
.starter .glance{display:grid;grid-template-columns:repeat(4,1fr);gap:.75rem;margin:0 0 .5rem}
.starter .kpi{border:1px solid ${RULE};border-radius:4px;padding:.65rem .8rem;background:var(--paper)}
.starter .kpi b{display:block;font:500 .75rem/1.3 var(--sans);color:var(--ink-3)}.starter .kpi span{font:500 1.25rem/1.35 "IBM Plex Mono",ui-monospace,monospace;font-variant-numeric:tabular-nums}.starter .kpi small{display:block;font:600 .75rem/1.4 var(--sans)}
.starter table.roundup{width:100%;border-collapse:collapse;font:.84rem/1.3 var(--sans);font-variant-numeric:tabular-nums}
.starter .roundup thead th{font-weight:600;font-size:.72rem;color:var(--ink-3);text-align:left;padding:.4rem .5rem;border-bottom:1.5px solid ${INK};white-space:nowrap}
.starter .roundup th.num,.starter .roundup td.num{text-align:right;font-family:"IBM Plex Mono",ui-monospace,monospace}.starter .roundup tbody th[scope=row]{font-weight:500;text-align:left;padding:.4rem .5rem;white-space:nowrap;border-bottom:1px solid var(--rule)}
.starter .roundup td{padding:.25rem .5rem;border-bottom:1px solid ${RULE}}.starter .roundup tr.group th{background:var(--sunk);font:600 .68rem/1 var(--sans);letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);text-align:left;padding:.45rem .5rem}
.starter .roundup tr.metric-note td{padding:0 .5rem .45rem;font:.76rem/1.4 var(--sans);color:var(--ink-3);border-bottom:1px solid ${RULE}}.starter .roundup tr:has(+ tr.metric-note) td,.starter .roundup tr:has(+ tr.metric-note) th{border-bottom:0}
.starter td.chg{text-align:right;font-weight:550;white-space:nowrap}.starter td.chg span{font-size:.55rem;vertical-align:1px}.starter td.na{color:var(--ink-3);text-align:right}.starter td.viz{padding:.1rem .5rem}.starter .spark,.starter .range{display:block}
.starter .tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:.85rem}.starter .tile{border:1px solid ${RULE};border-radius:4px;padding:.6rem .75rem .35rem;background:var(--paper)}
.starter .tile-head{display:flex;justify-content:space-between;font-size:.78rem}.starter .tile-name{font-weight:600}.starter .tile-chg{font-weight:600}.starter .tile-chg small{color:var(--ink-3);font-weight:500}.starter .tile-level{font:500 1.25rem/1.45 "IBM Plex Mono",ui-monospace,monospace}
.starter figure.chart{margin:0}.starter figcaption{font:600 .78rem/1 var(--sans);color:var(--ink-3);margin-bottom:.4rem}.starter .axis{font:11px var(--sans);fill:var(--ink-3)}.starter .endlabel{font:600 12px var(--sans)}
.starter .notes{font:.78rem/1.55 var(--sans);color:var(--ink-3);padding-left:1.1rem}.starter .notes li{margin-bottom:.25rem}
@media (max-width:720px){.starter .glance{grid-template-columns:repeat(2,1fr)}.starter .tiles{grid-template-columns:1fr 1fr}.starter .roundup td.viz,.starter .roundup thead th:nth-child(n+6){display:none}}
@media print{.starter .roundup,.starter .tile,.starter .kpi{break-inside:avoid}}
`;
