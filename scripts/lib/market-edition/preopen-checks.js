/**
 * The rules for model text in the pre-open note. The code writes every fact, so the model may not: no figures, no
 * dates, no report of how anything moved. What is left to check is interpretation.
 */
import { humanize, rewriteInstruction } from './humanize.js';
import { factProblem } from './preopen-facts.js';
import { hasRanking, RANKING_PROBLEM } from './preopen-view-rules.js';

// Wording that cites a source. "No change was reported" is not a citation.
const SOURCE_WORDS = /\b(news|reportedly|reported (by|that)|reports?|according to|analysts?|sources? said|writer|publication)\b/i;
// India imports its oil and gold, so a sentence saying either one's rise helps the rupee or the index is backwards.
const OIL_OR_GOLD = /\b(oil|crude|brent|gold)\b/i;
const HELPS_INDIA = /\b(support|lift|boost|benefit|help)(s|ed|ing)?\b.*\b(rupee|nifty|sensex|indian (equities|markets?|assets|stocks))\b/i;
const FALLING_OR_NEGATED = /\b(lower|fall\w*|drop\w*|declin\w*|eas(e|es|ed|ing)|cheaper|slip\w*|not)\b/i;
const backwards = (text) => OIL_OR_GOLD.test(text) && HELPS_INDIA.test(text) && !FALLING_OR_NEGATED.test(text);
// Instrument names that contain digits are the only digits allowed.
const NAMES_WITH_DIGITS = /\b(Nifty 50|Nifty Next 50|S&P 500|FTSE 100|Nikkei 225|10[- ]year|2[- ]year|10Y|2Y)\b/gi;
const FIGURE = /\d|\bper ?cent\b|\bbasis points?\b/i;
const DATE = /\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b|\b(January|February|March|April|June|July|August|September|October|November|December)\b|\b(tomorrow|yesterday)\b|\b(this|next|last|later in the) (week|month)\b/i;
const REPORTED_MOVE = /\b(rose|fell|gained|slipped|dropped|climbed|declined|edged|surged|jumped|unchanged|(closed|ended|opened) (\w+ly )?(higher|lower|up|down|flat)|(was|were|is|are) (up|down|flat)|widened|narrowed)\b/i;
// A spread or a currency described as having moved, without a verb of movement. A sentence opening with "If" is a
// condition, not a report.
const SPREAD_MOVE = /\b(widening|narrowing)\b.*\b(spread|gap|differential)\b|\b(spread|gap|differential)\b.*\b(widening|narrowing)\b/i;
const CURRENCY_MOVE = /\b(firmer|stronger|weaker|softer) (Indian )?(rupee|dollar)\b/i;
const impliedMove = (text) => !/^if\b/i.test(text) && (SPREAD_MOVE.test(text) || CURRENCY_MOVE.test(text));
// "If this, then that" filler: one such sentence in a comment says what would change the picture; more say nothing.
const CONDITIONAL = /^(if|should|a further|a sudden|a reversal|a stronger|a weaker)\b/i;
export const SENTENCE_BREAK = /(?<=[.!?])(?<!\b[A-Z]\.)(?<!\bvs\.)\s+/;

export const wordsIn = (text) => String(text).split(/\s+/).filter(Boolean).length;

// Stock phrases that fit any day's note, so they tell the reader nothing about this one.
const FILLER = /\b(mixed|cautious|neutral|uneven|supportive|guarded|muted) (backdrop|tone|cues?|environment|sentiment|signals?|start|open)\b|\bsets? the tone\b|\b(market participants|investors|traders) (will|may|are likely to) (likely )?(watch|weigh|monitor|look)\b|\bclear(er)? (directional|direction)\b|\b(limit|cap)(s|ing)? (the )?upside\b|\bsentiment (restrained|subdued|cautious)\b|\brisk (sentiment|appetite) (is|remains|may|could)\b|\bremains to be seen\b|\bbroader market (softness|weakness)\b/i;

/** One sentence of model text: `{ text }` when it can be published, else `{ problem }`. */
export function checkSentence(line, marketText, { allowSources = false } = {}) {
  const { text, remaining } = humanize(line);
  const problem = remaining.length ? rewriteInstruction(remaining)
    : FIGURE.test(text.replace(NAMES_WITH_DIGITS, '')) ? 'Write no figures: the figures are already in the facts.'
      : DATE.test(text) ? 'Write no dates or weekdays: the facts already carry them.'
        : REPORTED_MOVE.test(text) || impliedMove(text) ? 'Do not say how anything moved: the facts already do. Say what it means.'
          : !allowSources && SOURCE_WORDS.test(text) ? 'Do not mention news, reports, analysts or sources.'
            : hasRanking(text) ? RANKING_PROBLEM
              : FILLER.test(text) ? 'Stock phrase that fits any day: name who is affected and through what.'
              : backwards(text) ? 'India imports its oil and gold: a rise in either is a cost, not support.'
                : factProblem(text, marketText);
  return problem ? { problem } : { text };
}

/**
 * `text` without its unpublishable sentences. Each drop is logged and added to `problems`; `seen` holds the
 * sentences already used, so none is printed twice.
 */
export function cleanText(text, marketText, { label, problems = [], seen = new Set(), ...options }) {
  let conditionals = 0;
  return String(text ?? '').split(SENTENCE_BREAK).filter(Boolean).flatMap((sentence) => {
    const checked = checkSentence(sentence, marketText, options);
    const key = sentence.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
    const problem = checked.problem ?? (seen.has(key) ? 'Do not repeat a sentence.' : null);
    if (problem) {
      console.warn(`⚠️ [Preopen] dropped ${label}: "${sentence.slice(0, 80)}...": ${problem}`);
      problems.push({ text: sentence, problem: `${label}: ${problem}` });
      return [];
    }
    if (CONDITIONAL.test(checked.text) && (conditionals += 1) > 1) return [];
    seen.add(key);
    return [checked.text];
  }).join(' ');
}

/**
 * The analyst board under the same rules. Every vote is kept, so the house stance and its count are unchanged;
 * only the reasons under a vote can be shortened or emptied.
 */
export function cleanBoard(board, marketText) {
  const clean = (point) => cleanText(point, marketText, { label: 'board text' });
  return { ...board, takes: board.takes.map((take) => ({ ...take, points: take.points.map(clean).filter(Boolean) })) };
}
