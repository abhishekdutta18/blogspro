/**
 * The morning starter page: everything between the fetched histories and the finished HTML body. Shared by the
 * 08:00 IST edition (starter-edition.js) and the demo script, so what is judged is what is published.
 */
import { buildRoundup, ROUNDUP_INSTRUMENTS } from './morning-roundup.js';
import { describeMoves, metricNote } from './starter-facts.js';
import { buildReadings, WHY_IT_MATTERS } from './starter-reading.js';
import { renderStarterNote } from './starter-note.js';
import { findTells } from './humanize.js';
import { escapeHtml } from './edition-template.js';
import { STARTER_STYLES, roundupTable, rebasedChart, miniTile, changeCell } from './starter-visuals.js';

const YEAR_MS = 365 * 24 * 3_600_000;
const CHART_IDS = ['nifty', 'sp500', 'nikkei', 'ftse'];
const TILE_IDS = ['usdinr', 'brent', 'gold', 'us10y', 'dxy', 'copper'];
const KPI_IDS = ['nifty', 'sp500', 'us10y', 'brent'];

export const READING_STYLES = `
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
export const STARTER_PAGE_STYLES = STARTER_STYLES + READING_STYLES;

// The window starts at the close on or before the same date a year earlier, the base the table's 1-year change uses.
const lastYear = (pts) => {
  if (!pts.length) return pts;
  const cutoff = pts[pts.length - 1].t - YEAR_MS;
  const first = pts.findIndex((p) => p.t >= cutoff);
  return pts.slice(first > 0 ? first - 1 : Math.max(first, 0));
};

/**
 * The timestamp the page is dated by: the last point of the day most instruments end on. The latest point overall
 * is wrong at weekends, when currency pairs and a market that has just opened in Sydney end on Sunday night while
 * every equity index last closed on Friday. Ties go to the later day.
 */
export function commonLastClose(lastPointTimes) {
  const byDay = new Map();
  for (const t of lastPointTimes) {
    const day = new Date(t).toISOString().slice(0, 10);
    const entry = byDay.get(day) ?? { count: 0, t: 0 };
    byDay.set(day, { count: entry.count + 1, t: Math.max(entry.t, t) });
  }
  return [...byDay.entries()].sort(([dayA, a], [dayB, b]) => b.count - a.count || (dayB > dayA ? 1 : -1))[0][1].t;
}

const DAY_MS = 24 * 3_600_000;
const SYMBOLS_QUOTED_LIVE = new Set(ROUNDUP_INSTRUMENTS.filter((i) => i.group === 'currencies').map((i) => i.symbol));

/** Midnight ending the day most markets last closed on, or null when no history has points. */
export function commonCloseCutoff(histories) {
  const lastTimes = histories.filter((h) => h.points?.length).map((h) => h.points[h.points.length - 1].t);
  if (!lastTimes.length) return null;
  const closeDay = new Date(commonLastClose(lastTimes)).toISOString().slice(0, 10);
  return Date.parse(`${closeDay}T00:00:00Z`) + DAY_MS;
}

/**
 * Histories cut at the end of the common close day, so a session still in progress (Sydney on a Monday morning)
 * is not shown as a close. Currency pairs keep their latest quote: it is the number that matters before the
 * Indian open, and the table labels it live. Returns new objects; the input is left as it was.
 */
export function trimToCommonClose(histories) {
  const cutoff = commonCloseCutoff(histories);
  if (cutoff === null) return histories;
  return histories.map((h) => (h.points?.length && !SYMBOLS_QUOTED_LIVE.has(h.symbol) ? { ...h, points: h.points.filter((p) => p.t < cutoff) } : h));
}

const bp = (v) => (v === null ? 'n/a' : `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v)} bp`);

function yieldsTableHtml({ heading, note, periodLabel, rows }) {
  if (!rows.length) return '';
  const body = rows.map((m) => `<tr><td>${escapeHtml(m.name)}</td><td>${m.period}</td><td>${m.level.toFixed(2)}%</td><td>${bp(m.monthChange)}</td><td>${bp(m.yearChange)}</td></tr>`).join('');
  return `<h2>${heading}</h2>
