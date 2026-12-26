/**
 * The pre-open note. Code writes the facts (preopen-sentences.js), what they say read together (preopen-readings.js)
 * and the view (preopen-view.js). The model is left the two things that need reading rather than arithmetic:
 * which way to lean on a few sectors, and why a news story matters. Its text is checked twice, by rule and
 * against the facts, and the note stands without it.
 */
import { sectionPrompt, boardToText, headlinesToText, SECTOR_CALLS } from './edition-writer.js';
import { extractJson, cleanText as cleanField } from './json-reply.js';
import { factBlocks, factSummary } from './preopen-sentences.js';
import { cleanText, wordsIn } from './preopen-checks.js';
import { stanceProblem, MIN_SECTOR_CALLS } from './preopen-view-rules.js';
import { verifySentences } from './preopen-verify.js';
import { viewFromData, calendarReasons, sectorAgainstIndex, contradictsMove, titleFrom } from './preopen-view.js';

const ATTEMPTS = 2;
const OUTPUT_TOKENS = 1500;
const STORY_CHARS = 300;
const MAX_CALLS = 4;
const MAX_STORIES = 3;
const SECTIONS = Object.freeze(['india', 'global', 'macro']);

const factText = (blocks) => blocks.map((b) => [b.facts, b.reading].filter(Boolean).join(' ')).join('\n');

const taskFor = ({ blocks, board, headlines }) => [
  `The body of this pre-open note is already written:\n${factText(blocks)}`,
  `ANALYST BOARD, the house stance:\n${boardToText(board)}`,
  'In "sectors" give 3 to 4 calls (overweight, neutral or underweight) on NSE sector names from the facts. The calls must fit the stance, and must not be overweight on a sector that did clearly worse than the Nifty 50 or underweight on one that did clearly better.',
  ...(headlines.length ? [
    `HEADLINES (numbered):\n${headlinesToText(headlines, { withSummary: true })}`,
    'In "stories", choose the 3 headlines that matter most to someone trading Indian shares today; skip market round-ups and "what to watch" lists. For each write one sentence naming the Indian sector or type of company it reaches and how. Use only what the headline and its summary say. No figures.',
  ] : []),
];

const shapeFor = ({ headlines }) => ({
  sectors: [{ name: 'sector name', call: 'overweight | neutral | underweight' }],
  ...(headlines.length ? { stories: [{ id: 'headline number', analysis: '...' }] } : {}),
});

const rows = (value) => (Array.isArray(value) ? value : []);

function sectorCalls(value, { markets, board }, problems) {
  const names = new Map((markets.find((g) => g.id === 'sectors')?.quotes ?? []).filter((q) => q.ok).map((q) => [q.name.toLowerCase(), q.name]));
  const picked = new Set();
  const calls = rows(value).flatMap((row) => {
    const name = names.get(String(row?.name || '').toLowerCase().trim());
    const call = String(row?.call || '').toLowerCase().trim();
    const against = name && sectorAgainstIndex(markets, name);
    if (!against || !SECTOR_CALLS.includes(call) || picked.has(name)) return [];
    if (contradictsMove(call, against.gap)) {
      problems.push({ text: `${name}: ${call}`, problem: `The call goes against the data. ${against.text}` });
      return [];
    }
    picked.add(name);
    return [{ name, call, reason: against.text }];
  }).slice(0, MAX_CALLS);
  const issue = stanceProblem(calls, board?.consensus?.stance ?? null);
  if (issue) problems.push({ text: '(sector calls)', problem: issue });
  if (calls.length < Math.min(MIN_SECTOR_CALLS, names.size)) problems.push({ text: '(sector calls)', problem: `Give at least ${MIN_SECTOR_CALLS} calls that fit the data.` });
  return issue ? [] : calls;
}

