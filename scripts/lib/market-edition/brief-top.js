/**
 * The top of the 08:00 brief: what a reader needs an hour before the open, above the full data. A tape of the
 * overnight drivers, the house stance with each analyst's vote, the Nifty's averages, what changed since the last brief,
 * the next dated events, and links to the sections. No prose is repeated from the commentary. Built from data and text the edition already has: no extra model call. Values are escaped.
 *
 * GIFT Nifty belongs on the tape but has no source here (see morning-markets.js), so it is left out, not estimated.
 */

import { cashFlowsNote } from './cash-flows.js';
import { eventWhen } from './event-calendar.js';
import { exchangeStatus } from './exchange-calendar.js';
import { marketStatus } from './market-data.js';
import { capital, direction, escapeHtml, isNeutralMove, moveLabel, priceLabel } from './market-tables.js';

const TAPE_SYMBOLS = Object.freeze(['ES=F', '^N225', '^HSI', 'USDINR=X', 'BZ=F', '^TNX']);
const MIN_SENTENCE_CHARS = 25; // shorter "sentences" are a split abbreviation, as in "U.S. Treasury"
const SENTENCES = new Intl.Segmenter('en', { granularity: 'sentence' });

/** "Live", "Lunch", "Delayed" or "Last close" for a quote at `now`; '' when the time is not known. */
export function sessionTag(quote, now) {
  if (!Number.isFinite(now) || !quote.ok) return '';
  const status = quote.status || marketStatus(quote, now);
  if (status === 'live') return 'Live';
  if (status.startsWith('lunch')) return 'Lunch';
  if (status.startsWith('in session')) return 'Delayed';
  return status === 'status unknown' ? '' : 'Last close';
}

export function firstSentence(paragraph) {
  let sentence = '';
  for (const { segment } of SENTENCES.segment(paragraph || '')) {
    sentence += segment;
    if (sentence.trim().length >= MIN_SENTENCE_CHARS || !/\b[A-Z]\.\s*$/.test(sentence)) break;
  }
  return sentence.trim();
}

function tapeItem(q, now) {
  const tone = isNeutralMove(q) ? 'flat' : direction(q.changePct ?? null);
  const tag = sessionTag(q, now);
  return `<li><span>${escapeHtml(q.name)}${q.contract ? ` (${escapeHtml(q.contract.slice(0, 3))})` : ''}</span><b>${escapeHtml(priceLabel(q))}</b> <span class="${tone}">${escapeHtml(moveLabel(q))}</span>` +
    `${tag ? `<small>${tag}</small>` : ''}</li>`;
}

function tape(markets, now) {
  const quotes = markets.flatMap((g) => g.quotes);
  const items = TAPE_SYMBOLS.map((symbol) => quotes.find((q) => q.ok && q.symbol === symbol)).filter(Boolean);
  return items.length ? `<ul class="tape" aria-label="Pre-open tape">${items.map((q) => tapeItem(q, now)).join('')}</ul>` : '';
}

const LEVEL = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const EVENTS_SHOWN = 3;

/** "50-day average 24,895 · 200-day average 24,027 · last 25,129", or null without a year of closes. */
function niftyLevels(markets) {
  const nifty = markets.flatMap((g) => g.quotes).find((q) => q.ok && q.symbol === '^NSEI');
  const { average50, average200 } = nifty?.trend || {};
  if (!Number.isFinite(average50) || !Number.isFinite(average200)) return null;
  return `last ${LEVEL.format(nifty.price)}, 50-day average ${LEVEL.format(average50)}, 200-day average ${LEVEL.format(average200)}`;
}

