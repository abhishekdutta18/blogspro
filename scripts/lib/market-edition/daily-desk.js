/**
 * Daily desk — the daily strategy report (08:30 pre-open, 12:00 midday IST) as a compact brief (~900 words).
 * The whole brief is written in ONE call, so the model sees every section at once and can say each point
 * once (the old four-call report re-argued the same themes in four to six places and ran to ~4,800 words).
 * Every figure on the page — tiles, levels, sector moves — is computed from quote and history data here or in
 * daily-desk-template.js; the model only writes the call, recap, sector reasons, ideas, calendar reasons and story notes. The calendar's events
 * and dates come from event-calendar.js (official schedules), never from the model.
 */

import { unsupportedNumbers } from './figure-check.js';
import { cleanList, cleanText, extractJson } from './json-reply.js';
import { boardToText, callSection, headlinesToText, sectionPrompt, SECTOR_CALLS } from './edition-writer.js';
import { eventWhen, upcomingEvents } from './event-calendar.js';
import { withLatestClose } from './market-data.js';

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
const CALENDAR_LIMIT = 8;
const STORY_LIMIT = 6;
const IST_CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const NSE_OPEN_MINUTE = 9 * 60 + 15;
const NSE_CLOSE_MINUTE = 15 * 60 + 30;
/** Stock openings models put before the condition ("The thesis invalidates if …"); the page supplies its own label. */
const INVALIDATION_LEAD = /^(?:(?:the|this|our)\s+(?:[a-z-]+\s+){0,2}?(?:thesis|idea|trade|call|view|position|setup|hedge|bet)\s+)?(?:(?:is|would\s+be|will\s+be)\s+)?(?:(?:invalidated|invalidates|wrong|fails)\s+)?(?:if|when)\s+/i;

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

const levelNumber = (value) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** The key levels as MARKET DATA text, so a level the model cites in a trade idea is one it was actually given. */
export function levelsToText(levels) {
  if (!levels.length) return '';
  const lines = levels.map((l) => `- ${l.name}: last close ${levelNumber(l.last)}; 1-month low ${levelNumber(l.low)}; ` +
    `20-session average ${levelNumber(l.average)}; 1-month high ${levelNumber(l.high)}`);
  return `KEY LEVELS (closes):\n${lines.join('\n')}`;
}

/** Names of the instruments that get KEY LEVELS, for the prompt ("Nifty 50, Nifty Bank and S&P 500"). */
const LEVEL_NAMES = DESK_HISTORY_INSTRUMENTS.map((i) => i.name).join(', ').replace(/, ([^,]*)$/, ' and $1');

/**
 * Trade ideas name a level, never a number. Left to cite "any level in MARKET DATA", the writer rounds to chart-style
 * levels ("above 25,800") or makes them up for instruments that have no KEY LEVELS (sectors, oil); the figure check
 * then drops the idea, and the whole brief when every idea goes (21 Dec 2026: 4 of 4, then 2 of 4 on the retry).
 */
const IDEA_LEVEL_RULE = 'Never write a price level in a trade idea: no targets, supports, resistances or round numbers such as ' +
  '"above 25,800". Tie each idea and its invalidation to a named level from KEY LEVELS (last close, 1-month high, 1-month low, ' +
  `20-session average), e.g. "Nifty Bank closes below its 20-session average". Only ${LEVEL_NAMES} have KEY LEVELS; for ` +
  'sectors, commodities, currencies and anything else, use direction or a move given in MARKET DATA, not a price. ' +
  'An idea with a figure that is not in MARKET DATA is dropped.';

/**
 * When the brief is written, which sets its framing. It runs at 08:30 and 12:00 IST: before the NSE opens it is a
 * pre-open brief; while the NSE is open on a weekday (09:15-15:30 IST) Indian quotes are live, so it is a midday brief.
 * Exchange holidays are not known here; on one the quotes are marked closed and the pre-open framing still reads true.
 */
export const DESK_MOMENTS = Object.freeze({
  preopen: Object.freeze({
    id: 'preopen',
    brief: 'pre-open brief for the Indian session ahead',
    recap: 'what drove the last Indian session, the last US and Asian closes, and rupee/yields/oil',
    heading: 'Markets overnight',
    note: '',
  }),
  midday: Object.freeze({
    id: 'midday',
    brief: 'midday brief for the rest of the Indian session',
    focus: 'Daily strategy note, written at midday IST while the Indian market is open. Indian quotes marked "live" are moves ' +
      'since the previous close and not final. Say what has moved since the open and whether the morning picture is holding, ' +
      'then set out positioning for the afternoon and the events still ahead.',
    recap: 'what is driving the Indian session so far (live), the last US close and Asia today, and rupee/yields/oil',
    heading: 'Markets so far today',
    note: ' Indian quotes are live at publication.',
  }),
});

/** The brief's moment for a run at `now`. */
export function deskMoment(now = new Date()) {
  const parts = Object.fromEntries(IST_CLOCK.formatToParts(now).map((p) => [p.type, p.value]));
  const minute = (Number(parts.hour) % 24) * 60 + Number(parts.minute);
  const weekday = !['Sat', 'Sun'].includes(parts.weekday);
  return weekday && minute >= NSE_OPEN_MINUTE && minute < NSE_CLOSE_MINUTE ? DESK_MOMENTS.midday : DESK_MOMENTS.preopen;
}

