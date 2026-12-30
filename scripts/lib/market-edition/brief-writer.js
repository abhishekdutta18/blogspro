/**
 * The 08:00 brief's writer: the whole brief in ONE call of about 1,000 words, so its prose, sector table and watchlist
 * are written together and cannot contradict each other. The three-section writer (edition-writer.js) repeated the same
 * figures in every section and ran to 3,400 words.
 * Returns the same text shape as the other editions, plus `invalidation` on each sector call. What the prompt forbids
 * and code can check is checked here: stories that talk about their own headline, and calls citing unsupplied figures.
 */
import { cleanList, cleanText, extractJson } from './json-reply.js';
import { WRITER_RULES, SECTOR_CALLS, boardToText, callSection, headlinesToText, parseNews, sectionPrompt } from './edition-writer.js';
import { eventWhen, upcomingEvents } from './event-calendar.js';
import { unsupportedNumbers } from './figure-check.js';

const SLOTS = Object.freeze({ india: 2, global: 1, macro: 1, stories: 3, thesis: 2, sectors: 6, risks: 2, watch: 4 });
const MIN_STORY_WORDS = 20;
const MAX_STORY_CHARS = 520;
const MAX_PARAGRAPH_CHARS = 750;
const MAX_REASON_CHARS = 260;
const SENTENCES = new Intl.Segmenter('en', { granularity: 'sentence' });

const BRIEF_RULES = Object.freeze([
  'This is a brief: 900 to 1,150 words in total. Each figure appears once in the prose; after that refer to the move, not the number. ' +
    'The tables already show every price, so write only what they cannot: cause, conflict between signals, and consequence.',
  'Explain a sector\'s move with its own members (India: index heavyweights) and inputs. Metal is steel, aluminium and zinc as well as copper. ' +
    'Energy is Reliance, power utilities and fuel retailers as well as oil producers, so crude alone never explains it or justifies a call on it.',
  'When the session range shows a reversal, that is the story: say so before the change from the previous close.',
  'Use NSE internals with the caveats MARKET DATA attaches to them: on an expiry session, delivery and open-interest changes are not evidence of conviction.',
  'Do not give a cause the data or headlines do not support; say the cause is not clear. A move under 5 bp in yields, or under 0.2% in a price, needs no explanation.',
  'Leave out any instrument that does not change the argument, crypto included. Give the level whenever you mention a moving average.',
]);

/** Headlines worth analysing: a title the feed cut short invites guessing at the rest. */
export const completeHeadlines = (headlines) => headlines.filter((h) => !/(?:\.{3}|…)\s*$/.test(h.title));

export function briefPrompt({ events = [], previousText = '', now, ...context }) {
  const calendar = events.map((e) => `- ${eventWhen(e, now)}: ${e.event}`).join('\n');
  const paragraph = (n, words, what) => Array.from({ length: n }, (_, i) => `paragraph ${i + 1} of ${n} (${words} words): ${what}`);
  return sectionPrompt(context, [
    `ANALYST BOARD:\n${boardToText(context.board)}`,
    `HEADLINES (numbered):\n${headlinesToText(context.headlines, { withSummary: true }) || 'None available.'}`,
    `CALENDAR (the only scheduled events you may name, with their times):\n${calendar || 'Nothing scheduled in the next week.'}`,
    ...(previousText ? [`SINCE THE LAST BRIEF:\n${previousText}`] : []),
    'Stories: pick those that add something the prices do not show. Say what happened, the mechanism, and who gains or loses. Never write ' +
      'about the headline, the article or what it leaves out. Skip market round-ups and any story you cannot explain from its title and summary.',
    `Sector calls: use names from the NSE sectors list, Nifty Bank and Nifty IT, and one of ${JSON.stringify(SECTOR_CALLS)}. Nifty Bank and Nifty IT must ` +
      'be among them. Call a sector for a reason that outlasts today: a one-day move alone is not a reason. Leave out sectors with nothing to say. ' +
      'Any preference stated in the view must appear here with the same call.',
    'Watch items: an event with its CALENDAR time, or a level from MARKET DATA with what crossing it would mean. Nothing that happens every day.',
  ], {
    title: 'specific headline for this edition, under 90 characters',
    summary: 'one or two sentences: the takeaway and why it matters, not a list of prices',
    india: paragraph(SLOTS.india, '80-100', 'what moved the index, which members did it, and whether breadth and positioning agree'),
    global: paragraph(SLOTS.global, '90-110', 'what the overseas sessions change for India'),
    macro: paragraph(SLOTS.macro, '90-110', 'rupee, yields and crude (use crude in rupees) and which Indian sectors that reaches'),
    stories: [{ id: 'headline number', analysis: '45-60 words' }, `up to ${SLOTS.stories}`],
    thesis: paragraph(SLOTS.thesis, '60-80', 'the house stance, the best evidence for it and the strongest argument against it'),
    sectors: [{ name: 'sector name', call: 'overweight | neutral | underweight', reason: '20-30 words', invalidation: 'the level or event that would prove this call wrong, 8-18 words' }],
    risks: paragraph(SLOTS.risks, '35-50', 'one trigger with its level or time, and how the stance would change'),
    watch: Array.from({ length: SLOTS.watch }, (_, i) => `watch item ${i + 1} of ${SLOTS.watch}`),
  }, [...WRITER_RULES, ...BRIEF_RULES]);
}