function verdict({ markets, text, board, now, changes, events, cash }) {
  const consensus = board?.consensus;
  const stance = consensus ? `<p class="stance"><span class="badge">${escapeHtml(capital(consensus.stance))}</span> ${(board.takes || [])
    .map((t) => `<span class="vote">${escapeHtml(t.persona)}: ${escapeHtml(capital(t.stance))} ${escapeHtml(t.conviction)}/5</span>`).join(' ')}</p>` : '';
  const facts = [
    ['Nifty 50', niftyLevels(markets)],
    ['Cash flows', cashFlowsNote(cash)],
    changes && [`Since ${changes.since}`, changes.lines.join('; ')],
    events.length > 0 && ['Next', events.slice(0, EVENTS_SHOWN).map((e) => `${eventWhen(e, new Date(now))}: ${e.event}`).join('; ')],
  ].filter((fact) => fact && fact[1]);
  if (!stance && facts.length === 0) return '';
  const bullets = facts.length ? `<ul>${facts.map(([label, value]) => `<li><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</li>`).join('')}</ul>` : '';
  const heading = Number.isFinite(now) && exchangeStatus('NSE', now).state === 'open' ? 'At a glance' : 'Before the bell';
  const more = consensus || text?.view ? '<p class="more"><a href="#view">Read the full view</a></p>' : '';
  return `<div class="verdict"><h2 class="verdict-title">${heading}</h2>${stance}${bullets}${more}</div>`;
}

/** `sections`: [{ id, label }] actually on the page. */
function jumpBar(sections) {
  if (sections.length < 2) return '';
  return `<nav class="jump" aria-label="On this page">${sections.map((s) => `<a href="#${s.id}">${escapeHtml(s.label)}</a>`).join('')}<a href="/briefings.html">Archive</a></nav>`;
}

/** `changes`: brief-state.js, or null. `events`: upcomingEvents, in time order. */
export function renderBriefTop({ markets, text, board, now, sections = [], changes = null, events = [], cash = null }) {
  return `${tape(markets, now)}${verdict({ markets, text, board, now, changes, events, cash })}${jumpBar(sections)}`;
}

export const BRIEF_TOP_STYLES = `
.tape{list-style:none;margin:1.25rem 0;padding:0;display:grid;grid-template-columns:repeat(6,1fr);border:solid var(--rule);border-width:1px 0;font-variant-numeric:tabular-nums}
.tape li{padding:.6rem .5rem;font-size:.82rem;line-height:1.35;border-left:1px solid var(--rule)}.tape li:first-child{border-left:0;padding-left:0}
.tape li>span:first-child{display:block;color:var(--ink-2)}.tape b{display:block;font-size:.95rem}.tape small{display:block;color:var(--ink-3);font-size:.74rem}
.flat{color:var(--ink-2)}
.verdict{margin:1.25rem 0;font-size:1rem}.verdict .verdict-title{margin:0 0 .5rem;padding:0;border:0;font-size:1.15rem}.verdict ul{margin:.6rem 0;padding-left:1.2rem}.verdict li+li{margin-top:.35rem}.verdict p{margin:.4rem 0}
.vote{display:inline-block;margin-right:.75rem;font-size:.88rem}.more{font-size:.92rem}
.jump{position:sticky;top:0;z-index:1;display:flex;gap:1.1rem;overflow-x:auto;scrollbar-width:none;margin:1.5rem 0 0;padding:.75rem 0;background:var(--bg);border-bottom:1px solid var(--rule);font-size:.88rem;white-space:nowrap}
.jump a{color:var(--ink-2);text-decoration:none;padding:.3rem 0}.jump a:hover{color:var(--ink);text-decoration:underline;text-underline-offset:4px}
section[id]{scroll-margin-top:3.5rem}.lead-in{color:var(--ink)}
.calls .call{display:inline-block;padding:.1rem .5rem;border:1px solid var(--rule);border-radius:4px;color:var(--ink)}.calls .overweight{border-color:var(--pos);color:var(--pos)}.calls .underweight{border-color:var(--neg);color:var(--neg)}
@media (max-width:40rem){.calls thead{position:absolute;clip-path:inset(50%)}.calls :is(tbody,tr,th,td){display:block}.calls tr{padding:.75rem 0;border-bottom:1px solid var(--rule)}.calls :is(th,td){padding:.15rem 0;border:0}
.calls td:nth-child(4)::before{content:"Wrong if: ";font-weight:600}.tape{grid-template-columns:repeat(3,1fr)}.tape li:nth-child(4){border-left:0;padding-left:0}.tape li:nth-child(n+4){border-top:1px solid var(--rule)}}
@media print{.jump,.more{display:none}.badge{background:none;border:1px solid var(--ink);color:var(--ink)}.verdict{break-inside:avoid}}`;
