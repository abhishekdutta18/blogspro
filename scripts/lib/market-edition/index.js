/**
 * Market edition pipeline — replaces the hourly swarm with three daily editions (08:00, 16:00, 22:00 IST).
 * Order: live quotes, one-month histories and headlines (no AI), the view board (3 persona calls), then three
 * writer section calls (overview, news, view) for a ~3,500-word edition. About 6 AI calls per edition. The daily
 * strategy report (layout 'desk') makes one brief call instead of the three sections: ~900 words, 4 AI calls.
 * The 08:00 brief is one call too (brief-writer.js): ~1,000 words, 4 AI calls.
 * The overview (or the daily brief) is required: without it the run throws EditionIncompleteError (with the snapshot attached) rather
 * than publish a data-only page, as the 25 Nov 2026 22:00 IST edition did. If the data fetches fail it throws too.
 * Missing news or view sections still publish, with headlines standing in.
 */

import { getEdition, resolveEdition } from './editions.js';
import { fetchHistories, fetchMarketSnapshot, quotesBySymbol, snapshotToText } from './market-data.js';
import { fetchHeadlines, NEWS_FEEDS } from './news-feed.js';
import { CALL_SYMBOLS, MORNING_GROUPS, MORNING_HEADLINES, MORNING_HISTORY, MORNING_TRENDS, morningEdition, morningFeeds, withSessionNotes } from './morning-markets.js';
import { withTrends } from './market-trends.js';
import { changesSince, changesToText } from './brief-state.js';
import { writeBrief } from './brief-writer.js';
import { upcomingEvents } from './event-calendar.js';
import { readPreviousSnapshot } from './snapshot.js';
import { fetchTaiwanFlows } from './taiwan-flows.js';
import { fetchCashFlows } from './cash-flows.js';
import { fetchIndexDrivers } from './index-drivers.js';
import { explainMinutes, fetchFedDecision } from './fed-decision.js';
import { sectorBands } from './sector-bands.js';
import { boardData } from './board-score.js';
import { istDate } from './market-holidays.js';
import { fetchNseInternals, internalsToText } from './nse-internals.js';
import { fetchFpiFlows, flowsToText } from './fpi-flows.js';
import { runViewBoard } from './view-board.js';
import { headlinesToText, writeEdition } from './edition-writer.js';
import { renderEditionBody, renderEditionPage } from './edition-template.js';
import { fetchBondMarket } from './bond-market.js';
import { renderSitePage } from './site-page.js';
import { DESK_HISTORY_INSTRUMENTS, deskMoment, deskWords, keyLevels, levelsToText, writeDesk } from './daily-desk.js';
import { DESK_STYLES, renderDeskBody } from './daily-desk-template.js';
import { generateStarterEdition } from './starter-edition.js';
import { groqReviewer, runEditorDesk } from './editor-desk.js';
import { checkContent } from './quote-check.js';

const isDesk = (edition) => edition.layout === 'desk';

/** The page renderer for a piece: the site design or the desk note when its definition asks, else the briefing page. */
function pageRenderer(edition) {
  if (edition.layout === 'site') return renderSitePage;
  if (isDesk(edition)) return (args) => renderEditionPage({ ...args, extraStyles: DESK_STYLES });
  return renderEditionPage;
}

/**
 * The text for one piece. The daily desk brief is ONE writer call (daily-desk.js); every other piece uses the
 * three shared sections. `text` is null when the required part failed: the overview, or the desk brief, whose
 * title and call stand in as the snapshot's text so the weekly digest can still list the report.
 */
async function writeText(edition, args) {
  if (isDesk(edition)) {
    try {
      const { desk, replies } = await writeDesk(args);
      return { text: desk ? { title: desk.title, summary: desk.call } : null, desk, replies };
    } catch (error) {
      return { text: null, desk: null, replies: [{ section: 'desk', attempt: 0, error: `desk writer crashed: ${error.message}` }] };
    }
  }
  // writeEdition reports section failures in its result; this catch is for anything unexpected (a prompt bug).
  try {
    return { ...(await (edition.openMarkets ? writeBrief : writeEdition)(args)), desk: null };
  } catch (error) {
    return { text: null, desk: null, replies: [{ section: 'overview', attempt: 0, error: `writer crashed: ${error.message}` }] };
  }
}

/**
 * Corrects prices, moves and directions that contradict the quotes (quote-check.js), before the editor desk and even
 * when the desk is off. Never throws: on a failure the text goes on as written.
 */
