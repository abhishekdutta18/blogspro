/**
 * Charts for the pre-open layout, drawn on the server from the quote data (no chart library, no script):
 * - a sector heatmap: one tile per NSE sector, shaded by the size of its day move, with the signed % printed on
 *   the tile so colour is never the only cue;
 * - one rebased line chart: the Nifty 50 and the S&P 500 over the last month, both set to 100 at the start, so
 *   which market did better is readable at a glance. Both lines end on a printed value.
 * The index bars come from charts.js. Every label is escaped; values are numbers computed here.
 */
import { divergingBarChart, niceTicks } from './charts.js';
import { escapeHtml } from './edition-template.js';

const PCT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (v, digits = 2) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}%`;
const NON_EQUITY = new Set(['^INDIAVIX']);
const MAX_SHADE = 55; // percent of the tile colour at the largest move

/** NSE sector tiles, strongest first; '' when no sector has a day move. */
export function sectorHeatmap(quotes) {
  const tiles = quotes.filter((q) => q.ok && Number.isFinite(q.changePct)).sort((a, b) => b.changePct - a.changePct);
  if (!tiles.length) return '';
  const maxAbs = Math.max(...tiles.map((q) => Math.abs(q.changePct))) || 1;
  const cells = tiles.map((q) => {
    const dir = q.changePct > 0 ? 'var(--pos)' : q.changePct < 0 ? 'var(--neg)' : 'var(--axis)';
    const shade = Math.round(10 + (Math.abs(q.changePct) / maxAbs) * (MAX_SHADE - 10));
    return `<div class="heat" style="background:color-mix(in srgb, ${dir} ${shade}%, transparent)" title="${escapeHtml(q.name)}: ${signed(q.changePct)}">` +
      `<span class="heat-name">${escapeHtml(q.name)}</span><span class="heat-value">${signed(q.changePct)}</span></div>`;
  }).join('');
  return `<figure class="chart"><figcaption><strong>NSE sector heatmap</strong> <span>last session vs previous close</span></figcaption><div class="heatmap">${cells}</div></figure>`;
}

const W = 640;
const H = 230;
const PAD = { top: 12, right: 128, bottom: 26, left: 44 };
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Two or more series on one scale, each rebased to 100 at its first close. '' when fewer than two have data. */
export function rebasedLines(series, { title = 'One month, rebased to 100' } = {}) {
  const usable = series.filter((s) => s.points?.length > 1);
  if (usable.length < 2) return '';
  const rebased = usable.map((s) => ({ name: s.name, pts: s.points.map((p) => ({ t: p.t, v: (p.close / s.points[0].close) * 100 })) }));
  const t0 = Math.min(...rebased.map((s) => s.pts[0].t));
  const t1 = Math.max(...rebased.map((s) => s.pts[s.pts.length - 1].t));
  const values = rebased.flatMap((s) => s.pts.map((p) => p.v));
  const pad = (Math.max(...values) - Math.min(...values)) * 0.1 || 1;
  const [lo, hi] = [Math.min(...values, 100) - pad, Math.max(...values, 100) + pad];
  const x = (t) => PAD.left + ((t - t0) / (t1 - t0 || 1)) * (W - PAD.left - PAD.right);
  const y = (v) => PAD.top + (1 - (v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);
  const ticks = [...new Set([...niceTicks(lo, hi), 100])].filter((v) => v >= lo && v <= hi);
  const grid = ticks.map((v) => `<line class="grid${v === 100 ? ' base' : ''}" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/>` +
    `<text class="tick" x="${PAD.left - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${Math.round(v)}</text>`).join('');
  const lines = rebased.map((s, i) => `<path class="rline r${i}" d="${s.pts.map((p, j) => `${j ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('')}"/>`).join('');
  const ends = rebased.map((s, i) => ({ s, i, y: y(s.pts[s.pts.length - 1].v) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k += 1) ends[k].y = Math.max(ends[k].y, ends[k - 1].y + 15);
  const labels = ends.map(({ s, i, y: ly }) => `<text class="rlabel r${i}" x="${W - PAD.right + 8}" y="${(ly + 4).toFixed(1)}">${escapeHtml(s.name)} ${signed(s.pts[s.pts.length - 1].v - 100, 1)}</text>`).join('');
  const dates = `<text class="tick" x="${PAD.left}" y="${H - 6}">${DAY.format(t0)}</text><text class="tick" x="${W - PAD.right}" y="${H - 6}" text-anchor="end">${DAY.format(t1)}</text>`;
  const summary = rebased.map((s) => `${s.name} ${signed(s.pts[s.pts.length - 1].v - 100, 1)}`).join(', ');
  return `<figure class="chart"><figcaption><strong>${escapeHtml(title)}</strong></figcaption>` +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(`${title}: ${summary}`)}">${grid}${dates}${lines}${labels}</svg></figure>`;
}

const indexMoves = (markets) => markets
  .filter((g) => ['india', 'global'].includes(g.id)).flatMap((g) => g.quotes)
  .filter((q) => q.ok && !NON_EQUITY.has(q.symbol)).map((q) => ({ label: q.name, value: q.changePct }));

/** The charts above the tables: index bars and the sector heatmap side by side, then the rebased lines. */
export function preopenCharts(markets, histories, period) {
  const bars = divergingBarChart({ title: 'Equity indices', caption: period.caption, items: indexMoves(markets) });
  const heat = sectorHeatmap(markets.find((g) => g.id === 'sectors')?.quotes ?? []);
  const rebased = rebasedLines(histories.map((h) => ({ name: h.name, points: h.points })));
  const top = [bars, heat].filter(Boolean).join('');
  return [top && `<div class="charts two">${top}</div>`, rebased && `<div class="charts">${rebased}</div>`].filter(Boolean).join('');
}

export const PREOPEN_CHART_STYLES = `
.heatmap{display:grid;grid-template-columns:repeat(auto-fill,minmax(6.5rem,1fr));gap:.4rem}
.heat{border:1px solid var(--rule);border-radius:4px;padding:.5rem .6rem;display:flex;flex-direction:column;gap:.1rem}
.heat-name{font-size:.78rem;color:var(--ink-2)}.heat-value{font-size:1rem;font-weight:700;font-variant-numeric:tabular-nums;color:var(--ink)}
.chart .base{stroke:var(--ink-3);stroke-dasharray:3 3}.chart .rline{fill:none;stroke-width:2.2;stroke-linejoin:round}
.chart .rline.r0{stroke:var(--ink)}.chart .rline.r1{stroke:var(--pos);stroke-dasharray:6 3}
.due td{text-align:left}.due .why{display:block;margin-top:.15rem;font-size:.82rem;color:var(--ink-2);font-weight:400}
.chart .rlabel{font-size:12px;font-weight:600}.chart .rlabel.r0{fill:var(--ink)}.chart .rlabel.r1{fill:var(--pos)}`;
