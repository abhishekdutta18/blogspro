/**
 * The morning edition in its "preopen" layout: a short checked note for the Indian open on top of the same data
 * panel the standard briefing shows (sector and index bars, India and global tables, G-sec and Treasury yields,
 * NSE internals, FPI flows), plus what is due today. Code writes the facts,
 * readings and view; the model adds sector calls and why each story matters (preopen-writer.js).
 * Returns null when the note cannot be written, so the caller carries on with the standard edition.
 */
import { section, whatHappened, bullets, storyItem, viewSection, marketTables, internalsTable, flowsTable, renderEditionPage } from './edition-template.js';
import { runViewBoard } from './view-board.js';
import { writePreopenNote, noteLength } from './preopen-writer.js';
import { cleanBoard } from './preopen-checks.js';
import { preopenCharts, PREOPEN_CHART_STYLES } from './preopen-charts.js';

const FOOTER = 'Prices from Yahoo Finance and may be delayed. Times are IST. This note is for information only and is not investment advice.';
import { eventsHtml, eventsToText, dueEvents } from './preopen-sections.js';
import { upcomingEvents } from './event-calendar.js';
import { isBehindSession } from './market-data.js';

/**
 * `markets` without the moves of quotes that are a session behind: their level is still printed with its own date,
 * but a move from another day must not be compared with the last session's.
 */
export const withoutStaleMoves = (markets, now) => markets.map((group) => ({
  ...group,
  quotes: group.quotes.map((q) => (q.ok && isBehindSession(q, now) ? { ...q, prevClose: null, change: null, changePct: null } : q)),
}));

const bodyWords = (html) => html.replace(/<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>|<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;

/**
 * @returns {Promise<null | object>} the same shape generateMarketEdition returns, or null without a publishable note
 */
export async function buildPreopen({ askAI, env, now, edition, timeLabel, markets: fetched, histories, internals, fpi, marketText, headlines = [], events = upcomingEvents(now) }) {
  const markets = withoutStaleMoves(fetched, now.getTime());
  const dataText = [marketText, eventsToText(events, now)].filter(Boolean).join('\n\n');
  const votes = await runViewBoard({ askAI, env, edition, marketText: dataText, headlinesText: '' })
    .catch((error) => { console.warn(`⚠️ [Preopen] Analyst board failed: ${error.message}`); return { takes: [], consensus: null }; });
  // Checked before the writer sees it, so a wrong claim in a vote's reasons is neither printed nor repeated.
  const board = cleanBoard(votes, dataText);
  const note = await writePreopenNote({ askAI, env, edition, dateLabel: timeLabel, marketText: dataText, events: dueEvents(events), board, headlines, now, markets, internals, fpi })
    .catch((error) => { console.warn(`⚠️ [Preopen] Writer stage failed: ${error.message}`); return null; });
  if (!note) return null;
  const body = [
    section('What happened', whatHappened(note)),
    section('Markets', `${preopenCharts(markets, histories, edition.period)}${marketTables(markets, edition.period)}${internalsTable(internals)}${flowsTable(fpi)}`),
    section('News that matters', note.stories.length ? `<ol class="stories">${note.stories.map(storyItem).join('')}</ol>` : ''),
    viewSection({ thesis: note.thesis, sectors: note.sectors, risks: note.risks }, board),
    section('What to watch', bullets(note.watch)),
    eventsHtml(events, now, new Map(note.calendar.map((r) => [r.id, r.why]))),
  ].filter(Boolean).join('\n');
  const title = note.title || `Before the Indian open: ${timeLabel}`;
  const summary = note.summary || 'What moved overnight, what is due before the Indian open, and where foreign investors stand.';
  console.log(`🌅 [Preopen] note ${noteLength(note)} words, page ${bodyWords(body)} words`);
  return {
    edition: { id: edition.id, label: edition.label },
    title,
    excerpt: summary,
    final: body,
    wordCount: noteLength(note),
    hasCommentary: true,
    renderPage: (canonicalUrl, { pdfHref } = {}) => renderEditionPage({ edition, title, summary, timeLabel, body, canonicalUrl, pdfHref, extraStyles: PREOPEN_CHART_STYLES, footer: FOOTER }),
    stance: board.consensus?.stance || null,
    snapshot: { edition: edition.id, timeLabel, text: { title, summary }, note, board, markets, internals, fpi, histories, replies: [] },
  };
}
