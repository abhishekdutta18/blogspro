/**
 * Daily desk — the parts of the 05:30 IST daily strategy report that the hourly editions do not have:
 *   - key levels, computed from one-month price history (never from model text), and
 *   - one extra writer section with trade ideas and the day's calendar.
 * The rest of the report (overview, news, house view) comes from the shared edition writer.
 */

import { cleanText, extractJson } from './json-reply.js';
import { callSection, headlinesToText, sectionPrompt } from './edition-writer.js';

/** Histories the desk needs for its levels table and charts. */
export const DESK_HISTORY_INSTRUMENTS = Object.freeze([
  Object.freeze({ symbol: '^NSEI', name: 'Nifty 50' }),
  Object.freeze({ symbol: '^NSEBANK', name: 'Nifty Bank' }),
  Object.freeze({ symbol: '^GSPC', name: 'S&P 500' }),
]);

const AVERAGE_SESSIONS = 20;
const MIN_POINTS = 2;
const IDEA_LIMIT = 4;
const CALENDAR_LIMIT = 8;
const STATED_TIME = /^(\d{1,2}):(\d{2})\s*IST$/i;
/** Stock openings models put before the condition ("The thesis invalidates if …"); the page supplies its own label. */
const INVALIDATION_LEAD = /^(?:(?:the|this)\s+(?:thesis|idea|trade|call|view|position)\s+)?(?:(?:is|would\s+be|will\s+be)\s+)?(?:(?:invalidated|invalidates|wrong|fails)\s+)?(?:if|when)\s+/i;

/**
 * One row per history with enough data: last close, one-month high and low, the average of the last
 * 20 sessions (or every session when there are fewer) and the last close's distance from it in %.
 * @param {Array<{ name: string, points: Array<{ t: number, close: number }> }>} histories
 */
export function keyLevels(histories) {
  if (!Array.isArray(histories)) return [];
  return histories
    .filter((h) => Array.isArray(h?.points) && h.points.length >= MIN_POINTS)
    .map((h) => {
      const closes = h.points.map((p) => p.close);
      const recent = closes.slice(-AVERAGE_SESSIONS);
      const last = closes[closes.length - 1];
      const average = recent.reduce((sum, c) => sum + c, 0) / recent.length;
      return {
        name: h.name,
        last,
        high: Math.max(...closes),
        low: Math.min(...closes),
        average,
        vsAverage: ((last / average) - 1) * 100,
        sessions: recent.length,
      };
    });
}

function stanceLine(board) {
  const stance = board?.consensus?.stance;
  return stance ? `House stance: ${stance}. Every idea must fit it or say why it is a hedge.` : 'No house stance is available; keep ideas balanced.';
}

export function deskPrompt(context) {
  return sectionPrompt(context, [
    `HEADLINES:\n${headlinesToText(context.headlines || []) || 'None available.'}`,
    stanceLine(context.board),
    'Write the trading desk plan for the Indian session ahead, about 600 words in total.',
    `Give ${IDEA_LIMIT - 1}-${IDEA_LIMIT} trade ideas an investor could act on today: what to do, why, and the condition that ` +
      'would invalidate it. Name indices, sectors or assets, not individual price targets; any level you cite must appear in MARKET DATA.',
    'For the calendar list only events named in HEADLINES or MARKET DATA. Give the IST time only when it is stated there. ' +
      'Write "Today" only when the source says the event is today; otherwise write "Upcoming". Leave the calendar empty rather than guess an event.',
  ], {
    call: 'the house call for today in one or two sentences, under 40 words',
    ideas: [{ title: 'the idea in under 70 characters', thesis: '60-90 words: why', invalidation: 'the condition alone that would prove it wrong, e.g. "Nifty Bank closes below its 20-session average"' }],
    calendar: [{ when: 'HH:MM IST, Today or Upcoming', event: 'the event, under 80 characters', why: 'one sentence: why it matters for markets' }],
  });
}

/** The invalidation condition without a stock opening; the original text when stripping would leave nothing. */
function invalidationCondition(value) {
  const text = cleanText(value, 300);
  return text.replace(INVALIDATION_LEAD, '') || text;
}

/** A stated IST time, "Today" or "Upcoming"; anything else (weekday, date, guess) becomes "Upcoming". */
function calendarWhen(value) {
  const text = cleanText(value, 24);
  const time = text.match(STATED_TIME);
  if (time) return `${time[1]}:${time[2]} IST`;
  return /^today$/i.test(text) ? 'Today' : 'Upcoming';
}

function cleanIdea(idea) {
  const out = {
    title: cleanText(idea?.title, 120),
    thesis: cleanText(idea?.thesis, 900),
    invalidation: invalidationCondition(idea?.invalidation),
  };
  return out.title && out.thesis && out.invalidation ? out : null;
}

function cleanEvent(row) {
  const out = { when: calendarWhen(row?.when), event: cleanText(row?.event, 140), why: cleanText(row?.why, 300) };
  return out.event ? out : null;
}

/** The call, ideas and calendar from a desk reply; null when no complete idea survives. */
export function parseDesk(reply, { lenient = false } = {}) {
  const json = extractJson(reply, { repair: lenient });
  const ideas = (Array.isArray(json?.ideas) ? json.ideas : []).map(cleanIdea).filter(Boolean).slice(0, IDEA_LIMIT);
  if (ideas.length === 0) return null;
  const calendar = (Array.isArray(json?.calendar) ? json.calendar : []).map(cleanEvent).filter(Boolean).slice(0, CALENDAR_LIMIT);
  return { call: cleanText(json.call, 400), ideas, calendar };
}

/** The desk section (one call, retried once). `desk` is null when it failed; the page falls back to the watch list. */
export async function writeDesk({ askAI, env, ...context }) {
  const { parsed, attempts } = await callSection('Desk', { askAI, env }, deskPrompt(context), parseDesk);
  return { desk: parsed, replies: attempts };
}
