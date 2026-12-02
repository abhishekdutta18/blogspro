/**
 * Daily desk — the 05:30 IST daily strategy report as a compact pre-open brief (~900 words).
 * The whole brief is written in ONE call, so the model sees every section at once and can say each point
 * once (the old four-call report re-argued the same themes in four to six places and ran to ~4,800 words).
 * Every figure on the page — tiles, levels, sector moves — is computed from quote and history data here or in
 * daily-desk-template.js; the model only writes the call, recap, sector reasons, ideas, calendar and story notes.
 */

import { cleanList, cleanText, extractJson } from './json-reply.js';
import { boardToText, callSection, headlinesToText, sectionPrompt, SECTOR_CALLS } from './edition-writer.js';

/** Histories the desk needs for its levels panel. */
export const DESK_HISTORY_INSTRUMENTS = Object.freeze([
  Object.freeze({ symbol: '^NSEI', name: 'Nifty 50' }),
  Object.freeze({ symbol: '^NSEBANK', name: 'Nifty Bank' }),
  Object.freeze({ symbol: '^GSPC', name: 'S&P 500' }),
]);

const AVERAGE_SESSIONS = 20;
const MIN_POINTS = 2;
const RECAP_LIMIT = 4;
const SECTOR_LIMIT = 8;
const IDEA_LIMIT = 4;
const CALENDAR_LIMIT = 6;
const STORY_LIMIT = 6;
const STATED_TIME = /^(\d{1,2}):(\d{2})\s*IST$/i;
/** Stock openings models put before the condition ("The thesis invalidates if …"); the page supplies its own label. */
// A quote this much newer than the last daily candle belongs to a later session (a session lasts under 7 hours).
const NEW_SESSION_MS = 18 * 3_600_000;
const INVALIDATION_LEAD = /^(?:(?:the|this|our)\s+(?:[a-z-]+\s+){0,2}?(?:thesis|idea|trade|call|view|position|setup|hedge|bet)\s+)?(?:(?:is|would\s+be|will\s+be)\s+)?(?:(?:invalidated|invalidates|wrong|fails)\s+)?(?:if|when)\s+/i;

/**
 * History points ending on the live quote. Yahoo's one-month series can stop a session before the quote (the
 * 2 Dec report's levels said 26,150.55 while the tile said 25,893.25), so a quote from a later session is
 * appended and one from the same session replaces that session's close. An older quote changes nothing.
 */
export function withLatestClose(points, quote) {
  const last = points[points.length - 1];
  if (!last || !quote?.ok || !Number.isFinite(quote.price) || !Number.isFinite(quote.asOf) || quote.asOf <= last.t) return points;
  const latest = { t: quote.asOf, close: quote.price };
  return quote.asOf - last.t >= NEW_SESSION_MS ? [...points, latest] : [...points.slice(0, -1), latest];
}

/**
 * One row per history with enough data: last close, one-month high and low, the average of the last
 * 20 sessions (or every session when there are fewer), the last close's distance from it in %, and the closes.
 * `quotes` (symbol → live quote) brings each series up to the latest session.
 * @param {Array<{ symbol?: string, name: string, points: Array<{ t: number, close: number }> }>} histories
 * @param {Map<string, { ok: boolean, price: number, asOf: number }>} [quotes]
 */
export function keyLevels(histories, quotes = new Map()) {
  if (!Array.isArray(histories)) return [];
  return histories
    .filter((h) => Array.isArray(h?.points) && h.points.length >= MIN_POINTS)
    .map((h) => {
      const closes = withLatestClose(h.points, quotes.get(h.symbol)).map((p) => p.close);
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
        closes,
      };
    });
}