const wordCount = (text) => text.split(/\s+/).filter(Boolean).length;

/** A story's analysis without the sentences about its own headline, or '' when too little is left. */
export function withoutHeadlineTalk(analysis) {
  const kept = [...SENTENCES.segment(analysis)].map((s) => s.segment).filter((s) => !/\bheadlines?\b|\bthe article\b/i.test(s)).join('').trim();
  return wordCount(kept) >= MIN_STORY_WORDS ? kept : '';
}

function briefSectors(items, sectorNames, dataText) {
  const known = new Map(sectorNames.map((n) => [n.toLowerCase(), n]));
  const seen = new Set();
  return (Array.isArray(items) ? items : [])
    .map((s) => ({
      name: known.get(String(s?.name || '').toLowerCase().trim()),
      call: String(s?.call || '').toLowerCase().trim(),
      reason: cleanText(s?.reason, MAX_REASON_CHARS),
      invalidation: cleanText(s?.invalidation, MAX_REASON_CHARS),
    }))
    .filter((s) => s.name && SECTOR_CALLS.includes(s.call) && s.reason && s.invalidation && !seen.has(s.name) && seen.add(s.name))
    .filter((s) => unsupportedNumbers(`${s.reason} ${s.invalidation}`, dataText).length === 0)
    .slice(0, SLOTS.sectors);
}

/** The brief as edition text, or null without a title, an India paragraph, a thesis or any usable sector call. */
export function parseBrief(reply, { headlines = [], sectorNames = [], dataText = '', lenient = false } = {}) {
  const json = extractJson(reply, { repair: lenient });
  const list = (key) => cleanList(json?.[key], { limit: SLOTS[key], max: MAX_PARAGRAPH_CHARS });
  const title = cleanText(json?.title, 120);
  const [india, thesis] = [list('india'), list('thesis')];
  const sectors = briefSectors(json?.sectors, sectorNames, dataText);
  if (!title || india.length === 0 || thesis.length === 0 || sectors.length === 0) return null;
  const stories = parseNews(JSON.stringify({ stories: json.stories }), headlines) || [];
  const news = stories
    .map((s) => ({ ...s, analysis: withoutHeadlineTalk(cleanText(s.analysis, MAX_STORY_CHARS)) }))
    .filter((s) => s.analysis)
    .slice(0, SLOTS.stories);
  return {
    title,
    summary: cleanText(json.summary, 400),
    india,
    global: list('global'),
    macro: list('macro'),
    news,
    view: { thesis, sectors, risks: list('risks'), watch: list('watch').filter((w) => unsupportedNumbers(w, dataText).length === 0) },
  };
}

/** Writes the brief: `{ text, replies }`, with `text` null when both attempts were unusable. */
export async function writeBrief({ askAI, env, sectorNames = [], now = new Date(), previousText = '', ...context }) {
  const headlines = completeHeadlines(context.headlines || []);
  const events = upcomingEvents(now);
  const text = briefPrompt({ ...context, headlines, events, previousText, now });
  // The prompt itself is the data a figure may come from: market data, headlines, calendar and the last brief.
  const parse = (reply, opts) => parseBrief(reply, { ...opts, headlines, sectorNames, dataText: text });
  const { parsed, attempts } = await callSection('Brief', { askAI, env }, text, parse);
  return { text: parsed, replies: attempts };
}