function checkFigures(edition, written, markets) {
  const layout = isDesk(edition) ? 'desk' : 'edition';
  try {
    const { content, report } = checkContent({ content: isDesk(edition) ? written.desk : written.text, layout, markets });
    if (isDesk(edition)) return { ...written, desk: content, text: { title: content.title, summary: content.call }, figures: report };
    return { ...written, text: content, figures: report };
  } catch (error) {
    console.warn(`⚠️ [Figures] Check crashed, text left as written: ${error.message}`);
    return { ...written, figures: { status: 'failed', error: error.message } };
  }
}

/**
 * The editor desk's pass over written text (editor-desk.js). The daily brief is edited as the desk object, and its
 * title and call stand in for the text again; every other piece is edited as the three-section text. Never throws:
 * on any failure the writer's text is published as written.
 */
async function editText(edition, written, { editorDesk, marketText, board, findings }) {
  const layout = isDesk(edition) ? 'desk' : 'edition';
  try {
    const { content, report } = await runEditorDesk({ ...editorDesk, layout, content: isDesk(edition) ? written.desk : written.text, marketText, board, edition, findings });
    if (isDesk(edition)) return { ...written, desk: content, text: { title: content.title, summary: content.call }, editor: report };
    return { ...written, text: content, editor: report };
  } catch (error) {
    console.warn(`⚠️ [Editor] Desk crashed, publishing the writer's text: ${error.message}`);
    return { ...written, editor: { status: 'failed', error: error.message } };
  }
}

const TIME_LABEL = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

export function formatIst(date) {
  return `${TIME_LABEL.format(date).replace(' at ', ', ')} IST`;
}

// Below this a piece is noticeably thin (a section failed or the model under-wrote); logged, still published.
const MIN_EXPECTED_WORDS = 2500;
const MIN_DESK_WORDS = 500;
const MIN_BRIEF_WORDS = 700;
const MAX_QUOTE_LEAD_MS = 15 * 60_000;

/** When the prices were read: a quote can be a minute newer than the start of the run, and the header must not be older than it. */
function pricedAt(markets, now) {
  const latest = Math.max(...markets.flatMap((g) => g.quotes).map((q) => q.asOf).filter((t) => t <= now.getTime() + MAX_QUOTE_LEAD_MS), now.getTime());
  return new Date(latest);
}

function countWords(...parts) {
  return parts.flat(Infinity).filter((p) => typeof p === 'string').join(' ').split(/\s+/).filter(Boolean).length;
}

/** Every model-written string in the edition, for the word count. */
function editionText(text) {
  if (!text) return [];
  const view = text.view;
  return [
    text.summary, text.india, text.global, text.macro,
    (text.news || []).map((s) => s.analysis),
    view ? [view.thesis, view.sectors.map((s) => [s.reason, s.invalidation]), view.risks, view.watch] : [],
  ];
}

/** An edition that must not be published; `snapshot` holds the raw replies and data for diagnosis. */
export class EditionIncompleteError extends Error {
  constructor(message, snapshot) {
    super(message);
    this.name = 'EditionIncompleteError';
    this.snapshot = snapshot;
  }
}

const REPLY_PREVIEW_CHARS = 120;

/** One line per failed attempt: its error, or the start of a reply that would not parse. */
export function describeAttempts(attempts) {
  return attempts.map((a) => {
    if (a.error) return `attempt ${a.attempt}: ${a.error}`;
    const reply = String(a.reply ?? '');
    const preview = reply.length > REPLY_PREVIEW_CHARS ? `${reply.slice(0, REPLY_PREVIEW_CHARS)}…` : reply;
    return `attempt ${a.attempt}: unparseable reply (${reply.length} chars): ${preview}`;
  }).join('; ');
}

const sectorNamesFrom = (markets) => markets.find((g) => g.id === 'sectors')?.quotes.filter((q) => q.ok).map((q) => q.name) || [];
// Listed with the indices, but banks and IT are the two sectors a reader most expects a call on.
const BRIEF_SECTORS = Object.freeze(['Nifty Bank', 'Nifty IT']);

// The morning brief asks Yahoo for over 110 quotes: a few at a time, as the homepage jobs do.
const MORNING_CONCURRENCY = 8;
const TREND_CONCURRENCY = 4; // runs beside the quotes

/**
 * The 08:00 brief's second round of fetches, which need the first round's session dates and quotes: FII/DII cash figures, what moved
 * the Nifty, what the Fed last decided, and each sector's normal two-week move. Each part is optional.
 */
