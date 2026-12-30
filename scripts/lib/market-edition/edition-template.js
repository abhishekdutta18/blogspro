/**
 * Edition page — renders a market edition as a standalone HTML page. Every value is escaped: the text comes
 * from a model and from news feeds, so nothing is ever inserted as HTML. Market figures come from the quote
 * snapshot, not from the model, so the table is right even when the commentary is missing.
 */

import { DETAIL_GROUP_IDS } from './global-depth.js';
import { PERIODS, quotesBySymbol, withLatestClose } from './market-data.js';
import { CHART_STYLES, divergingBarChart, lineChart } from './charts.js';
import { SHARE_BUTTON } from '../share-button.js';
import { STANCES } from './view-board.js';
import { BRIEF_TOP_STYLES, firstSentence, renderBriefTop } from './brief-top.js';
import { EXPLORER_STYLES, renderMarketExplorer } from './market-explorer.js';
import { capital, escapeHtml, flowsTable, internalsTable, marketTables, trendTable } from './market-tables.js';


function section(title, inner, id = '') {
  return inner ? `<section${id ? ` id="${id}"` : ''}><h2>${escapeHtml(title)}</h2>${inner}</section>` : '';
}

const paragraphs = (list = []) => list.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
const bullets = (list = []) => (list.length ? `<ul>${list.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>` : '');
/** Paragraphs whose first sentence is bold, so a reader can skim the argument. */
const skimmable = (list) => list.map((p) => {
  const lead = firstSentence(p);
  return `<p><strong class="lead-in">${escapeHtml(lead)}</strong>${escapeHtml(p.trimStart().slice(lead.length))}</p>`;
}).join('');
const subsection = (title, list, render = paragraphs) => (list?.length ? `<h3 class="sub">${escapeHtml(title)}</h3>${render(list)}` : '');

// Volatility index: a % move in VIX is not an equity move, so it stays out of the index bars.
const NON_EQUITY = new Set(['^INDIAVIX', '^VIX', '^VIX3M']);

function dayMoves(markets, ids) {
  return markets
    .filter((g) => ids.includes(g.id))
    .flatMap((g) => g.quotes)
    .filter((q) => q.ok && !NON_EQUITY.has(q.symbol))
    .map((q) => ({ label: q.name, value: q.changePct }));
}

/** Charts above the tables. Currencies, yields and commodities stay table-only: "up" means different things there. */
function marketCharts(markets, histories, period) {
  const indices = divergingBarChart({ title: 'Equity indices', caption: period.caption, items: dayMoves(markets, ['india', 'global', 'europe']) });
  // Apart from the indices above: at 08:00 IST these are today's moves, India's and the US's are the last session's.
  const asia = divergingBarChart({ title: 'Asia-Pacific indices', caption: 'latest session vs previous close', items: dayMoves(markets, ['asia']) });
  const sectors = divergingBarChart({ title: 'NSE sectors', caption: period.caption, items: dayMoves(markets, ['sectors']) });
  const usSectors = divergingBarChart({ title: 'S&P 500 sectors', caption: period.caption, items: dayMoves(markets, ['us-sectors']) });
  // Each line ends on the quote in the table below it: the one-month series can stop a session early.
  const quotes = quotesBySymbol(markets);
  const lines = histories
    .map((h) => lineChart({ title: h.name, points: withLatestClose(h.points, quotes.get(h.symbol)) }))
    .filter(Boolean).join('');
  const bars = [asia, indices, usSectors, sectors].filter(Boolean).join('');
  return [bars && `<div class="charts">${bars}</div>`, lines && `<div class="charts two">${lines}</div>`].filter(Boolean).join('');
}

function whatHappened(text, render) {
  if (!text) return '';
  return [
    subsection('India', text.india, render),
    subsection('Global markets', text.global, render),
    subsection('Rupee, rates and commodities', text.macro, render),
  ].join('');
}

function storyItem(story) {
  const title = /^https?:\/\//i.test(story.link || '')
    ? `<a href="${escapeHtml(story.link)}" rel="noopener nofollow" target="_blank">${escapeHtml(story.title)}</a>`
    : escapeHtml(story.title);
  const analysis = story.analysis ? `<p>${escapeHtml(story.analysis)}</p>` : '';
  return `<li><h3>${title}</h3><span class="source">${escapeHtml(story.source)}</span>${analysis}</li>`;
}

