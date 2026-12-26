/**
 * Daily desk page — the 05:30 IST daily strategy report as a dashboard brief: the call, market tiles,
 * one-month range bars, a sector map, idea cards, a calendar timeline and headlines.
 * Every visual is plain HTML/CSS or a small inline SVG drawn from quote and history data (never model text),
 * so it renders the same on phones and in the PDF. Every value is escaped: model and feed text is untrusted.
 * Colour is never the only cue: moves carry a sign and an arrow, sector calls carry a word.
 */

import { PERIODS, moveText, quotesBySymbol } from './market-data.js';
import { boardDetails, escapeHtml, section } from './edition-template.js';
import { internalsRows, internalsSessionLabel } from './nse-internals.js';
import { flowsRows, flowsDateLabel } from './fpi-flows.js';
import { DESK_MOMENTS, keyLevels } from './daily-desk.js';

const NUM = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CALL_ORDER = Object.freeze({ overweight: 0, neutral: 1, underweight: 2 });
const CALL_SHORT = Object.freeze({ overweight: 'OW', neutral: 'N', underweight: 'UW' });
const STANCE_TONE = Object.freeze({ bullish: 'pos', constructive: 'pos', neutral: 'flat', cautious: 'neg', bearish: 'neg' });
const HEADLINE_FALLBACK = 5;
/** Tiles in reading order. Only equity indices are tinted by direction: "up" is not good or bad for VIX, FX, yields or commodities. */
const TILES = Object.freeze([
  ['^NSEI', true], ['^BSESN', true], ['^NSEBANK', true], ['^CNXIT', true], ['^INDIAVIX', false],
  ['^GSPC', true], ['^IXIC', true], ['^N225', true], ['^HSI', true],
  ['USDINR=X', false], ['^TNX', false], ['BZ=F', false], ['GC=F', false],
]);
/** A move this size (in %) gets the strongest tint; smaller moves scale down from it. */
const FULL_TINT_PCT = 2;
const MAX_TINT = 34;
const MIN_TINT = 6;
const SPARK = Object.freeze({ w: 96, h: 28 });

const sign = (v) => (v > 0 ? '+' : v < 0 ? '−' : '');
const signedPct = (v) => `${sign(v)}${NUM.format(Math.abs(v))}%`;
const dir = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : 'flat');
const arrow = (v) => (v > 0 ? '▲' : v < 0 ? '▼' : '■');
const clampPct = (v) => Math.min(100, Math.max(0, v));


function tint(pct) {
  return Math.round(MIN_TINT + Math.min(Math.abs(pct) / FULL_TINT_PCT, 1) * (MAX_TINT - MIN_TINT));
}

// ── The call ─────────────────────────────────────────────────────────────────────────────

function agreementDots(consensus) {
  const voters = Number(consensus?.voters) || 0;
  const dots = [0, 1, 2].map((i) => `<span class="dot${i < voters ? ' on' : ''}"></span>`).join('');
  return `<span class="dots" role="img" aria-label="${voters} of 3 analyst views">${dots}</span>`;
}

function callHero(desk, board) {
  const consensus = board?.consensus;
  if (!consensus && !desk?.call) return '';
  const tone = STANCE_TONE[consensus?.stance] || 'flat';
  const stance = consensus
    ? `<div class="hero-stance"><span class="stance-pill ${tone}">${escapeHtml(consensus.stance)}</span>${agreementDots(consensus)}` +
      `<span class="hero-meta">Analyst board ${escapeHtml(consensus.agreement)}</span></div>`
    : '';
  const call = desk?.call ? `<p class="hero-call">${escapeHtml(desk.call)}</p>` : '';
  return `<section class="hero ${tone}" aria-label="The call">${stance}${call}</section>`;
}

// ── Markets: recap and tiles ─────────────────────────────────────────────────────────────

function tile(q, tinted) {
  const pct = Number.isFinite(q.changePct) ? q.changePct : null;
  const tone = pct === null ? 'flat' : dir(pct);
  const style = tinted && pct !== null && pct !== 0 ? ` style="--tint:${tint(pct)}%"` : '';
  const move = pct === null ? '<span class="tile-move">—</span>'
    : `<span class="tile-move ${tinted ? tone : ''}"><span aria-hidden="true">${arrow(pct)}</span> ${moveText(q)?.replace('-', '−')}</span>`;
  return `<div class="tile${tinted ? ` tinted ${tone}` : ''}"${style}><span class="tile-name">${escapeHtml(q.name)}</span>` +
    `<span class="tile-price">${NUM.format(q.price)}</span>${move}</div>`;
}

