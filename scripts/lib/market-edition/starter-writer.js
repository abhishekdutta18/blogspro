/**
 * Writer stage for the morning starter: one model call that explains the table in plain desk prose, then three
 * code checks before anything is published.
 *  1. Allowlisted sections: the model chooses which of a fixed set of headings to use; any other heading is dropped.
 *  2. Numbers: every figure in a paragraph must appear in the data the model was given (table, readings or the
 *     headline it cites). A paragraph with an unsupported figure is rewritten once, then dropped.
 *  3. Causes: a paragraph that names a cause ("because", "driven by") must cite a numbered headline, and the
 *     page prints that headline's source. A cause with no citation is treated as invented and dropped.
 * Style tells are repaired where safe (humanize.js) and sent back once where not. Every failure degrades to
 * fewer paragraphs, and to null when too few remain, so the caller can publish the data-only page.
 */

import { extractJson } from './json-reply.js';
import { STYLE_RULES, findTells, humanize, rewriteInstruction } from './humanize.js';

export const SECTION_HEADINGS = Object.freeze([
  'What moved',
  'What drove it',
  'The Indian open',
  'Rates and the dollar',
  'Commodities',
  'What to watch today',
]);

const MIN_PARAGRAPHS = 3;
const MAX_PARAGRAPHS_PER_SECTION = 4;
const MAX_ATTEMPTS = 2;
const SMALL_INTEGER_LIMIT = 31; // counts, ordinals and days of the month
const ALWAYS_ALLOWED = Object.freeze([52, 100]); // "52-week", "rebased to 100"
const CAUSE_WORDS = /\b(because|due to|driven by|owing to|on account of|amid|as a result of|thanks to|following|after (?:the|a|an)\b|triggered by|prompted by|fuelled by|fueled by)\b/i;

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

/** Numeric values in a text, commas removed. "7,173.04" is 7173.04. */
function numbersIn(text) {
  return (String(text).match(NUMBER) || []).map((token) => Number(token.replace(/,/g, ''))).filter(Number.isFinite);
}

const decimals = (n) => (String(n).split('.')[1] || '').length;
const roundTo = (value, places) => Number(value.toFixed(places));

/** Whether `value` is in `allowed`, exactly or as a rounding of an allowed figure to fewer decimals. */
function isSupported(value, allowedSet, allowedList) {
  if (allowedSet.has(value)) return true;
  if (value >= 1900 && value <= 2100 && Number.isInteger(value)) return true; // a year
  if (Number.isInteger(value) && (value <= SMALL_INTEGER_LIMIT || ALWAYS_ALLOWED.includes(value))) return true;
  const places = decimals(value);
  return allowedList.some((a) => decimals(a) > places && roundTo(a, places) === value);
}

/**
 * Figures in `text` that the data does not support.
 * @param {string} text
 * @param {string} dataText everything the model was shown
 * @returns {number[]}
 */
export function unsupportedNumbers(text, dataText) {
  const allowedList = numbersIn(dataText).flatMap((n) => [n, Math.abs(n)]);
  const allowedSet = new Set(allowedList);
  return numbersIn(text).filter((n) => !isSupported(n, allowedSet, allowedList));
}

/** Numbered headlines for the prompt. */
export const headlineLines = (headlines) => headlines.map((h, i) => `[${i + 1}] ${h.title} (${h.source})${h.summary ? ` - ${h.summary}` : ''}`).join('\n');

/** The prompt for one writer call. `dataText` is the table in text form; `readings` are buildReadings output. */
export function starterPrompt({ dateLabel, dataText, readings, headlines }) {
  const readingText = readings.map((r) => `${r.heading}: ${r.observation} ${r.inference}`).join('\n');
  return [
    `You write the morning note for Indian investors, dated ${dateLabel}. It explains the market table below to a reader who has not seen it.`,
    ...STYLE_RULES,
    'Never mention the publication name. Use only the figures in DATA, READINGS and HEADLINES; never add or change one.',
    'Name a cause for a move only when a numbered headline states that cause, and list that headline\'s number in "sources". ' +
      'With no such headline, say what happened and nothing about why. Never attribute a cause to a headline that does not state it.',
    `Choose between 3 and 5 sections, each heading from this list and used at most once: ${JSON.stringify(SECTION_HEADINGS)}. ` +
      `Each section holds 1 to ${MAX_PARAGRAPHS_PER_SECTION} paragraphs of 60 to 110 words. Lead with what matters most for the Indian open.`,
    `DATA:\n${dataText}`,
    `READINGS (what the numbers show and what such a pattern usually means):\n${readingText || 'None.'}`,
    `HEADLINES:\n${headlineLines(headlines) || 'None available, so no paragraph may name a cause.'}`,
    'Reply with JSON only, in exactly this shape:',
    JSON.stringify({
      title: 'specific headline under 90 characters',
      summary: '2 sentences',
      sections: [{ heading: 'one heading from the list', paragraphs: [{ text: 'the paragraph', sources: ['headline numbers used for any cause, else empty'] }] }],
    }),
  ].join('\n\n');
}