/** The price limit code worked out (sector-bands.js), then the event the writer named. */
const wrongIf = ({ limit, invalidation }) => [limit && `<strong>${escapeHtml(limit)}</strong>`, invalidation && escapeHtml(invalidation)].filter(Boolean).join('<br>');

function sectorCalls(sectors = []) {
  if (sectors.length === 0) return '';
  const tested = sectors.some((s) => s.invalidation || s.limit);
  const rows = sectors.map((s) => `<tr><th scope="row">${escapeHtml(s.name)}</th><td><span class="call ${escapeHtml(s.call)}">${escapeHtml(capital(s.call))}</span></td><td>${escapeHtml(s.reason)}</td>${tested ? `<td>${wrongIf(s)}</td>` : ''}</tr>`).join('');
  return `<h3 class="sub">Sector calls</h3><table class="calls"><thead><tr><th scope="col">Sector</th><th scope="col">Call</th><th scope="col">Why</th>${tested ? '<th scope="col">Wrong if</th>' : ''}</tr></thead><tbody>${rows}</tbody></table>${sectors.some((s) => s.limit) ? '<p class="asof">Price limits are each index\'s own normal two-week move, from its last 20 sessions.</p>' : ''}`;
}

function boardDetails(board, open = false) {
  if (!board?.takes?.length) return '';
  const items = board.takes.map((t) =>
    `<li><strong>${escapeHtml(t.persona)}</strong>: ${escapeHtml(capital(t.stance))}, conviction ${t.conviction}/5. ${escapeHtml(t.points.join(' '))}</li>`).join('');
  const scored = board.takes.some((t) => t.signals) ? '<p class="asof">Votes are scored from the data by fixed rules, so a small move does not change them.</p>' : '';
  return `<details${open ? ' open' : ''}><summary>How the analyst board voted</summary><ul class="board">${items}</ul>${scored}</details>`;
}

/** "2 cautious, 1 neutral": the votes themselves, since a one-word summary of a split board misleads. */
export function voteTally(takes = []) {
  return STANCES.map((stance) => [takes.filter((t) => t.stance === stance).length, stance])
    .filter(([count]) => count > 0).sort(([a], [b]) => b - a).map(([count, stance]) => `${count} ${stance}`).join(', ');
}

function viewSection(view, board, id, open = false) {
  const consensus = board?.consensus;
  const badge = consensus
    ? `<p class="stance"><span class="badge">${escapeHtml(capital(consensus.stance))}</span> Analyst votes: ${escapeHtml(voteTally(board.takes))}</p>`
    : '';
  if (!badge && !view) return '';
  const risks = view?.risks?.length ? `<h3 class="sub">What would change our view</h3>${paragraphs(view.risks)}` : '';
  return section('Our view', `${badge}${paragraphs(view?.thesis)}${sectorCalls(view?.sectors)}${risks}${boardDetails(board, open)}`, id);
}

/** Prices and charts first; the depth behind them goes to "Market detail" after the commentary. */
function plainMarkets({ markets, histories, period, internals, fpi }) {
  const headline = markets.filter((g) => !DETAIL_GROUP_IDS.has(g.id));
  const detail = markets.filter((g) => DETAIL_GROUP_IDS.has(g.id));
  return {
    lead: `${marketCharts(markets, histories, period)}${trendTable(markets)}${marketTables(headline, period)}${internalsTable(internals)}${flowsTable(fpi)}`,
    detail: marketTables(detail, period),
  };
}

/** The brief's sections in page order, for its section links. */
const BRIEF_SECTIONS = Object.freeze([
  { id: 'markets', label: 'Markets' }, { id: 'recap', label: 'Recap' }, { id: 'news', label: 'News' },
  { id: 'view', label: 'Our view' }, { id: 'watch', label: 'Watchlist' },
].map(Object.freeze));

const newsList = (stories) => (stories.length ? `<ol class="stories">${stories.map(storyItem).join('')}</ol>` : '');
const storiesFor = (text, headlines) => (text?.news?.length ? text.news : headlines.slice(0, 8));
const missingNote = (text) => (text ? '' : '<p class="note">Commentary is unavailable for this edition; prices and headlines are live.</p>');