/** The brief's prompt: one call for the whole report. */
export function deskPrompt(context) {
  return sectionPrompt(context, [
    `ANALYST BOARD:\n${boardToText(context.board)}`,
    `HEADLINES (numbered):\n${headlinesToText(context.headlines || [], { withSummary: true }) || 'None available.'}`,
    'Write the pre-open brief for the Indian session ahead, about 900 words in total. Keep the house stance given by the board.',
    'Say each point once. The recap states what moved; the ideas state what to do and why; the story notes add only what ' +
      'the recap and ideas do not. Never restate the same move, level or theme in two places.',
    'The page shows every price and move in tiles and charts, so the recap explains what drove them rather than listing figures, ' +
      'and sector reasons say why, without repeating the sector name or its move.',
    `Give 3-${IDEA_LIMIT} trade ideas an investor could act on today. Name indices, sectors or assets, not individual price ` +
      'targets; any level you cite must appear in MARKET DATA.',
    `Give 4-6 sector calls. Sector names must come from the "NSE sectors" data; calls must be one of ${JSON.stringify(SECTOR_CALLS)}.`,
    'For the calendar list only events named in HEADLINES or MARKET DATA. Give the IST time only when it is stated there. ' +
      'Write "Today" only when the source says the event is today; otherwise write "Upcoming". Leave the calendar empty rather than guess an event.',
    `Pick the ${STORY_LIMIT - 1}-${STORY_LIMIT} most market-relevant headlines and say in one sentence why each matters.`,
  ], {
    title: 'specific headline for this report, under 90 characters',
    call: 'the house call for today in one or two sentences, under 40 words',
    recap: ['3 sentences of under 30 words each: what drove the last Indian session, the last US and Asian closes, and rupee/yields/oil'],
    sectors: [{ name: 'NSE sector name', call: 'overweight | neutral | underweight', reason: 'under 20 words, without repeating the sector name or its move' }],
    ideas: [{ title: 'the idea in under 70 characters', thesis: '40-60 words: why', invalidation: 'the condition alone that would prove it wrong, e.g. "Nifty Bank closes below its 20-session average"' }],
    calendar: [{ when: 'HH:MM IST, Today or Upcoming', event: 'the event, under 80 characters', why: 'one sentence: why it matters for markets' }],
    stories: [{ id: 'headline number', why: 'one sentence of under 30 words: why it matters for markets' }],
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
    thesis: cleanText(idea?.thesis, 700),
    invalidation: invalidationCondition(idea?.invalidation),
  };
  return out.title && out.thesis && out.invalidation ? out : null;
}

function cleanEvent(row) {
  const out = { when: calendarWhen(row?.when), event: cleanText(row?.event, 140), why: cleanText(row?.why, 300) };
  return out.event ? out : null;
}

/** Sector calls limited to known sectors and calls, one per sector; any sector name when no list is given. */
function cleanSectors(list, sectorNames) {
  const known = new Map(sectorNames.map((n) => [n.toLowerCase(), n]));
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .map((s) => {
      const raw = cleanText(s?.name, 60);
      return { name: known.size ? known.get(raw.toLowerCase()) : raw, call: cleanText(s?.call, 20).toLowerCase(), reason: cleanText(s?.reason, 240) };
    })
    .filter((s) => s.name && SECTOR_CALLS.includes(s.call) && !seen.has(s.name) && seen.add(s.name))
    .slice(0, SECTOR_LIMIT);
}

/** Chosen stories mapped to real headlines (bad or duplicate ids dropped). */
function cleanStories(list, headlines) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .map((s) => ({ index: Number.parseInt(s?.id, 10) - 1, why: cleanText(s?.why, 300) }))
    .filter((s) => headlines[s.index] && !seen.has(s.index) && seen.add(s.index))
    .slice(0, STORY_LIMIT)
    .map((s) => ({ ...headlines[s.index], why: s.why }));
}

/** The brief from a desk reply; null when it has no title or no complete idea. */
export function parseDesk(reply, { headlines = [], sectorNames = [], lenient = false } = {}) {
  const json = extractJson(reply, { repair: lenient });
  const title = cleanText(json?.title, 120);
  const ideas = (Array.isArray(json?.ideas) ? json.ideas : []).map(cleanIdea).filter(Boolean).slice(0, IDEA_LIMIT);
  if (!title || ideas.length === 0) return null;
  return {
    title,
    call: cleanText(json.call, 400),
    recap: cleanList(json.recap, { limit: RECAP_LIMIT, max: 400 }),
    sectors: cleanSectors(json.sectors, sectorNames),
    ideas,
    calendar: (Array.isArray(json.calendar) ? json.calendar : []).map(cleanEvent).filter(Boolean).slice(0, CALENDAR_LIMIT),
    stories: cleanStories(json.stories, headlines),
  };
}

/** Every model-written string in the brief, for the word count. */
export function deskWords(desk) {
  if (!desk) return [];
  return [
    desk.title, desk.call, desk.recap,
    desk.sectors.map((s) => s.reason),
    desk.ideas.map((i) => [i.title, i.thesis, i.invalidation]),
    desk.calendar.map((e) => [e.event, e.why]),
    desk.stories.map((s) => s.why),
  ];
}

/** The brief (one call, retried once). `desk` is null when both attempts failed. */
export async function writeDesk({ askAI, env, sectorNames = [], ...context }) {
  const parse = (reply, opts) => parseDesk(reply, { ...opts, headlines: context.headlines || [], sectorNames });
  const { parsed, attempts } = await callSection('Desk', { askAI, env }, deskPrompt(context), parse);
  return { desk: parsed, replies: attempts };
}
