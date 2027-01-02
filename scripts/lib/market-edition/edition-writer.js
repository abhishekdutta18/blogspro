/**
 * Edition writer — turns the data, headlines and view-board consensus into a ~3,500-word edition.
 * Free-tier models cap a reply at ~4k output tokens, so the edition is written in three calls, each
 * about 1,100–1,300 words: (1) overview — title, summary and the market description by region;
 * (2) news — an analysis of each chosen story; (3) view — thesis, sector calls, risks, what to watch.
 * The overview is required; if the news or view call fails, those sections fall back to headlines
 * and the board's stance. The model never supplies the figures shown in tables or charts.
 */

import { cleanList, cleanText, extractJson } from './json-reply.js';

const STORY_LIMIT = 8;
export const SECTOR_CALLS = Object.freeze(['overweight', 'neutral', 'underweight']);

/** Voice and accuracy rules every writer shares. */
export const WRITER_RULES = Object.freeze([
  'You write for Indian investors. Voice: direct, data-driven, sceptical, no hype, no filler.',
  'Never mention the publication name. Never invent figures: every number you write must appear in MARKET DATA.',
  'Each quote is marked "live" or "closed, <day> session". Describe closed markets in the past tense for that ' +
    'session ("the S&P 500 fell 3.70% on Friday"); only "live" markets may be described as trading now.',
  'USD/INR falling means the rupee strengthened against the dollar; rising means it weakened.',
  'Index levels are points ("the Nifty 50 closed at 25,819.25"), never rupees, dollars or any currency. Use the ' +
    'unit MARKET DATA gives for every other instrument.',
  'Write rupee amounts with the ₹ sign and Indian digit grouping: "₹3,141.62 crore", "₹1.5 lakh crore", "₹92.53 per ' +
    'US$". Never "Rs", "INR 500" or "500 crore INR". For flows write "a net inflow of ₹3,141.62 crore" or "a net ' +
    'outflow of ₹272.53 crore", never "plus" or "minus".',
  'Plain verbs only: rose, fell, gained, eased, held. Never surge, plunge, soar, tumble or crash, and never underscore, ' +
    'interplay or "investors should". Say what the data shows or what to watch ("The level to watch is ..."). No em dashes.',
  'Write complete paragraphs of plain text. No markdown, no bullet characters, no headings inside strings.',
  'Every list holds one paragraph per string: fill each slot the shape shows, and keep each key exactly as shown.',
]);

const SHARED_RULES = Object.freeze([
  ...WRITER_RULES,
  'Word counts are minimums, not targets: a short paragraph fails the edition. Develop each point with the data, ' +
    'the cause and what it means for Indian investors until it reaches its count.',
]);

/**
 * A JSON-shape list with one slot per expected paragraph. Models copy the shape literally: a one-item example
 * (["4 paragraphs: ..."]) came back as one paragraph, or as one paragraph under each of india, india_2, ...
 */
/** Paragraphs the overview prompt asks for per section; also used to split a reply that put them all under india. */
const OVERVIEW_SLOTS = Object.freeze({ india: 4, global: 3, macro: 3 });
/** Paragraphs the view prompt asks for. */
const VIEW_SLOTS = Object.freeze({ thesis: 4, risks: 3 });
/**
 * Word floors per paragraph. Ranges ("100-140 words") came back at or under the low end from gpt-oss at low
 * reasoning (59-81 words per overview paragraph), so prompts state a minimum instead.
 */
// Risk paragraphs land near 60 words whether their floor is 75 or 90 (measured 30 Nov), so the floor stays at 75.
const MIN_WORDS = Object.freeze({ overview: 110, thesis: 120, risk: 75, story: 150, sector: 40 });
const slots = (count, minWords, what) => Array.from(
  { length: count },
  (_, i) => `paragraph ${i + 1} of ${count} (at least ${minWords} words): ${what}`,
);