/** The reply's usable parts. A story whose sentence is rejected is left out rather than printed without one. */
async function review(json, context) {
  const { headlines, marketText, blocks, askAI, env } = context;
  const problems = [];
  const seen = new Set();
  const picked = new Set();
  const stories = rows(json.stories).flatMap((row) => {
    const headline = headlines[Number.parseInt(row?.id, 10) - 1];
    if (!headline || picked.has(headline.title)) return [];
    picked.add(headline.title);
    const analysis = cleanText(cleanField(row.analysis, STORY_CHARS), marketText, { label: 'a story', problems, seen, allowSources: true });
    return analysis ? [{ ...headline, analysis }] : [];
  }).slice(0, MAX_STORIES);
  const texts = Object.fromEntries(stories.map((s, i) => [`story${i}`, s.analysis]));
  const facts = [factText(blocks), ...stories.map((s) => `Headline: ${s.title}. ${s.summary ?? ''}`)].join('\n');
  const verified = await verifySentences(texts, { askAI, env, facts });
  const sectors = sectorCalls(json.sectors, context, problems);
  const kept = stories.flatMap((s, i) => (verified.texts[`story${i}`] ? [{ ...s, analysis: verified.texts[`story${i}`] }] : []));
  if (kept.length < Math.min(2, headlines.length)) problems.push({ text: '(stories)', problem: 'Choose 3 stories, each with one sentence that holds.' });
  return { value: { sectors, stories: kept }, problems: [...problems, ...verified.problems] };
}

const retryNote = (problems) => `YOUR PREVIOUS REPLY HAD PARTS THAT CANNOT BE PUBLISHED:\n${problems
  .map((p) => `- "${p.text.slice(0, 100)}": ${p.problem}`).join('\n')}\nWrite the whole reply again in the same JSON shape and fix every one.`;

const longer = (a, b) => (b.length > a.length ? b : a);
const merge = (a, b) => (a ? { sectors: longer(a.sectors, b.sectors), stories: longer(a.stories, b.stories) } : b);

/** `{ sectors, stories }`, each empty when the model gave nothing usable. */
async function modelParts(context) {
  const { askAI, env, edition, dateLabel } = context;
  const base = sectionPrompt({ edition, dateLabel, marketText: 'See the note below.', headlines: [] }, taskFor(context), shapeFor(context));
  let prompt = base;
  let parts = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const json = extractJson(await askAI(prompt, { role: 'generate', env, responseFormat: 'json', outputTokens: OUTPUT_TOKENS }), { repair: attempt === ATTEMPTS });
      if (!json) continue;
      const { value, problems } = await review(json, context);
      parts = merge(parts, value);
      if (!problems.length) break;
      prompt = `${base}\n\n${retryNote(problems)}`;
    } catch (error) {
      console.warn(`⚠️ [Preopen] Writer attempt ${attempt} failed: ${error.message}`);
    }
  }
  return parts ?? { sectors: [], stories: [] };
}

export const noteLength = (note) => wordsIn([
  ...SECTIONS.flatMap((k) => note[k]), ...note.thesis, ...note.risks, ...note.watch,
  ...note.sectors.map((s) => s.reason), ...note.stories.map((s) => s.analysis), ...note.calendar.map((c) => c.why),
].join(' '));

/** @returns {Promise<null | object>} the note, or null without an Indian close to write about */
export async function writePreopenNote({ askAI, env, edition, dateLabel, now, markets, internals = null, fpi = null, marketText, events = [], board = null, headlines = [] }) {
  const data = { markets, internals, fpi, events, now: now.getTime() };
  const blocks = factBlocks(data);
  if (!blocks.some((b) => b.key === 'close')) return null;
  const parts = await modelParts({ askAI, env, edition, dateLabel, blocks, markets, board, headlines, marketText });
  const paragraphs = Object.fromEntries(SECTIONS.map((section) => [section,
    blocks.filter((b) => b.section === section).map((b) => [b.facts, b.reading].filter(Boolean).join(' '))]));
  return { ...parts, title: titleFrom(data), summary: factSummary(data), ...paragraphs, ...viewFromData(data, board?.consensus?.stance ?? null), calendar: calendarReasons(events) };
}