/**
 * The 08:00 brief's page: the tape and verdict first (brief-top.js), then all the market data behind region tabs
 * (market-explorer.js). It needs this page's CSS, so the stored copy of the edition uses the plain body instead.
 */
function interactiveBody({ markets, headlines, text, board, histories, period, internals, fpi, now, changes, events, cash }) {
  const content = [
    section('Markets', renderMarketExplorer({ markets, histories, period, internals, fpi, now }), 'markets'),
    section('What happened', whatHappened(text, skimmable), 'recap'),
    section('News that matters', newsList(storiesFor(text, headlines)), 'news'),
    viewSection(text?.view || null, board, 'view', true),
    section('What to watch', bullets(text?.view?.watch), 'watch'),
  ];
  const sections = BRIEF_SECTIONS.filter((_, i) => content[i]);
  return [missingNote(text), renderBriefTop({ markets, text, board, now, sections, changes, events, cash }), ...content].join('\n');
}

/** The article body (everything below the header); also stored as the edition's content unless `interactive`. */
export function renderEditionBody({ markets, headlines, text, board, histories = [], period = PERIODS.session, internals = null, fpi = null, interactive = false, now, changes = null, events = [], cash = null }) {
  if (interactive) return interactiveBody({ markets, headlines, text, board, histories, period, internals, fpi, now, changes, events, cash });
  const { lead, detail } = plainMarkets({ markets, histories, period, internals, fpi });
  return [
    missingNote(text),
    section('Markets', lead),
    section('What happened', whatHappened(text)),
    section('News that matters', newsList(storiesFor(text, headlines))),
    viewSection(text?.view || null, board),
    section('What to watch', bullets(text?.view?.watch)),
    section('Market detail', detail),
  ].join('\n');
}

const STYLES = `
:root{--bg:#f7f4ee;--ink:#1d1b18;--ink-2:#4a463f;--ink-3:#77716a;--rule:#ddd6c8;--accent:#9a2a1f;--pos:#2a78d6;--neg:#c4452c;--axis:#77716a;--grid:#e6e0d4;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#151412;--ink:#eeeae2;--ink-2:#c4beb3;--ink-3:#948d82;--rule:#36322c;--accent:#e0806f;--pos:#3987e5;--neg:#e0634a;--axis:#948d82;--grid:#2a2723}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:46rem;margin:0 auto;padding:1.5rem 1rem 4rem}a{color:var(--accent)}
.home{font-size:.9rem;text-decoration:none}.kicker{margin:2rem 0 .25rem;color:var(--accent);font-size:.75rem;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
h1,h2,h3{font-family:Georgia,"Times New Roman",serif;line-height:1.25}h1{font-size:2rem;margin:.25rem 0 1rem}
h2{font-size:1.35rem;margin:2.5rem 0 1rem;padding-top:1rem;border-top:2px solid var(--ink)}h3{font-size:1.05rem;margin:0}
.lede{font-size:1.15rem;color:var(--ink-2)}.note{padding:.75rem 1rem;border-left:3px solid var(--accent);color:var(--ink-2)}
.quotes{width:100%;border-collapse:collapse;margin:0 0 1.5rem;font-variant-numeric:tabular-nums;font-size:.95rem}
.quotes caption{text-align:left;font-weight:700;padding:.25rem 0;color:var(--ink-2)}
.bond-notes{margin:.25rem 0 1.5rem;padding-left:1.2rem;color:var(--ink-2);font-size:.9rem}
.quotes th,.quotes td{padding:.4rem .5rem;border-bottom:1px solid var(--rule);text-align:right}.quotes th[scope=row],.quotes thead th:first-child{text-align:left;font-weight:500}
.quotes thead th{font-size:.75rem;color:var(--ink-3);font-weight:600;text-transform:uppercase;letter-spacing:.06em}
.asof{font-weight:400;font-size:.8rem;color:var(--ink-3)}.up{color:var(--pos)}.down{color:var(--neg)}.na{color:var(--ink-3)}
.stories{padding-left:1.25rem}.stories li{margin-bottom:1.25rem}.source{font-size:.8rem;color:var(--ink-3)}.stories p{margin:.25rem 0 0}
.badge{display:inline-block;padding:.1rem .6rem;border-radius:999px;background:var(--ink);color:var(--bg);font-weight:700;margin-right:.5rem}
.stance{color:var(--ink-2)}details{margin-top:1rem;color:var(--ink-2)}summary{cursor:pointer}.board li{margin:.5rem 0}
h3.sub{font-size:1.1rem;margin:1.75rem 0 .5rem}
.calls{width:100%;border-collapse:collapse;font-size:.92rem;margin:.5rem 0 1rem}.calls th,.calls td{padding:.5rem;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top}
.calls thead th{font-size:.75rem;color:var(--ink-3);text-transform:uppercase;letter-spacing:.06em}.call{font-weight:700;white-space:nowrap}
footer{margin-top:3rem;padding-top:1rem;border-top:1px solid var(--rule);font-size:.8rem;color:var(--ink-3)}
@media (max-width:30rem){h1{font-size:1.6rem}.quotes{font-size:.85rem}.quotes th,.quotes td{padding:.35rem .3rem}}
.pdf-link{font-size:.9rem;margin:.5rem 0 0}
@page{size:A4;margin:16mm 14mm 18mm}
@media print{:root{--bg:#fff;--ink:#111;--ink-2:#333;--ink-3:#666;--rule:#ccc;--accent:#9a2a1f;--pos:#1f5fae;--neg:#b23a22;--axis:#666;--grid:#ddd;color-scheme:light}
body{font-size:10.5pt;line-height:1.5}main{max-width:none;padding:0}.home,.bp-share,.pdf-link{display:none!important}
h1{font-size:20pt}h2{font-size:14pt;break-after:avoid}h3{break-after:avoid}
.quotes,.calls,.charts svg,figure,.stories li,.board li{break-inside:avoid}p{orphans:3;widows:3}
a{color:inherit;text-decoration:none}footer{break-inside:avoid}}`;