function marketsSection(markets, desk, period, moment) {
  const quotes = quotesBySymbol(markets);
  const tiles = TILES.filter(([symbol]) => quotes.has(symbol)).map(([symbol, tinted]) => tile(quotes.get(symbol), tinted)).join('');
  const recap = desk?.recap?.length ? `<ul class="recap">${desk.recap.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>` : '';
  if (!tiles && !recap) return '';
  const grid = tiles ? `<div class="tiles" aria-label="Market moves, ${escapeHtml(period.caption)}">${tiles}</div><p class="fine">Moves: ${escapeHtml(period.caption)}.${moment.note}</p>` : '';
  return section(moment.heading, `${recap}${grid}`);
}

// ── NSE internals: breadth bar and stat chips ────────────────────────────────────────────

function breadthBar(breadth) {
  const total = breadth.advances + breadth.declines + breadth.unchanged;
  if (!(total > 0)) return '';
  const share = (n) => ((n / total) * 100).toFixed(1);
  const ratio = breadth.declines > 0 ? ` · A/D ${(breadth.advances / breadth.declines).toFixed(2)}` : '';
  const label = `${breadth.advances} advances, ${breadth.declines} declines, ${breadth.unchanged} unchanged`;
  return `<div class="breadth"><div class="breadth-bar" role="img" aria-label="${label}">` +
    `<span class="adv" style="width:${share(breadth.advances)}%"></span><span class="unch" style="width:${share(breadth.unchanged)}%"></span>` +
    `<span class="dec" style="width:${share(breadth.declines)}%"></span></div>` +
    `<div class="breadth-key"><span class="pos">▲ ${breadth.advances} advances</span><span>${breadth.unchanged} unchanged${ratio}</span>` +
    `<span class="neg">▼ ${breadth.declines} declines</span></div></div>`;
}

function internalsSection(internals) {
  if (!internals) return '';
  const bar = internals.breadth ? breadthBar(internals.breadth) : '';
  // Breadth is drawn as the bar; every other internal is a chip with the shared label and value text.
  const chips = internalsRows(internals).filter(([label]) => !/advance|decline|breadth/i.test(label))
    .map(([label, value]) => `<div class="chip"><span class="chip-label">${escapeHtml(label)}</span><span class="chip-value">${escapeHtml(value)}</span></div>`).join('');
  if (!bar && !chips) return '';
  return section('NSE internals', `${bar}${chips ? `<div class="chips">${chips}</div>` : ''}<p class="fine">Figures for the ${escapeHtml(internalsSessionLabel(internals))}.</p>`);
}

// ── FPI flows: NSDL's net investment and futures trading as stat chips ───────────────────

function flowsSection(fpi) {
  const chips = flowsRows(fpi)
    .map(([label, value]) => `<div class="chip"><span class="chip-label">${escapeHtml(label)}</span><span class="chip-value">${escapeHtml(value)}</span></div>`).join('');
  if (!chips) return '';
  // NSDL compiles custodian-confirmed trades up to the previous session, so the date is NSDL's, not today's.
  return section('FPI flows', `<div class="chips">${chips}</div><p class="fine">${escapeHtml(flowsDateLabel(fpi))}; custodian-confirmed trades up to the previous session.</p>`);
}

// ── Key levels: one-month range bars with a sparkline ────────────────────────────────────