/** The brief's prompt: one call for the whole report, framed for its moment (pre-open unless given). */
export function deskPrompt({ moment = DESK_MOMENTS.preopen, events = [], now = new Date(), ...context }) {
  const framed = moment.focus ? { ...context, edition: { ...context.edition, focus: moment.focus } } : context;
  return sectionPrompt(framed, [
    `ANALYST BOARD:\n${boardToText(context.board)}`,
    `HEADLINES (numbered):\n${headlinesToText(context.headlines || [], { withSummary: true }) || 'None available.'}`,
    `CALENDAR (fixed, from official schedules):\n${calendarToText(events, now)}`,
    `Write the ${moment.brief}, about 900 words in total. Keep the house stance given by the board.`,
    'Say each point once. The recap states what moved; the ideas state what to do and why; the story notes add only what ' +
      'the recap and ideas do not. Never restate the same move, level or theme in two places.',
    'The page shows every price and move in tiles and charts, so the recap explains what drove them rather than listing figures, ' +
      'and sector reasons say why, without repeating the sector name or its move.',
    `Give 3-${IDEA_LIMIT} trade ideas an investor could act on today. Name indices, sectors or assets.`,
    IDEA_LEVEL_RULE,
    `Give 4-6 sector calls. Sector names must come from the "NSE sectors" data; calls must be one of ${JSON.stringify(SECTOR_CALLS)}.`,
    'The calendar is fixed: for the CALENDAR events that matter most, give the event id and one sentence on why it matters ' +
      'for markets. Do not add events or dates; an id that is not in CALENDAR is dropped.',
    `Pick the ${STORY_LIMIT - 1}-${STORY_LIMIT} most market-relevant headlines and say in one sentence why each matters.`,
  ], {
    title: 'specific headline for this report, under 90 characters',
    call: 'the house call for today in one or two sentences, under 40 words',
    recap: [`3 sentences of under 30 words each: ${moment.recap}`],
    sectors: [{ name: 'NSE sector name', call: 'overweight | neutral | underweight', reason: 'under 20 words, without repeating the sector name or its move' }],
    ideas: [{ title: 'the idea in under 70 characters, with no price level', thesis: '40-60 words: why', invalidation: 'the condition alone that would prove it wrong, e.g. "Nifty Bank closes below its 20-session average"' }],
    calendar: [{ id: 'CALENDAR event id', why: 'one sentence: why it matters for markets' }],
    stories: [{ id: 'headline number', why: 'one sentence of under 30 words: why it matters for markets' }],
  });
}

/** The invalidation condition without a stock opening; the original text when stripping would leave nothing. */
function invalidationCondition(value) {
  const text = cleanText(value, 300);
  return text.replace(INVALIDATION_LEAD, '') || text;
}

/** The fixed calendar as prompt lines: "[id] when: event". */
function calendarToText(events, now) {
  return events.length ? events.map((e) => `[${e.id}] ${eventWhen(e, now)}: ${e.event}`).join('\n') : 'None in the next 7 days.';
}

function cleanIdea(idea) {
  const out = {
    title: cleanText(idea?.title, 120),
    thesis: cleanText(idea?.thesis, 700),
    invalidation: invalidationCondition(idea?.invalidation),
  };
  return out.title && out.thesis && out.invalidation ? out : null;
}

/**
 * Whether every figure in an idea is in the data the model was shown. Without data text (older callers, tests) nothing
 * is checked. An idea citing an invented level ("closes below 63,200") is dropped, not edited: its logic rests on it.
 */
function figuresSupported(idea, dataText) {
  if (!dataText) return true;
  const bad = unsupportedNumbers(`${idea.title} ${idea.thesis} ${idea.invalidation}`, dataText);
  if (bad.length) console.warn(`⚠️ [Desk] Dropped trade idea "${idea.title}": figures not in the data (${bad.join(', ')})`);
  return bad.length === 0;
}

/** Every fixed event, in time order, with the model's reason attached by id (unknown ids and invented events dropped). */
function calendarRows(list, events, now) {
  const why = new Map((Array.isArray(list) ? list : []).map((row) => [cleanText(row?.id, 60), cleanText(row?.why, 300)]));
  return events.slice(0, CALENDAR_LIMIT).map((e) => ({ when: eventWhen(e, now), event: e.event, why: why.get(e.id) || '' }));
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
export function parseDesk(reply, { headlines = [], sectorNames = [], events = [], now = new Date(), lenient = false, dataText = '' } = {}) {
  const json = extractJson(reply, { repair: lenient });
  const title = cleanText(json?.title, 120);
  const complete = (Array.isArray(json?.ideas) ? json.ideas : []).map(cleanIdea).filter(Boolean);
  const ideas = complete.filter((i) => figuresSupported(i, dataText)).slice(0, IDEA_LIMIT);
  if (complete.length > 0 && ideas.length === 0) {
    console.warn(`⚠️ [Desk] all ${complete.length} trade idea(s) cited figures not in the data; the brief is rejected`);
  }
  if (!title || ideas.length === 0) return null;
  return {
    title,
    call: cleanText(json.call, 400),
    recap: cleanList(json.recap, { limit: RECAP_LIMIT, max: 400 }),
    sectors: cleanSectors(json.sectors, sectorNames),
    ideas,
    calendar: calendarRows(json.calendar, events, now),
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
    desk.calendar.map((e) => e.why),
    desk.stories.map((s) => s.why),
  ];
}

/** The brief (one call, retried once). `desk` is null when both attempts failed. */
export async function writeDesk({ askAI, env, sectorNames = [], now = new Date(), ...context }) {
  const events = upcomingEvents(now);
  const parse = (reply, opts) => parseDesk(reply, { ...opts, headlines: context.headlines || [], sectorNames, events, now, dataText: context.marketText || '' });
  const { parsed, attempts } = await callSection('Desk', { askAI, env }, deskPrompt({ ...context, events, now }), parse);
  return { desk: parsed, replies: attempts };
}