/** Numbered headline list for prompts, with the feed summary when there is one. */
export function headlinesToText(headlines, { withSummary = false } = {}) {
  return headlines
    .map((h, i) => `[${i + 1}] ${h.title} (${h.source})${withSummary && h.summary ? `\n    ${h.summary}` : ''}`)
    .join('\n');
}

function boardToText(board) {
  if (!board?.consensus) return 'No analyst board view is available; form the view from the data.';
  const takes = board.takes.map((t) => `- ${t.persona}: ${t.stance} (conviction ${t.conviction}/5). ${t.points.join(' ')}`);
  return `House stance: ${board.consensus.stance} (board ${board.consensus.agreement}).\n${takes.join('\n')}`;
}

function prompt(context, task, shape, rules = SHARED_RULES) {
  return [
    ...rules,
    `Edition: ${context.edition.label}, ${context.dateLabel}. ${context.edition.focus}`,
    `MARKET DATA:\n${context.marketText}`,
    ...task,
    'Reply with JSON only, no prose around it, in exactly this shape:',
    JSON.stringify(shape),
  ].join('\n\n');
}

export function overviewPrompt(context) {
  return prompt(context, [
    `HEADLINES:\n${headlinesToText(context.headlines, { withSummary: true }) || 'None available.'}`,
    'Write the market description for this edition, at least 1,100 words in total.',
  ], {
    title: 'specific headline for this edition, under 90 characters',
    summary: '2-3 sentences: the most important takeaway',
    india: slots(OVERVIEW_SLOTS.india, MIN_WORDS.overview, 'Indian indices, breadth across the NSE sectors, volatility, what drove the move; use the NSE internals ' +
      '(advances and declines, delivery, FII and DII index-futures positioning, put-call ratio) when MARKET DATA has them, ' +
      'naming their session, and the NSDL FPI flows (net equity and debt investment, index and stock futures) when MARKET DATA ' +
      'has them, naming NSDL\'s reporting date and not presenting them as today\'s session'),
    global: slots(OVERVIEW_SLOTS.global, MIN_WORDS.overview, 'US, Europe and Asia, and what they mean for India'),
    macro: slots(OVERVIEW_SLOTS.macro, MIN_WORDS.overview, 'rupee, Indian G-Sec and US Treasury yields (moves in bp, the India-US spread and curve slopes), oil, gold and crypto, and their transmission to Indian assets'),
  });
}

export function newsPrompt(context) {
  return prompt(context, [
    `HEADLINES (numbered):\n${headlinesToText(context.headlines, { withSummary: true }) || 'None available.'}`,
    `Pick the ${STORY_LIMIT - 2}-${STORY_LIMIT} most market-relevant stories. For each, write one analysis of at least ${MIN_WORDS.story} words: ` +
      'what happened, why it matters for markets, which sectors or assets it affects, and what would change the picture. ' +
      'Use only facts in the headline and its summary; say so when the detail is not yet known.',
  ], { stories: [{ id: 'headline number', analysis: `at least ${MIN_WORDS.story} words` }] });
}

export function viewPrompt(context) {
  return prompt(context, [
    `ANALYST BOARD:\n${boardToText(context.board)}`,
    `HEADLINES:\n${headlinesToText(context.headlines) || 'None available.'}`,
    'Write the house view, at least 1,000 words in total. Keep the house stance given by the board.',
    `Sector calls must use sector names from the "NSE sectors" data and one of ${JSON.stringify(SECTOR_CALLS)}.`,
  ], {
    thesis: slots(VIEW_SLOTS.thesis, MIN_WORDS.thesis, 'the house stance and the evidence for it'),
    sectors: [{ name: 'NSE sector name', call: 'overweight | neutral | underweight', reason: `at least ${MIN_WORDS.sector} words` }],
    risks: slots(VIEW_SLOTS.risks, MIN_WORDS.risk, 'one thing that would prove the view wrong: the trigger, the level or data print that would confirm it, ' +
      'which sectors and assets it would hit, and how the house stance would change'),
    watch: Array.from({ length: 5 }, (_, i) => `thing to watch ${i + 1} of 5: one specific sentence`),
  });
}

