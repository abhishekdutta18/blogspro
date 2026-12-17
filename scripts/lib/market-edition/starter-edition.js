/**
 * The 08:00 IST morning edition in its "starter" layout: a market table that needs no model call, data-derived
 * readings, and a checked writer note on top. Returns null whenever the data is too thin to publish, so the caller
 * can fall back to the standard morning edition (design: docs/superpowers/specs/2026-12-18-morning-starter-workflow-design.md).
 */
import { fetchHistories } from './market-data.js';
import { fetchGovernmentYields } from './government-yields.js';
import { fetchMonthlyYields } from './monthly-yields.js';
import { fetchAggregatorYields } from './aggregator-yields.js';
import { fetchHeadlines } from './news-feed.js';
import { ROUNDUP_INSTRUMENTS } from './morning-roundup.js';
import { roundupToText } from './starter-note.js';
import { writeStarter } from './starter-writer.js';
import { buildStarterPage, STARTER_PAGE_STYLES } from './starter-page.js';
import { renderSitePage } from './site-page.js';

const MIN_ROWS = 20;
const HISTORY_RANGE = '2y';
const warn = (what) => (error) => console.warn(`⚠️ [Starter] ${what} unavailable: ${error.message}`);

/** Words in the visible page text, for the manifest's word count. */
const bodyWords = (html) => html.replace(/<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>|<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;

/**
 * @returns {Promise<null | { title: string, summary: string, body: string, wordCount: number, hasCommentary: boolean,
 *   snapshot: object, renderPage: Function }>}
 */
export async function generateStarterEdition({ askAI, env, now, edition, timeLabel, fetchImpl, render }) {
  const yahoo = ROUNDUP_INSTRUMENTS.filter((i) => !i.symbol.startsWith('GOV:'));
  const [market, government, monthly, aggregator, headlines] = await Promise.all([
    fetchHistories({ fetchImpl, instruments: yahoo, range: HISTORY_RANGE }),
    fetchGovernmentYields({ fetchImpl, now, onError: warn('government yield feed') }),
    fetchMonthlyYields({ fetchImpl, onError: warn('monthly yield feed') }),
    fetchAggregatorYields({ now, ...(render ? { render } : {}), onError: warn('aggregator yield') }),
    fetchHeadlines({ fetchImpl }).catch((error) => { warn('headlines')(error); return []; }),
  ]);
  const histories = [...market, ...government];
  if (histories.filter((h) => h.points?.length >= 2).length < MIN_ROWS) {
    console.warn('⚠️ [Starter] Too few instruments have history; falling back to the standard morning edition');
    return null;
  }
  const page = await buildStarterPage({
    histories, monthly, aggregator, headlines,
    writeNote: ({ groups, readings }) => writeStarter({
      askAI, env, dateLabel: timeLabel, dataText: roundupToText(groups), readings, headlines,
    }).catch((error) => { console.warn(`⚠️ [Starter] Writer stage failed: ${error.message}`); return null; }),
  });
  const title = page.note?.title || `Morning starter: global markets at the ${page.dateLabel} close`;
  const summary = page.note?.summary || 'Where each market closed, and how far it has moved over a day, a month and a year.';
  console.log(`🌅 [Starter] ${page.groups.flatMap((g) => g.rows).length} rows, writer note ${page.note ? `${page.note.sections.length} sections` : 'absent (data-only sentences)'}`);
  return {
    title,
    summary,
    body: page.body,
    wordCount: bodyWords(page.body),
    hasCommentary: Boolean(page.note),
    snapshot: { edition: edition.id, timeLabel, text: { title, summary }, note: page.note, headlines, replies: [] },
    renderPage: (canonicalUrl, { pdfHref } = {}) => renderSitePage({
      edition, title, summary, timeLabel, body: page.body, canonicalUrl, now, pdfHref, extraStyles: STARTER_PAGE_STYLES,
    }),
  };
}