function sparkline(closes) {
  const min = Math.min(...closes);
  const span = Math.max(...closes) - min || 1;
  const step = SPARK.w / (closes.length - 1);
  const points = closes.map((c, i) => `${(i * step).toFixed(1)},${(SPARK.h - ((c - min) / span) * SPARK.h).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${SPARK.w} ${SPARK.h}" aria-hidden="true"><polyline points="${points}"/></svg>`;
}

function levelRow(r) {
  const span = r.high - r.low;
  const at = (v) => (span > 0 ? clampPct(((v - r.low) / span) * 100) : 50).toFixed(1);
  const label = `${r.name}: last close ${NUM.format(r.last)}, one-month range ${NUM.format(r.low)} to ${NUM.format(r.high)}, ` +
    `20-session average ${NUM.format(r.average)}`;
  return `<div class="lvl">
    <div class="lvl-head"><strong>${escapeHtml(r.name)}</strong>${sparkline(r.closes)}
      <span class="lvl-last">${NUM.format(r.last)} <span class="${dir(r.vsAverage)}">${signedPct(r.vsAverage)} vs 20-session avg</span></span></div>
    <div class="range" role="img" aria-label="${escapeHtml(label)}">
      <span class="avg" style="left:${at(r.average)}%"></span><span class="last ${dir(r.vsAverage)}" style="left:${at(r.last)}%"></span></div>
    <div class="range-ends"><span>1M low ${NUM.format(r.low)}</span><span class="avg-key">┃ 20-session avg ${NUM.format(r.average)}</span><span>1M high ${NUM.format(r.high)}</span></div>
  </div>`;
}

function levelsSection(histories, markets) {
  const rows = keyLevels(histories, quotesBySymbol(markets));
  return rows.length ? section('Key levels', `<div class="levels">${rows.map(levelRow).join('')}</div>`) : '';
}

// ── Sector map: every NSE sector's move, with the house call on top ──────────────────────

function sectorTile(q, call) {
  // A sector without a change is untinted and shows a dash: it is not an unchanged sector.
  const known = Number.isFinite(q.changePct);
  const pct = known ? q.changePct : 0;
  const badge = call ? `<span class="call-pill ${escapeHtml(call)}" title="${escapeHtml(call)}">${CALL_SHORT[call]}</span>` : '';
  const move = known ? `<span aria-hidden="true">${arrow(pct)}</span> ${signedPct(pct)}` : '—';
  return `<div class="tile tinted ${dir(pct)}" style="--tint:${tint(pct)}%"><span class="tile-name">${escapeHtml(q.name)} ${badge}</span>` +
    `<span class="tile-move ${dir(pct)}">${move}</span></div>`;
}

function sectorSection(markets, desk) {
  const calls = new Map((desk?.sectors || []).map((s) => [s.name, s.call]));
  const quotes = (markets || []).find((g) => g.id === 'sectors')?.quotes.filter((q) => q.ok) || [];
  const byMove = [...quotes].sort((a, b) => (b.changePct || 0) - (a.changePct || 0));
  const map = byMove.length ? `<div class="tiles sectors">${byMove.map((q) => sectorTile(q, calls.get(q.name))).join('')}</div>` : '';
  const sorted = [...(desk?.sectors || [])].sort((a, b) => CALL_ORDER[a.call] - CALL_ORDER[b.call]);
  const list = sorted.length
    ? `<ul class="positions">${sorted.map((s) => `<li><span class="call-pill ${escapeHtml(s.call)}">${escapeHtml(s.call)}</span>` +
      `<strong>${escapeHtml(s.name)}</strong> ${escapeHtml(s.reason)}</li>`).join('')}</ul>`
    : '';
  return map || list ? section('Sector map', `${map}${list}`) : '';
}

// ── Ideas, calendar, headlines ──────────────────────────────────────────────────────────

function ideasSection(desk) {
  if (!desk?.ideas?.length) return '';
  const cards = desk.ideas.map((i, n) => `<li class="idea"><span class="idea-n">${n + 1}</span><h3>${escapeHtml(i.title)}</h3>` +
    `<p>${escapeHtml(i.thesis)}</p><p class="invalid"><span aria-hidden="true">✕</span> <strong>Invalidated if</strong> ${escapeHtml(i.invalidation)}</p></li>`).join('');
  return section('Trade ideas', `<ol class="ideas">${cards}</ol>`);
}

function calendarSection(desk) {
  if (!desk?.calendar?.length) return '';
  const items = desk.calendar.map((e) => `<li><span class="when${/IST$/.test(e.when) ? '' : ' soft'}">${escapeHtml(e.when)}</span>` +
    `<div><strong>${escapeHtml(e.event)}</strong>${e.why ? `<p>${escapeHtml(e.why)}</p>` : ''}</div></li>`).join('');
  return section('Calendar', `<ol class="timeline">${items}</ol>`);
}

function headlineItem(story) {
  const title = /^https?:\/\//i.test(story.link || '')
    ? `<a href="${escapeHtml(story.link)}" rel="noopener nofollow" target="_blank">${escapeHtml(story.title)}</a>`
    : escapeHtml(story.title);
  return `<li><span class="head-title">${title}</span> <span class="source">${escapeHtml(story.source)}</span>` +
    `${story.why ? `<p>${escapeHtml(story.why)}</p>` : ''}</li>`;
}

function headlinesSection(desk, headlines) {
  const stories = desk?.stories?.length ? desk.stories : (headlines || []).slice(0, HEADLINE_FALLBACK);
  return stories.length ? section('Headlines', `<ol class="heads">${stories.map(headlineItem).join('')}</ol>`) : '';
}

/** The daily report body (everything below the header); also stored as the report's content. */
export function renderDeskBody({ markets, headlines, board, histories = [], desk = null, period = PERIODS.session, internals = null, fpi = null, moment = DESK_MOMENTS.preopen }) {
  return [
    desk ? '' : '<p class="note">Commentary is unavailable for this report; prices and headlines are live.</p>',
    callHero(desk, board),
    marketsSection(markets, desk, period, moment),
    internalsSection(internals),
    flowsSection(fpi),
    levelsSection(histories, markets),
    sectorSection(markets, desk),
    ideasSection(desk),
    calendarSection(desk),
    headlinesSection(desk, headlines),
    boardDetails(board),
  ].filter(Boolean).join('\n');
}

/** Extra page styles for the desk layout, added to the edition page's own (which define the colour tokens). */
export const DESK_STYLES = `
main{max-width:58rem}.lede{display:none}h2{font-size:1.15rem;margin:2rem 0 .85rem;letter-spacing:.01em}
.fine{font-size:.78rem;color:var(--ink-3);margin:.4rem 0 0}
.hero{margin:1.5rem 0 0;padding:1.1rem 1.25rem;border-radius:10px;border:1px solid var(--rule);border-left:6px solid var(--ink-3);background:color-mix(in srgb,var(--ink) 4%,var(--bg))}
.hero.pos{border-left-color:var(--pos)}.hero.neg{border-left-color:var(--neg)}
.hero-stance{display:flex;flex-wrap:wrap;align-items:center;gap:.6rem;margin-bottom:.6rem}
.stance-pill{padding:.15rem .75rem;border-radius:999px;font-weight:700;font-size:.85rem;text-transform:uppercase;letter-spacing:.06em;background:var(--ink-3);color:var(--bg)}
.stance-pill.pos{background:var(--pos)}.stance-pill.neg{background:var(--neg)}
.dots{display:inline-flex;gap:.25rem}.dot{width:.6rem;height:.6rem;border-radius:50%;border:1.5px solid var(--ink-3)}.dot.on{background:var(--ink-2);border-color:var(--ink-2)}
.hero-meta{font-size:.85rem;color:var(--ink-3)}
.hero-call{margin:0;font-family:Georgia,"Times New Roman",serif;font-size:1.3rem;line-height:1.4}
.recap{margin:0 0 1rem;padding-left:1.1rem;color:var(--ink-2)}.recap li{margin:.25rem 0}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(8.5rem,1fr));gap:.5rem}
.tile{display:flex;flex-direction:column;gap:.1rem;padding:.6rem .7rem;border-radius:8px;border:1px solid var(--rule);font-variant-numeric:tabular-nums;min-width:0}
.tile.tinted.pos{background:color-mix(in srgb,var(--pos) var(--tint,0%),var(--bg))}.tile.tinted.neg{background:color-mix(in srgb,var(--neg) var(--tint,0%),var(--bg))}
.tile-name{font-size:.78rem;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tile-price{font-size:1.05rem;font-weight:600}.tile-move{font-size:.82rem;color:var(--ink-2)}.tile-move.pos{color:var(--pos)}.tile-move.neg{color:var(--neg)}
.tiles.sectors{grid-template-columns:repeat(auto-fill,minmax(7.5rem,1fr))}.tiles.sectors .tile-name{white-space:normal}.tiles.sectors .tile-move{font-size:.95rem;font-weight:600}
.call-pill{display:inline-block;padding:0 .4rem;border-radius:4px;font-size:.7rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;border:1px solid currentColor;vertical-align:1px}
.call-pill.overweight{color:var(--pos)}.call-pill.underweight{color:var(--neg)}.call-pill.neutral{color:var(--ink-3)}
.positions{list-style:none;padding:0;margin:1rem 0 0;font-size:.95rem}.positions li{padding:.45rem 0;border-bottom:1px solid var(--rule)}.positions .call-pill{margin-right:.5rem;min-width:6.5rem;text-align:center}
.levels{display:grid;gap:1.1rem}.lvl-head{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap}.lvl-last{margin-left:auto;font-variant-numeric:tabular-nums;font-size:.92rem}
.spark{width:96px;height:28px}.spark polyline{fill:none;stroke:var(--ink-2);stroke-width:1.5;stroke-linejoin:round}
.range{position:relative;height:.7rem;margin:.55rem 0 .3rem;border-radius:999px;background:linear-gradient(90deg,color-mix(in srgb,var(--neg) 30%,var(--bg)),color-mix(in srgb,var(--ink-3) 15%,var(--bg)),color-mix(in srgb,var(--pos) 30%,var(--bg)))}
.range .avg{position:absolute;top:-.3rem;width:2px;height:1.3rem;background:var(--ink);transform:translateX(-1px)}
.range .last{position:absolute;top:50%;width:1rem;height:1rem;border-radius:50%;background:var(--ink-2);border:2px solid var(--bg);transform:translate(-50%,-50%)}
.range .last.pos{background:var(--pos)}.range .last.neg{background:var(--neg)}
.range-ends{display:flex;justify-content:space-between;gap:.5rem;font-size:.75rem;color:var(--ink-3);font-variant-numeric:tabular-nums}.avg-key{text-align:center}
.ideas{list-style:none;padding:0;margin:0;display:grid;gap:.85rem}@media (min-width:44rem){.ideas{grid-template-columns:1fr 1fr}}
.idea{position:relative;padding:1rem 1rem 1rem 3.1rem;border:1px solid var(--rule);border-radius:10px}.idea h3{font-size:1.02rem;margin:0 0 .35rem}.idea p{margin:.35rem 0 0;font-size:.95rem}
.idea-n{position:absolute;left:.9rem;top:1rem;width:1.6rem;height:1.6rem;border-radius:50%;background:var(--accent);color:var(--bg);text-align:center;font:700 .85rem/1.6rem -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.invalid{font-size:.88rem!important;color:var(--ink-2);padding-top:.45rem;border-top:1px dashed var(--rule)}.invalid strong,.invalid span{color:var(--neg)}
.timeline{list-style:none;padding:0;margin:0;border-left:2px solid var(--rule)}.timeline li{position:relative;display:grid;grid-template-columns:6.5rem 1fr;gap:.75rem;padding:.5rem 0 .75rem 1rem}
.timeline li::before{content:"";position:absolute;left:-.45rem;top:.85rem;width:.75rem;height:.75rem;border-radius:50%;background:var(--accent);border:2px solid var(--bg)}
.timeline p{margin:.15rem 0 0;font-size:.9rem;color:var(--ink-2)}.when{font-variant-numeric:tabular-nums;font-weight:700;color:var(--accent);font-size:.9rem;padding-top:.05rem}.when.soft{color:var(--ink-3);font-weight:600}
.heads{padding-left:1.2rem;margin:0}.heads li{margin:0 0 .8rem}.heads p{margin:.15rem 0 0;font-size:.92rem;color:var(--ink-2)}.head-title{font-weight:600}
.breadth-bar{display:flex;height:.9rem;border-radius:999px;overflow:hidden;background:var(--grid)}.breadth-bar .adv{background:var(--pos)}.breadth-bar .dec{background:var(--neg)}.breadth-bar .unch{background:var(--ink-3)}
.breadth-key{display:flex;justify-content:space-between;gap:.5rem;flex-wrap:wrap;margin-top:.35rem;font-size:.82rem;color:var(--ink-3);font-variant-numeric:tabular-nums}.breadth-key .pos{color:var(--pos)}.breadth-key .neg{color:var(--neg)}
.chips{display:grid;grid-template-columns:repeat(auto-fill,minmax(12rem,1fr));gap:.5rem;margin-top:.85rem}.chip{display:flex;flex-direction:column;padding:.5rem .7rem;border:1px solid var(--rule);border-radius:8px}
.chip-label{font-size:.75rem;color:var(--ink-3)}.chip-value{font-size:.92rem;font-variant-numeric:tabular-nums}
@media (max-width:30rem){.hero-call{font-size:1.12rem}.timeline li{grid-template-columns:1fr;gap:.1rem}.lvl-last{margin-left:0;width:100%}.avg-key{display:none}}
@media print{main{max-width:none}.hero,.tile,.idea,.timeline li,.lvl{break-inside:avoid}.tiles{grid-template-columns:repeat(4,1fr)}.ideas{grid-template-columns:1fr 1fr}}`;