async function briefExtras({ fetchImpl, now, equities, internals }) {
  const quotes = equities.flatMap((g) => g.quotes);
  const nifty = quotes.find((q) => q.ok && q.symbol === '^NSEI');
  // A member's points use its weight at the close before the quoted session.
  const sameSession = nifty && internals?.session === istDate(new Date(nifty.asOf));
  const weightDays = (sameSession ? [internals.previousSession, internals.session] : [internals?.session]).filter(Boolean);
  const sectors = quotes.filter((q) => CALL_SYMBOLS.includes(q.symbol));
  const [cash, drivers, fed, histories] = await Promise.all([
    fetchCashFlows({ fetchImpl, session: internals?.session }),
    fetchIndexDrivers({ fetchImpl, weightDays }),
    fetchFedDecision({ fetchImpl, now }),
    fetchHistories({ fetchImpl, instruments: sectors.map(({ symbol, name }) => ({ symbol, name })), range: '3mo', concurrency: TREND_CONCURRENCY }),
  ]);
  return { cash, drivers, events: explainMinutes(upcomingEvents(now), fed), bands: sectorBands(sectors, histories) };
}

/** The instruments whose one-month charts (or the desk's levels) an edition shows; the default pair for the rest. */
function historyChoice(edition) {
  if (isDesk(edition)) return { instruments: DESK_HISTORY_INSTRUMENTS };
  return edition.openMarkets ? { instruments: MORNING_HISTORY } : {};
}

/**
 * Builds one edition. `askAI`, `fetchImpl` and `editorDesk` ({ review, sleep } for runEditorDesk; a null review
 * switches the desk off) are injectable for tests.
 * `readBondsFile` overrides how data/bonds.json is read (tests).
 * Returns the fields the tome generator publishes, plus `renderPage(canonicalUrl)` for the final HTML.
 */