/** Tags a shared link and search engines read. JSON is escaped so no title can close its script element. */
function shareMetadata({ title, summary, canonicalUrl, now }) {
  const article = {
    '@context': 'https://schema.org', '@type': 'NewsArticle', headline: title, description: summary,
    ...(canonicalUrl ? { url: canonicalUrl, mainEntityOfPage: canonicalUrl } : {}),
    ...(now ? { datePublished: now.toISOString() } : {}),
    publisher: { '@type': 'Organization', name: 'BlogsPro', url: 'https://blogspro.in' },
  };
  return `<meta property="og:type" content="article">
<meta property="og:site_name" content="BlogsPro">
${canonicalUrl ? `<meta property="og:url" content="${escapeHtml(canonicalUrl)}">` : ''}
<meta name="twitter:card" content="summary">
<script type="application/ld+json">${JSON.stringify(article).replace(/</g, '\\u003c')}</script>`;
}

/** Full HTML page for an edition. `extraStyles` adds a layout's own CSS (the daily desk report). */
export function renderEditionPage({ edition, title, summary, timeLabel, body, canonicalUrl, pdfHref, extraStyles = '', now }) {
  const pageTitle = `${title} — ${edition.label}`;
  const canonical = canonicalUrl ? `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">` : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(pageTitle)}</title>
<meta name="description" content="${escapeHtml(summary)}">
<meta property="og:title" content="${escapeHtml(pageTitle)}">
<meta property="og:description" content="${escapeHtml(summary)}">
${canonical}
${shareMetadata({ title, summary, canonicalUrl, now })}
<style>${STYLES}${CHART_STYLES}${EXPLORER_STYLES}${BRIEF_TOP_STYLES}${extraStyles}</style>
</head>
<body>
<main>
<a class="home" href="/">← BlogsPro</a>
<p class="kicker">${escapeHtml(edition.label)} · ${escapeHtml(timeLabel)}</p>
<h1>${escapeHtml(title)}</h1>
${summary ? `<p class="lede">${escapeHtml(summary)}</p>` : ''}
${SHARE_BUTTON}
${pdfHref ? `<p class="pdf-link"><a href="${escapeHtml(pdfHref)}" download>Download PDF</a></p>` : ''}
<article>
${body}
</article>
<footer>Prices from Yahoo Finance and may be delayed. Headlines link to their publishers. Times are IST. This briefing is for information only and is not investment advice.</footer>
</main>
</body>
</html>`;
}

// Building blocks shared with the daily desk layout (daily-desk-template.js).
export { escapeHtml, section, paragraphs, bullets, marketTables, marketCharts, whatHappened, storyItem, boardDetails, internalsTable, flowsTable };