const OVERVIEW_SECTIONS = Object.freeze(['india', 'global', 'macro']);
const SECTION_LIMITS = Object.freeze({ india: 5, global: 4, macro: 4 });
// A section key the model wrote as a list item instead of as a JSON key. Bare: 'macro=[' or '"global": ['.
// With text: 'macro: ["The rupee firmed…' (the key must be followed by a bracket or quote, so a sentence
// such as "Global: US stocks fell" is left alone as prose).
// Numbered keys count too: 'india_3' alone (no colon needed), or 'macro_2: ["The rupee…'.
const BARE_KEY = /^\s*["']?(india|global|macro)(?:[\s_-]*\d+)?["']?\s*(?:[:=]\s*[[{(]?\s*)?$/i;
const KEY_WITH_TEXT = /^\s*["']?(india|global|macro)(?:[\s_-]*\d+)?["']?\s*[:=]\s*(?:[[{(]\s*["']?|["'])(.+)$/i;
const TRAILING_JSON = /["'\]})\s,]+$/;

/** The section an item names and any text that came with it, or null for an ordinary paragraph. */
function readMarker(item) {
  if (typeof item !== 'string') return null;
  const bare = item.match(BARE_KEY);
  if (bare) return { section: bare[1].toLowerCase(), text: '' };
  const joined = item.match(KEY_WITH_TEXT);
  return joined ? { section: joined[1].toLowerCase(), text: joined[2].replace(TRAILING_JSON, '') } : null;
}

/**
 * The items under a list key, read from the plain key and any numbered keys ("india_2", "thesis 3", "Macro3") in
 * number order; a plain key counts as number 1. A string value counts as a one-item list.
 * @param {unknown} json
 * @param {string} key
 * @returns {unknown[]}
 */
function keyedItems(json, key) {
  if (!json || typeof json !== 'object') return [];
  const pattern = new RegExp(`^${key}(?:[\\s_-]*(\\d+))?$`, 'i');
  const found = [];
  for (const [rawKey, value] of Object.entries(json)) {
    const match = rawKey.trim().match(pattern);
    if (!match) continue;
    const items = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
    found.push({ order: match[1] ? Number(match[1]) : 1, items });
  }
  // Array sort is stable, so keys with the same number keep their order in the reply.
  return found.sort((a, b) => a.order - b.order).flatMap((entry) => entry.items);
}

/** Each overview section's items, plain and numbered keys merged. */
const sectionItems = (json) => Object.fromEntries(OVERVIEW_SECTIONS.map((k) => [k, keyedItems(json, k)]));

/**
 * The overview's section lists with misfiled paragraphs put back. An item that names a section ("macro=[")
 * starts that section: it and the items after it move there, after that section's own paragraphs. The key
 * itself is dropped so it can never be published. `moved` counts the paragraphs that changed section.
 */
export function regroupSections(json) {
  const own = Object.fromEntries(OVERVIEW_SECTIONS.map((k) => [k, []]));
  const shifted = Object.fromEntries(OVERVIEW_SECTIONS.map((k) => [k, []]));
  const items = sectionItems(json);
  let moved = 0;
  for (const key of OVERVIEW_SECTIONS) {
    let target = key;
    for (const item of items[key]) {
      const marker = readMarker(item);
      if (marker) target = marker.section;
      const text = marker ? marker.text : item;
      if (marker && !text) continue;
      if (target === key) own[key].push(text);
      else { shifted[target].push(text); moved += 1; }
    }
  }
  const sections = Object.fromEntries(OVERVIEW_SECTIONS.map((k) => [k, [...own[k], ...shifted[k]]]));
  return { sections, moved };
}

/** A section's cleaned paragraphs, logging any cut by its cap so a long or misfiled reply is visible. */
const cleanAll = (items) => cleanList(items, { limit: Number.MAX_SAFE_INTEGER, split: true });

/**
 * Sections with a flattened reply undone: when every paragraph sits under india (more than its cap) and global
 * and macro are empty, the paragraphs are dealt back out in the prompt's order and counts (4, 3, 3).
 * Sarvam did this on 27 Nov and in the 29 Nov weekly; the cap kept 5 of 10 and the other regions were empty.
 * @param {Record<string, unknown[]>} sections
 * @returns {Record<string, string[]>}
 */
function unflattenSections(sections) {
  const cleaned = Object.fromEntries(OVERVIEW_SECTIONS.map((k) => [k, cleanAll(sections[k])]));
  const { india, global, macro } = cleaned;
  if (india.length <= SECTION_LIMITS.india || global.length > 0 || macro.length > 0) return cleaned;
  const globalEnd = OVERVIEW_SLOTS.india + OVERVIEW_SLOTS.global;
  console.warn(`⚠️ [Edition] Overview: all ${india.length} paragraphs were under india; split them ${OVERVIEW_SLOTS.india}/${OVERVIEW_SLOTS.global}/${OVERVIEW_SLOTS.macro} by position`);
  return {
    india: india.slice(0, OVERVIEW_SLOTS.india),
    global: india.slice(OVERVIEW_SLOTS.india, globalEnd),
    macro: india.slice(globalEnd),
  };
}

function sectionList(sections, key) {
  const limit = SECTION_LIMITS[key];
  const all = cleanAll(sections[key]);
  if (all.length > limit) console.warn(`⚠️ [Edition] Overview ${key}: dropped ${all.length - limit} paragraph(s) over the cap of ${limit}`);
  return all.slice(0, limit);
}

/** Normalised overview, or null when unusable. `lenient` repairs a cut-off reply (last attempt only). */
export function parseOverview(reply, { lenient = false } = {}) {
  const json = extractJson(reply, { repair: lenient });
  const { sections: regrouped, moved } = regroupSections(json);
  const title = cleanText(json?.title, 120);
  if (moved > 0) console.warn(`⚠️ [Edition] Overview: moved ${moved} misfiled paragraph(s) back to their section`);
  const sections = unflattenSections(regrouped);
  const india = sectionList(sections, 'india');
  if (!title || india.length === 0) return null;
  return {
    title,
    summary: cleanText(json.summary, 600),
    india,
    global: sectionList(sections, 'global'),
    macro: sectionList(sections, 'macro'),
  };
}

/** Chosen stories mapped to real headlines (bad or duplicate ids dropped), or null when none survive. */
export function parseNews(reply, headlines, { lenient = false } = {}) {
  const json = extractJson(reply, { repair: lenient });
  const seen = new Set();
  const stories = (Array.isArray(json?.stories) ? json.stories : [])
    .map((s) => ({ index: Number.parseInt(s?.id, 10) - 1, analysis: cleanText(s?.analysis, 1800) }))
    .filter((s) => s.analysis && headlines[s.index] && !seen.has(s.index) && seen.add(s.index))
    .slice(0, STORY_LIMIT)
    .map((s) => ({ ...headlines[s.index], analysis: s.analysis }));
  return stories.length ? stories : null;
}

/** The view object itself when the model wrapped the whole reply in one key, as in {"view": {"thesis": [...]}}. */
function unwrapView(json) {
  if (!json || typeof json !== 'object' || keyedItems(json, 'thesis').length > 0) return json;
  const objects = Object.values(json).filter((v) => v && typeof v === 'object' && !Array.isArray(v));
  return objects.length === 1 ? objects[0] : json;
}

/** Normalised view; sector calls limited to known sectors and calls. Null when there is no thesis. */
export function parseView(reply, sectorNames, { lenient = false } = {}) {
  const json = unwrapView(extractJson(reply, { repair: lenient }));
  const thesis = cleanList(keyedItems(json, 'thesis'), { limit: 5, split: true });
  if (thesis.length === 0) return null;
  const known = new Map(sectorNames.map((n) => [n.toLowerCase(), n]));
  const seen = new Set();
  const sectors = (Array.isArray(json.sectors) ? json.sectors : [])
    .map((s) => ({
      name: known.get(String(s?.name || '').toLowerCase().trim()),
      call: String(s?.call || '').toLowerCase().trim(),
      reason: cleanText(s?.reason, 600),
    }))
    .filter((s) => s.name && SECTOR_CALLS.includes(s.call) && !seen.has(s.name) && seen.add(s.name));
  return {
    thesis,
    sectors,
    risks: cleanList(keyedItems(json, 'risks'), { limit: 4, split: true }),
    watch: cleanList(keyedItems(json, 'watch'), { limit: 6, max: 400 }),
  };
}

const MAX_ATTEMPTS = 2;
/**
 * Expected reply size per section, in tokens (about 1.5 per word of prose plus JSON keys and quotes). The router
 * skips nodes that cannot return this much (Groq's free Qwen: 1,000 output tokens a minute) and the pacer
 * reserves it, so a long reply is not mistaken for a short one.
 */
// desk: the daily report's whole brief in one call (daily-desk.js), about 900 words of JSON.
// brief: the 08:00 brief in one call (brief-writer.js), about 1,100 words of JSON.
export const SECTION_OUTPUT_TOKENS = Object.freeze({ overview: 2600, news: 2400, view: 2200, desk: 2000, brief: 2600 });

/** Below this share of its paragraphs' word floors, a section's first reply is asked for again. */
const SHORT_SECTION_RATIO = 0.75;
const DESK_MIN_IDEAS = 3;
const DESK_MIN_IDEA_WORDS = 40;
const BRIEF_MIN_WORDS = 800;
const wordCount = (text) => String(text || '').trim().split(/\s+/).filter(Boolean).length;
const sumWords = (texts) => texts.reduce((total, text) => total + wordCount(text), 0);

/**
 * Words written in a parsed section's paragraphs, and the sum of their floors. Floors count at least the paragraphs
 * the prompt asks for: on 30 Nov 22:00 IST Sarvam merged each list into one paragraph, which would otherwise have
 * lowered its own floor to a single paragraph's.
 */
const atLeast = Math.max;
const OVERVIEW_PARAGRAPHS = OVERVIEW_SLOTS.india + OVERVIEW_SLOTS.global + OVERVIEW_SLOTS.macro;
const SECTION_LENGTH = Object.freeze({
  overview: (s) => {
    const paragraphs = [...s.india, ...s.global, ...s.macro];
    return { written: sumWords(paragraphs), floor: atLeast(paragraphs.length, OVERVIEW_PARAGRAPHS) * MIN_WORDS.overview };
  },
  // Stories are counted as returned: a quiet feed can offer fewer than the prompt's 6-8, and stories are not merged.
  news: (stories) => ({ written: sumWords(stories.map((s) => s.analysis)), floor: stories.length * MIN_WORDS.story }),
  // The brief's ideas carry most of its prose; the prompt asks for 40-60 words each and at least three ideas.
  desk: (d) => ({ written: sumWords(d.ideas.map((i) => i.thesis)), floor: atLeast(d.ideas.length, DESK_MIN_IDEAS) * DESK_MIN_IDEA_WORDS }),
  brief: (b) => ({
    written: sumWords([...b.india, ...b.global, ...b.macro, ...b.news.map((s) => s.analysis), ...b.view.thesis, ...b.view.risks, ...b.view.sectors.map((s) => s.reason)]),
    floor: BRIEF_MIN_WORDS,
  }),
  view: (v) => ({
    written: sumWords([...v.thesis, ...v.risks]),
    floor: atLeast(v.thesis.length, VIEW_SLOTS.thesis) * MIN_WORDS.thesis + atLeast(v.risks.length, VIEW_SLOTS.risks) * MIN_WORDS.risk,
  }),
});

/** The section's length when it falls far below its floors, else null. */
function shortfall(section, parsed) {
  const length = SECTION_LENGTH[section](parsed);
  return length.written < length.floor * SHORT_SECTION_RATIO ? length : null;
}

/** The parsed section with more words; `current` wins ties and stands when there is no other. */
function longer(section, current, candidate) {
  if (!current) return candidate;
  return SECTION_LENGTH[section](candidate).written > SECTION_LENGTH[section](current).written ? candidate : current;
}

const tooShortNote = ({ written, floor }) => `YOUR PREVIOUS REPLY WAS TOO SHORT: its paragraphs came to ${written} words ` +
  `against a minimum of ${floor}. Write the whole section again in the same JSON shape, every paragraph at least ` +
  'its minimum.';

/**
 * One section, tried at most twice. A second attempt follows a failed call, an unusable reply, or a reply far under
 * its word floors (the second prompt says by how much); the longer usable reply is kept, so a failed retry never
 * loses the first. Returns the parsed section (or null) and every attempt's raw reply or error, so a bad render can
 * be diagnosed, or rebuilt, without paying for the calls again.
 */
async function callSection(name, { askAI, env }, text, parse) {
  const attempts = [];
  const section = name.toLowerCase();
  const outputTokens = SECTION_OUTPUT_TOKENS[section];
  let best = null;
  let prompt = text;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const isLast = attempt === MAX_ATTEMPTS;
    try {
      const reply = await askAI(prompt, { role: 'generate', env, responseFormat: 'json', outputTokens });
      attempts.push({ section, attempt, reply: String(reply ?? '') });
      // The last attempt also accepts a repaired (cut-off) reply rather than losing the section.
      const parsed = parse(reply, { lenient: isLast });
      if (!parsed) {
        console.warn(`⚠️ [Edition] ${name} attempt ${attempt}: reply was not valid JSON for this section`);
        continue;
      }
      best = longer(section, best, parsed);
      const short = shortfall(section, parsed);
      if (!short || isLast) return { parsed: best, attempts };
      console.warn(`⚠️ [Edition] ${name} attempt ${attempt}: ${short.written} words against floors of ${short.floor}; asking again`);
      prompt = `${text}\n\n${tooShortNote(short)}`;
    } catch (error) {
      attempts.push({ section, attempt, error: error.message });
      console.warn(`⚠️ [Edition] ${name} attempt ${attempt} failed: ${error.message}`);
      // A budget refusal will refuse again; retrying only adds log noise.
      if (error?.name === 'BudgetExceededError') break;
    }
  }
  return { parsed: best, attempts };
}

/**
 * Writes the edition text in three calls, one at a time. Returns `{ text, replies }`: `text` is null when the
 * overview fails (no commentary); missing news or view sections are null for the template's fallbacks.
 * `replies` lists every raw reply or error in call order.
 */
export async function writeEdition({ askAI, env, sectorNames = [], ...context }) {
  const io = { askAI, env };
  const overview = await callSection('Overview', io, overviewPrompt(context), parseOverview);
  if (!overview.parsed) {
    console.warn('⚠️ [Edition] Overview section failed twice; publishing without commentary');
    return { text: null, replies: overview.attempts };
  }
  const news = await callSection('News', io, newsPrompt(context), (r, opts) => parseNews(r, context.headlines, opts));
  const view = await callSection('View', io, viewPrompt(context), (r, opts) => parseView(r, sectorNames, opts));
  return {
    text: { ...overview.parsed, news: news.parsed, view: view.parsed },
    replies: [...overview.attempts, ...news.attempts, ...view.attempts],
  };
}

// Shared with the daily desk section (daily-desk.js), which uses the same rules, prompt shape and retry.
export { prompt as sectionPrompt, callSection, boardToText };