<p class="lede-note">${note}</p>
<table class="roundup"><thead><tr><th>Country</th><th>${periodLabel}</th><th>Yield</th><th>1 month</th><th>1 year</th></tr></thead><tbody>${body}</tbody></table>`;
}

const monthlyTableHtml = (monthly) => yieldsTableHtml({
  heading: 'Other 10-year yields (monthly OECD data, not daily)',
  note: 'These countries publish no daily official feed here, so each row is a monthly average that arrives a month or two late. The month shown differs by row.',
  periodLabel: 'Month',
  rows: monthly.map((m) => ({ ...m, period: m.month })),
});

const aggregatorTableHtml = (aggregator) => yieldsTableHtml({
  heading: 'Emerging-market 10-year yields (aggregator, latest close)',
  note: 'No official machine-readable feed exists for these countries, so the yields come from worldgovernmentbonds.com, a third-party aggregator. Treat them as indicative.',
  periodLabel: 'As of',
  rows: aggregator.map((m) => ({ ...m, period: m.date })),
});

/** Throws when any deterministic sentence carries a style tell: those are bugs in the templates, not data. */
function assertNoTells(sentences, label) {
  const tells = sentences.flatMap((s) => findTells(s));
  if (tells.length) throw new Error(`${label} carry style tells: ${JSON.stringify(tells)}`);
}

/**
 * @param {{ histories: object[], monthly?: object[], aggregator?: object[], headlines?: object[], writeNote?: Function }} input
 * `writeNote({ groups, readings })` returns the writer's checked note, or null; without a note the page keeps the
 * data-only "What moved" sentences.
 * Returns the page body, the table's rows, and the newest close's date label.
 */
export async function buildStarterPage({ histories: rawHistories, monthly = [], aggregator = [], headlines = [], writeNote = async () => null }) {
  const histories = trimToCommonClose(rawHistories);
  const liveAfter = commonCloseCutoff(rawHistories);
  const groups = buildRoundup(histories);
  const rows = groups.flatMap((g) => g.rows);
  const row = (id) => rows.find((r) => r.id === id);
  const byId = new Map(ROUNDUP_INSTRUMENTS.map((i) => [i.id, histories.find((h) => h.symbol === i.symbol)?.points ?? []]));
  const closesById = new Map([...byId].map(([id, pts]) => [id, lastYear(pts).map((p) => p.close)]));

  const facts = describeMoves(groups, closesById);
  const notes = new Map(rows.map((r) => [r.id, metricNote(r, closesById.get(r.id))]));
  const readings = buildReadings(groups, closesById);
  assertNoTells([...notes.values()], 'Notes');
  assertNoTells(readings.flatMap((r) => [r.observation, r.inference]), 'Readings');
  assertNoTells(facts, 'Fact sentences');

  const latest = commonLastClose([...byId.values()].filter((p) => p.length).map((p) => p[p.length - 1].t));
  const dateLabel = new Date(latest).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const kpi = KPI_IDS.map(row).filter(Boolean).map((r) => {
    const cell = changeCell(r.day, r.kind, 'day').replace(/^<td class="chg"[^>]*style="[^"]*color:([^;"]+)[^"]*">/, '<small style="color:$1">').replace('</td>', '</small>');
    const label = r.id === 'us10y' ? 'US 10-year yield' : r.name;
    const digits = r.kind === 'yield' ? 3 : 2;
    return `<div class="kpi"><b>${escapeHtml(label)}</b><span>${r.level.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}</span>${cell}</div>`;
  }).join('');
  const chart = rebasedChart(CHART_IDS.map((id) => ({ name: row(id)?.name ?? id, points: lastYear(byId.get(id)) })), { title: 'Equity benchmarks over twelve months, rebased to 100' });
  const tiles = TILE_IDS.map(row).filter(Boolean)
    .map((r) => miniTile({ name: r.name, level: r.level, kind: r.kind, year: r.year, closes: closesById.get(r.id) })).join('');
  const note = await writeNote({ groups, readings });
  const noteHtml = note ? renderStarterNote(note, headlines) : '';

  const body = `<div class="starter">
<div class="glance">${kpi}</div>
${noteHtml || `<h2>What moved</h2>
${facts.map((s) => `<p>${escapeHtml(s)}</p>`).join('\n')}`}
<h2>Reading the data</h2>
<p class="lede-note">Each reading pairs what the numbers show with what such a pattern usually means. Neither names a cause for today's moves: that needs a headline, and none is used here.</p>
${readings.map((r) => `<div class="reading"><h3>${escapeHtml(r.heading)}</h3><p>${escapeHtml(r.observation)}</p><p class="why"><b>Usual reading.</b> ${escapeHtml(r.inference)}</p></div>`).join('\n')}
<h2>Global markets</h2>
${roundupTable(groups, closesById, notes, liveAfter)}
${aggregatorTableHtml(aggregator)}
${monthlyTableHtml(monthly)}
<h2>Twelve months in four equity markets</h2>
${chart}
<h2>Rates, currencies and commodities over a year</h2>
<div class="tiles">${tiles}</div>
<h2>Why these markets matter</h2>
<dl class="whys">${rows.filter((r) => WHY_IT_MATTERS[r.id]).map((r) => `<dt>${escapeHtml(r.name)}</dt><dd>${escapeHtml(WHY_IT_MATTERS[r.id])}</dd>`).join('')}</dl>
<h2>Notes</h2>
<ul class="notes"><li>Changes are computed from daily closes. A month is measured against the close on or before the same date a month earlier, a year likewise.</li><li>Yield changes are in basis points (bp); all other changes are percentages.</li><li>Markets close at different times, so the latest close is not simultaneous across rows.</li><li>The 52-week range bar marks where the latest close sits between the year's lowest and highest close.</li></ul>
</div>`;
  return { body, groups, dateLabel, facts, note };
}
