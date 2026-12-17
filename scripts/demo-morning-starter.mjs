/**
 * Renders the morning starter from live Yahoo closes into one HTML file, so the layout can be judged on real
 * numbers before it is wired into the 08:00 IST edition. Usage: node scripts/demo-morning-starter.mjs <out.html>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fetchHistories } from './lib/market-edition/market-data.js';
import { fetchGovernmentYields } from './lib/market-edition/government-yields.js';
import { fetchMonthlyYields } from './lib/market-edition/monthly-yields.js';
import { ROUNDUP_INSTRUMENTS, buildRoundup } from './lib/market-edition/morning-roundup.js';
import { describeMoves, metricNote } from './lib/market-edition/starter-facts.js';
import { buildReadings, WHY_IT_MATTERS } from './lib/market-edition/starter-reading.js';
import { writeStarter } from './lib/market-edition/starter-writer.js';
import { roundupToText, renderStarterNote } from './lib/market-edition/starter-note.js';
import { fetchHeadlines } from './lib/market-edition/news-feed.js';
import { findTells } from './lib/market-edition/humanize.js';
import { escapeHtml } from './lib/market-edition/edition-template.js';
import { renderSitePage } from './lib/market-edition/site-page.js';
import { STARTER_STYLES, roundupTable, rebasedChart, miniTile, changeCell } from './lib/market-edition/starter-visuals.js';

const READING_STYLES = `
.starter .reading { border-top: 1px solid var(--rule); padding: 14px 0 6px; }
.starter .reading h3 { margin: 0 0 6px; font-size: 1rem; }
.starter .reading p { margin: 0 0 8px; }
.starter .reading .why { color: var(--ink-3); }
.starter .cite { color: var(--ink-3); font-size: .85em; }
.starter .lede-note { color: var(--ink-3); font-size: .92rem; }
.starter .whys { display: grid; grid-template-columns: max-content 1fr; gap: 6px 18px; font-size: .92rem; }
.starter .whys dt { font-weight: 600; }
.starter .whys dd { margin: 0; color: var(--ink-3); }
`;
const args = process.argv.slice(2);
const wantNote = args.includes('--write');
const out = path.resolve(args.find((a) => !a.startsWith('--')) || 'morning-starter-demo.html');
const yahooInstruments = ROUNDUP_INSTRUMENTS.filter((i) => !i.symbol.startsWith('GOV:'));
const histories = [
  ...(await fetchHistories({ instruments: yahooInstruments, range: '2y' })),
  ...(await fetchGovernmentYields({ onError: (e) => console.warn(`yield feed skipped: ${e.message}`) })),
];
const groups = buildRoundup(histories);
const monthly = await fetchMonthlyYields({ onError: (e) => console.warn(`monthly yield skipped: ${e.message}`) });
const bp = (v) => (v === null ? 'n/a' : `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v)} bp`);
const monthlyTable = monthly.length ? `<h2>Other 10-year yields (monthly OECD data, not daily)</h2>
<p class="lede-note">These countries publish no daily official feed here, so each row is a monthly average that arrives a month or two late. The month shown differs by row.</p>
<table class="roundup"><thead><tr><th>Country</th><th>Month</th><th>Yield</th><th>1 month</th><th>1 year</th></tr></thead><tbody>${monthly.map((m) => `<tr><td>${escapeHtml(m.name)}</td><td>${m.month}</td><td>${m.level.toFixed(2)}%</td><td>${bp(m.monthChange)}</td><td>${bp(m.yearChange)}</td></tr>`).join('')}</tbody></table>` : '';
const byId = new Map(ROUNDUP_INSTRUMENTS.map((i) => [i.id, histories.find((h) => h.symbol === i.symbol)?.points ?? []]));
// Two years are fetched so a one-year change always has a close to compare with; the 52-week range and the
// charts use only the last twelve months.
const YEAR_MS = 365 * 24 * 3_600_000;
// The window starts at the close on or before the same date a year earlier, the base the table's 1-year change uses.
const lastYear = (pts) => {
  if (!pts.length) return pts;
  const cutoff = pts[pts.length - 1].t - YEAR_MS;
  const first = pts.findIndex((p) => p.t >= cutoff);
  return pts.slice(first > 0 ? first - 1 : Math.max(first, 0));
};
const closesById = new Map([...byId].map(([id, pts]) => [id, lastYear(pts).map((p) => p.close)]));
const row = (id) => groups.flatMap((g) => g.rows).find((r) => r.id === id);

const facts = describeMoves(groups, closesById);
const notes = new Map(groups.flatMap((g) => g.rows).map((r) => [r.id, metricNote(r, closesById.get(r.id))]));
const noteTells = [...notes.values()].flatMap((n) => findTells(n));
if (noteTells.length) throw new Error(`Notes carry style tells: ${JSON.stringify(noteTells)}`);
const readings = buildReadings(groups, closesById);
const readingTells = readings.flatMap((r) => [...findTells(r.observation), ...findTells(r.inference)]);
if (readingTells.length) throw new Error(`Readings carry style tells: ${JSON.stringify(readingTells)}`);
const tells = facts.flatMap((s) => findTells(s));
if (tells.length) throw new Error(`Fact sentences carry style tells: ${JSON.stringify(tells)}`);

// The writer stage needs a model key (set on the pipeline host); without one, or on any failure, the page keeps the
// data-only sentences above.
let noteHtml = '';
if (wantNote) {
  const { askAI } = await import('./lib/ai-service.js');
  const headlines = await fetchHeadlines().catch(() => []);
  const note = await writeStarter({
    askAI, env: process.env, dateLabel: 'the last close', dataText: roundupToText(groups), readings, headlines,
  }).catch((e) => { console.warn(`writer stage failed: ${e.message}`); return null; });
  if (note) {
    noteHtml = renderStarterNote(note, headlines);
    console.log(`Writer stage: ${note.sections.length} sections, ${note.dropped.length} paragraphs dropped`);
  } else console.warn('Writer stage produced nothing publishable; keeping the data-only sentences');
}

const latest = Math.max(...[...byId.values()].filter((p) => p.length).map((p) => p[p.length - 1].t));
const date = new Date(latest).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const kpi = ['nifty', 'sp500', 'us10y', 'brent'].map(row).filter(Boolean).map((r) => {
  const cell = changeCell(r.day, r.kind, 'day').replace(/^<td class="chg"[^>]*style="[^"]*color:([^;"]+)[^"]*">/, '<small style="color:$1">').replace('</td>', '</small>');
  const label = r.id === 'us10y' ? 'US 10-year yield' : r.name;
  const digits = r.kind === 'yield' ? 3 : 2;
  return `<div class="kpi"><b>${escapeHtml(label)}</b><span>${r.level.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}</span>${cell}</div>`;
}).join('');

const chartIds = ['nifty', 'sp500', 'nikkei', 'ftse'];
const chart = rebasedChart(chartIds.map((id) => ({ name: row(id)?.name ?? id, points: lastYear(byId.get(id)) })), { title: 'Equity benchmarks over twelve months, rebased to 100' });
const tiles = ['usdinr', 'brent', 'gold', 'us10y', 'dxy', 'copper'].map(row).filter(Boolean)
  .map((r) => miniTile({ name: r.name, level: r.level, kind: r.kind, year: r.year, closes: closesById.get(r.id) })).join('');

const body = `<div class="starter">
<div class="glance">${kpi}</div>
${noteHtml || `<h2>What moved</h2>
${facts.map((s) => `<p>${escapeHtml(s)}</p>`).join('\n')}`}
<h2>Reading the data</h2>
<p class="lede-note">Each reading pairs what the numbers show with what such a pattern usually means. Neither names a cause for today's moves: that needs a headline, and none is used here.</p>
${readings.map((r) => `<div class="reading"><h3>${escapeHtml(r.heading)}</h3><p>${escapeHtml(r.observation)}</p><p class="why"><b>Usual reading.</b> ${escapeHtml(r.inference)}</p></div>`).join('\n')}
<h2>Global markets</h2>
${roundupTable(groups, closesById, notes)}
${monthlyTable}
<h2>Twelve months in four equity markets</h2>
${chart}
<h2>Rates, currencies and commodities over a year</h2>
<div class="tiles">${tiles}</div>
<h2>Why these markets matter</h2>
<dl class="whys">${groups.flatMap((g) => g.rows).filter((r) => WHY_IT_MATTERS[r.id]).map((r) => `<dt>${escapeHtml(r.name)}</dt><dd>${escapeHtml(WHY_IT_MATTERS[r.id])}</dd>`).join('')}</dl>
<h2>Notes</h2>
<ul class="notes"><li>Changes are computed from daily closes. A month is measured against the close on or before the same date a month earlier, a year likewise.</li><li>Yield changes are in basis points (bp); all other changes are percentages.</li><li>Markets close at different times, so the latest close is not simultaneous across rows.</li><li>The 52-week range bar marks where the latest close sits between the year's lowest and highest close.</li></ul>
</div>`;
const html = renderSitePage({
  edition: { label: 'Morning starter' },
  title: 'Global markets at the last close',
  summary: 'Where each market closed, and how far it has moved over a day, a month and a year.',
  timeLabel: date,
  body,
  extraStyles: STARTER_STYLES + READING_STYLES,
});
fs.writeFileSync(out, html);
console.log(`Wrote ${out} (${html.length} bytes), ${groups.flatMap((g) => g.rows).length} instruments, latest close ${date}`);