/** A reply read into { title, summary, sections: [{ heading, paragraphs: [{ text, sources }] }] }, or null. */
export function parseStarter(reply, { headlineCount = 0, lenient = false } = {}) {
  const json = extractJson(reply, { repair: lenient });
  if (!json || !Array.isArray(json.sections)) return null;
  const seen = new Set();
  const sections = json.sections.flatMap((section) => {
    const heading = SECTION_HEADINGS.find((h) => h.toLowerCase() === String(section?.heading || '').trim().toLowerCase());
    if (!heading || seen.has(heading) || !Array.isArray(section.paragraphs)) return [];
    seen.add(heading);
    const paragraphs = section.paragraphs.slice(0, MAX_PARAGRAPHS_PER_SECTION).flatMap((p) => {
      const text = String(typeof p === 'string' ? p : p?.text || '').replace(/\s+/g, ' ').trim();
      const sources = (Array.isArray(p?.sources) ? p.sources : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= headlineCount);
      return text ? [{ text, sources: [...new Set(sources)] }] : [];
    });
    return paragraphs.length ? [{ heading, paragraphs }] : [];
  });
  return sections.length ? { title: String(json.title || '').trim(), summary: String(json.summary || '').trim(), sections } : null;
}

/**
 * Why a paragraph cannot be published, or null. The paragraph is repaired first, so `text` in the result
 * (when valid) is the repaired text.
 */
export function checkParagraph(paragraph, dataText) {
  const { text, remaining } = humanize(paragraph.text);
  if (remaining.length) return { problem: rewriteInstruction(remaining) };
  const bad = unsupportedNumbers(text, `${dataText}\n${paragraph.sourceText || ''}`);
  if (bad.length) return { problem: `Remove or correct these figures, which are not in the data: ${bad.join(', ')}.` };
  if (CAUSE_WORDS.test(text) && paragraph.sources.length === 0) {
    return { problem: 'This paragraph names a cause but cites no headline. State only what happened, or cite the headline that gives the cause.' };
  }
  return { ok: { ...paragraph, text } };
}

/** Sections with each paragraph checked; returns the surviving sections and the problems found. */
function review(parsed, dataText, headlines) {
  const problems = [];
  const sections = parsed.sections.flatMap((section) => {
    const paragraphs = section.paragraphs.flatMap((paragraph) => {
      const sourceText = paragraph.sources.map((n) => `${headlines[n - 1].title} ${headlines[n - 1].summary || ''}`).join(' ');
      const result = checkParagraph({ ...paragraph, sourceText }, dataText);
      if (result.ok) return [{ text: result.ok.text, sources: paragraph.sources }];
      problems.push({ heading: section.heading, text: paragraph.text, problem: result.problem });
      return [];
    });
    return paragraphs.length ? [{ heading: section.heading, paragraphs }] : [];
  });
  return { sections, problems };
}

const countParagraphs = (sections) => sections.reduce((n, s) => n + s.paragraphs.length, 0);

const retryNote = (problems) => `YOUR PREVIOUS REPLY HAD PASSAGES THAT CANNOT BE PUBLISHED:\n${problems
  .map((p) => `- "${p.text.slice(0, 120)}...": ${p.problem}`).join('\n')}\nWrite the whole note again in the same JSON shape and fix every one.`;

/**
 * The finished note, or null when fewer than MIN_PARAGRAPHS paragraphs survive the checks.
 * `askAI(prompt, opts)` is the pipeline's model call; `headlines` are [{ title, source, summary }].
 * @returns {Promise<null | { title: string, summary: string, sections: Array, dropped: Array }>}
 */
export async function writeStarter({ askAI, env, dateLabel, dataText, readings, headlines }) {
  const base = starterPrompt({ dateLabel, dataText, readings, headlines });
  let prompt = base;
  let best = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let parsed = null;
    try {
      const reply = await askAI(prompt, { role: 'generate', env, responseFormat: 'json', outputTokens: 2500 });
      parsed = parseStarter(reply, { headlineCount: headlines.length, lenient: attempt === MAX_ATTEMPTS });
    } catch (error) {
      console.warn(`⚠️ [Starter] writer attempt ${attempt} failed: ${error.message}`);
      if (error?.name === 'BudgetExceededError') break;
    }
    if (!parsed) continue;
    const { sections, problems } = review(parsed, dataText, headlines);
    if (!best || countParagraphs(sections) > countParagraphs(best.sections)) best = { ...parsed, sections, dropped: problems };
    if (problems.length === 0) break;
    prompt = `${base}\n\n${retryNote(problems)}`;
  }
  if (!best || countParagraphs(best.sections) < MIN_PARAGRAPHS) return null;
  return best;
}

export { findTells };