export async function generateMarketEdition({
  askAI, env = process.env, now = new Date(), editionId, fetchImpl = fetch, extraContext = '', readBondsFile, render,
  editorDesk = { review: groqReviewer(env) }, readPrevious = readPreviousSnapshot,
}) {
  const chosen = (editionId && getEdition(editionId)) || resolveEdition(now);
  const edition = chosen.openMarkets ? morningEdition(chosen, now.getTime()) : chosen;
  let timeLabel = formatIst(now);
  console.log(`🗞️ [Edition] Building ${edition.label} for ${timeLabel}`);

  if (edition.layout === 'starter') {
    const starter = await generateStarterEdition({ askAI, env, now, edition, timeLabel, fetchImpl, render }).catch((error) => {
      console.warn(`⚠️ [Edition] Starter failed (${error.message}); building the standard ${edition.label}`);
      return null;
    });
    if (starter) {
      return {
        edition: { id: edition.id, label: edition.label },
        title: starter.title,
        excerpt: starter.summary,
        final: starter.body,
        wordCount: starter.wordCount,
        hasCommentary: starter.hasCommentary,
        stance: null,
        renderPage: starter.renderPage,
        snapshot: starter.snapshot,
      };
    }
  }

  // NSE internals and NSDL FPI flows are optional: a failure leaves them out of the data, it never stops the edition.
  const { openMarkets } = edition;
  const [equities, bondGroup, histories, headlines, internals, fpi, taiwanFlows, yearly] = await Promise.all([
    fetchMarketSnapshot({ fetchImpl, period: edition.period, ...(openMarkets ? { groups: MORNING_GROUPS, concurrency: MORNING_CONCURRENCY } : {}) }),
    fetchBondMarket({ fetchImpl, env, now: now.getTime(), query: edition.period.query, readFile: readBondsFile, overseas: Boolean(openMarkets) }),
    fetchHistories({ fetchImpl, ...historyChoice(edition) }),
    fetchHeadlines({ fetchImpl, ...(openMarkets ? { feeds: [...morningFeeds(now.getTime()), ...NEWS_FEEDS], limit: MORNING_HEADLINES } : {}) }),
    fetchNseInternals({ fetchImpl, now }).catch((error) => {
      console.warn(`⚠️ [Edition] NSE internals unavailable: ${error.message}`);
      return null;
    }),
    fetchFpiFlows({ fetchImpl }), // never rejects: logs its reason and gives null
    openMarkets ? fetchTaiwanFlows({ fetchImpl, now: now.getTime() }) : null, // never rejects either
    openMarkets ? fetchHistories({ fetchImpl, instruments: MORNING_TRENDS, range: '1y', concurrency: TREND_CONCURRENCY }) : [],
  ]);
  const { cash = null, drivers = null, events = [], bands } = openMarkets ? await briefExtras({ fetchImpl, now, equities, internals }) : {};
  const markets = [...withSessionNotes(withTrends(equities, yearly), now.getTime(), { taiwanFlows, drivers, cash }), bondGroup];
  if (openMarkets) timeLabel = formatIst(pricedAt(markets, now));
  if (internals) console.log(`📊 [Edition] NSE internals for session ${internals.session}`);
  if (fpi) console.log(`📊 [Edition] NSDL FPI flows reported ${fpi.reportingDate}`);
  const quotesOk = markets.reduce((n, g) => n + g.quotes.filter((q) => q.ok).length, 0);
  console.log(`📈 [Edition] ${quotesOk} quotes, ${headlines.length} headlines`);
  if (quotesOk === 0 && headlines.length === 0) throw new Error('EDITION_NO_DATA: every quote and news feed failed');

  // extraContext (the weekly review's digest of the week's editions) rides with the data every prompt sees.
  // The desk's trade ideas cite levels, so it is given the same key levels the page shows (and may cite only those).
  const levelsText = isDesk(edition) ? levelsToText(keyLevels(histories, quotesBySymbol(markets))) : '';
  const marketText = [snapshotToText(markets, now.getTime(), edition.period), internalsToText(internals), flowsToText(fpi), levelsText, extraContext]
    .filter(Boolean).join('\n\n');
  const board = await runViewBoard({ askAI, env, edition, marketText, headlinesText: headlinesToText(headlines), data: openMarkets ? boardData({ markets, internals, cash, events, now }) : null });
  const previous = openMarkets ? readPrevious(edition.id, now.getTime()) : null;
  const changes = changesSince(previous, { board, markets, internals });
  // The daily brief's framing follows its run time: pre-open at 08:30 IST, midday at 12:00 IST.
  const moment = deskMoment(now);
  const drafted = await writeText(edition, {
    askAI, env, edition, dateLabel: timeLabel, marketText, headlines, board, moment, now,
    sectorNames: openMarkets ? [...BRIEF_SECTORS, ...sectorNamesFrom(markets)] : sectorNamesFrom(markets), previousText: changesToText(changes),
    ...(openMarkets ? { events, bands } : {}),
  });
  // Only finished text is edited: a failed overview or brief still stops the edition below.
  const checked = drafted.text ? checkFigures(edition, drafted, markets) : drafted;
  const written = drafted.text ? await editText(edition, checked, { editorDesk, marketText, board, findings: checked.figures.unresolved }) : drafted;
  const { text, desk } = written;
  const snapshot = {
    edition: edition.id, at: now.toISOString(), timeLabel, text, board, markets, internals, cash, fpi, headlines, histories, desk, replies: written.replies, figures: written.figures || null, editor: written.editor || null,
  };
  if (!text) {
    const failed = isDesk(edition) ? 'brief' : 'overview';
    throw new EditionIncompleteError(
      `EDITION_NO_COMMENTARY: ${edition.label} ${failed} failed, not publishing a data-only page (${describeAttempts(written.replies)})`,
      snapshot,
    );
  }

  const title = text?.title || `${edition.label}: markets at ${timeLabel}`;
  const summary = text?.summary || `Live prices and the latest market headlines for the ${edition.label.toLowerCase()}.`;
  const parts = { markets, headlines, text, board, histories, period: edition.period, internals, fpi };
  const body = isDesk(edition) ? renderDeskBody({ ...parts, desk, moment }) : renderEditionBody(parts);
  // The morning brief carries far more data than the others, so its page puts it behind tabs; `final` stays plain.
  const pageBody = edition.openMarkets ? renderEditionBody({ ...parts, interactive: true, now: now.getTime(), changes, events, cash }) : body;
  const wordCount = countWords(isDesk(edition) ? deskWords(desk) : editionText(text));
  if (isDesk(edition) && wordCount < MIN_DESK_WORDS) {
    console.warn(`⚠️ [Edition] Daily brief only ${wordCount} words (expected ~900)`);
  } else if (openMarkets) {
    if (wordCount < MIN_BRIEF_WORDS) console.warn(`⚠️ [Edition] Morning brief only ${wordCount} words (expected ~1,000)`);
  } else if (!isDesk(edition) && wordCount < MIN_EXPECTED_WORDS) {
    console.warn(`⚠️ [Edition] Only ${wordCount} words (expected ~3,500): news ${text.news ? 'ok' : 'missing'}, view ${text.view ? 'ok' : 'missing'}`);
  }
  return {
    edition: { id: edition.id, label: edition.label },
    title,
    excerpt: summary,
    final: body,
    wordCount,
    hasCommentary: Boolean(text),
    stance: board.consensus?.stance || null,
    // `pdfHref`: link to the page's PDF copy, passed only once that PDF has been written.
    renderPage: (canonicalUrl, { pdfHref } = {}) =>
      pageRenderer(edition)({ edition, title, summary, timeLabel, body: pageBody, canonicalUrl, now, pdfHref }),
    // Everything the page was built from, for saveEditionSnapshot: kept off the web root, never published.
    snapshot,
  };
}
