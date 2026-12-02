/**
 * Daily desk page — the 05:30 IST daily strategy report laid out as a pre-open desk note: the call first,
 * then levels, positioning, trade ideas and the day's calendar, with the overnight recap at the end.
 * Every value is escaped (model and feed text is untrusted). The levels table is computed from price
 * history in daily-desk.js, never written by the model.
 */

import { PERIODS } from './market-data.js';
import { lineChart } from './charts.js';
import {
  boardDetails, bullets, escapeHtml, internalsTable, marketCharts, marketTables, paragraphs, section, storyItem, whatHappened,
} from './edition-template.js';
import { keyLevels } from './daily-desk.js';

const LEVEL = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CALL_ORDER = Object.freeze({ overweight: 0, neutral: 1, underweight: 2 });
const STORY_LIMIT = 8;

const signedPct = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${LEVEL.format(Math.abs(v))}%`;
const dirClass = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');

/**
 * The headline call: the desk section's own short call, else the first thesis paragraph.
 * `usedThesis` says whether that paragraph was used here, so Positioning does not repeat it.
 */
function headlineCall(text, desk) {
  if (desk?.call) return { call: desk.call, usedThesis: false };
  const first = text?.view?.thesis?.[0];
  return first ? { call: first, usedThesis: true } : { call: '', usedThesis: false };
}

function callSection(call, board) {
  const consensus = board?.consensus;
  if (!consensus && !call) return '';
  const badge = consensus
    ? `<p class="stance"><span class="badge">${escapeHtml(consensus.stance)}</span> Analyst board ${escapeHtml(consensus.agreement)} (${consensus.voters} of 3 views)</p>`
    : '';
  return section('The call', `<div class="desk-call">${badge}${call ? `<p class="call-text">${escapeHtml(call)}</p>` : ''}</div>`);
}

function levelsSection(histories) {
  const rows = keyLevels(histories);
  if (rows.length === 0) return '';
  const body = rows.map((r) => `<tr><th scope="row">${escapeHtml(r.name)}</th><td>${LEVEL.format(r.last)}</td>` +
    `<td>${LEVEL.format(r.high)}</td><td>${LEVEL.format(r.low)}</td><td>${LEVEL.format(r.average)}</td>` +
    `<td class="${dirClass(r.vsAverage)}">${signedPct(r.vsAverage)}</td></tr>`).join('');
  const table = `<table class="quotes levels"><caption>From the last month of daily closes</caption>` +
    '<thead><tr><th scope="col">Index</th><th scope="col">Last close</th><th scope="col">1M high</th><th scope="col">1M low</th>' +
    `<th scope="col">20-session avg</th><th scope="col">vs avg</th></tr></thead><tbody>${body}</tbody></table>`;
  const charts = histories.map((h) => lineChart({ title: h.name, points: h.points })).filter(Boolean).join('');
  return section('Key levels', `${table}${charts ? `<div class="charts two">${charts}</div>` : ''}`);
}

function positioningSection(view, usedThesis) {
  if (!view) return '';
  const sorted = [...(view.sectors || [])].sort((a, b) => CALL_ORDER[a.call] - CALL_ORDER[b.call]);
  const rows = sorted.map((s) => `<tr><th scope="row">${escapeHtml(s.name)}</th><td><span class="call ${escapeHtml(s.call)}">${escapeHtml(s.call)}</span></td><td>${escapeHtml(s.reason)}</td></tr>`).join('');
  const table = rows ? `<table class="calls"><thead><tr><th scope="col">Sector</th><th scope="col">Call</th><th scope="col">Why</th></tr></thead><tbody>${rows}</tbody></table>` : '';
  const why = (view.thesis || []).slice(usedThesis ? 1 : 0);
  const reasoning = why.length ? `<h3 class="sub">Why</h3>${paragraphs(why)}` : '';
  return section('Positioning', `${table}${reasoning}`);
}

function ideasSection(desk) {
  if (!desk?.ideas?.length) return '';
  const items = desk.ideas.map((i, n) => `<li class="idea"><h3><span class="idea-n">${n + 1}</span> ${escapeHtml(i.title)}</h3>` +
    `<p>${escapeHtml(i.thesis)}</p><p class="invalid"><strong>Invalidated if</strong> ${escapeHtml(i.invalidation)}</p></li>`).join('');
  return section('Trade ideas', `<ol class="ideas">${items}</ol>`);
}

function calendarSection(desk, view) {
  if (desk?.calendar?.length) {
    const rows = desk.calendar.map((e) => `<tr><th scope="row">${escapeHtml(e.when)}</th><td><strong>${escapeHtml(e.event)}</strong>` +
      `${e.why ? `<br><span class="why">${escapeHtml(e.why)}</span>` : ''}</td></tr>`).join('');
    return section("Today's calendar", `<table class="calendar"><tbody>${rows}</tbody></table>`);
  }
  return section("Today's calendar", bullets(view?.watch));
}

function recapSection(markets, text, period, internals) {
  const data = `${marketCharts(markets, [], period)}${marketTables(markets, period)}${internalsTable(internals)}`;
  return section('Overnight recap', `${data}${whatHappened(text)}`);
}

/** The daily report body (everything below the header); also stored as the report's content. */
export function renderDeskBody({ markets, headlines, text, board, histories = [], desk = null, period = PERIODS.session, internals = null }) {
  const stories = text?.news?.length ? text.news : (headlines || []).slice(0, STORY_LIMIT);
  const view = text?.view || null;
  const { call, usedThesis } = headlineCall(text, desk);
  return [
    text ? '' : '<p class="note">Commentary is unavailable for this report; prices and headlines are live.</p>',
    callSection(call, board),
    levelsSection(histories),
    positioningSection(view, usedThesis),
    ideasSection(desk),
    calendarSection(desk, view),
    section('Risks to the call', paragraphs(view?.risks)),
    recapSection(markets, text, period, internals),
    section('News that matters', stories.length ? `<ol class="stories">${stories.map(storyItem).join('')}</ol>` : ''),
    boardDetails(board),
  ].filter(Boolean).join('\n');
}

/** Extra page styles for the desk layout, added to the edition page's own. */
export const DESK_STYLES = `
.desk-call{padding:1rem 1.25rem;border:2px solid var(--ink);border-radius:4px}.desk-call .stance{margin:0 0 .5rem}
.call-text{margin:0;font-family:Georgia,"Times New Roman",serif;font-size:1.2rem;line-height:1.45}
.levels caption{font-weight:400;font-size:.8rem;color:var(--ink-3)}
.ideas{list-style:none;padding:0;margin:0}.idea{padding:1rem 0;border-bottom:1px solid var(--rule)}.idea p{margin:.4rem 0 0}
.idea-n{display:inline-block;min-width:1.6rem;height:1.6rem;border-radius:50%;background:var(--accent);color:var(--bg);text-align:center;font:700 .85rem/1.6rem -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin-right:.35rem}
.invalid{font-size:.92rem;color:var(--ink-2)}.invalid strong{color:var(--neg)}
.calendar{width:100%;border-collapse:collapse;font-size:.95rem}.calendar th,.calendar td{padding:.55rem .5rem;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top}
.calendar th{white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--accent);width:6.5rem}.why{color:var(--ink-2);font-size:.9rem}
@media (max-width:30rem){.levels th:nth-child(3),.levels td:nth-child(3),.levels th:nth-child(4),.levels td:nth-child(4){display:none}}
@media print{.desk-call,.idea,.calendar tr{break-inside:avoid}}`;
