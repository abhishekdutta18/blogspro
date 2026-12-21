/**
 * Plain-prose guard for generated market copy. It finds the phrases that mark text as machine-written or as hype
 * (promotional verbs, filler, chatbot leftovers, em dashes) and repairs the ones that can be repaired without
 * changing the meaning. What it cannot repair it reports, so the caller can ask the writer for one rewrite.
 * Numbers are never touched.
 */

/** Rules for the writer prompt, kept next to the checker so the two cannot drift apart. */
export const STYLE_RULES = [
  'Write like a market desk note: short declarative sentences, past tense for what happened, plain verbs (rose, fell, gained, eased, held).',
  'Every figure comes from the data given. Never estimate, round differently or add a number that is not provided.',
  'No hype verbs (surge, plunge, soar, tumble, skyrocket, crash) and no market cliches (rollercoaster, sea of red, all eyes on).',
  'No advice or instruction to the reader. State what moved and by how much; say what is unknown when a cause is not in the headlines.',
  'Attribute a cause only when a supplied headline states it, and name the source.',
  'No filler openers (Additionally, Moreover), no signposting (Let\'s look at), no closing summary, no em dashes.',
  'Vary sentence length. Do not group items in threes for rhythm. Use "is" and "has", not "serves as" or "boasts".',
].join('\n');

const TELLS = Object.freeze([
  ['chatbot', /\b(great question|i hope this helps|let me know if|certainly!|of course!)/i],
  ['significance', /\b(testament to|pivotal|evolving landscape|stands as|serves as|marks a (?:shift|turning point)|underscor\w+)\b/i],
  ['promotional', /\b(groundbreaking|nestled|breathtaking|stunning|vibrant|renowned)\b/i],
  ['ai-vocabulary', /\b(delv\w+|tapestry|intricate|interplay|multifaceted|navigate the (?:landscape|complexities))\b/i],
  ['signposting', /\b(let's (?:dive|explore|break)|here's what you need to know|without further ado)/i],
  ['authority-trope', /\b(at its core|the real question is|fundamentally,|in reality,)/i],
  ['generic-close', /\b(the future looks bright|exciting times|remains to be seen|only time will tell)/i],
  ['negative-parallel', /\bnot (?:only|just|merely) [^.;]{3,60}[,;]? (?:but|it's)\b/i],
  ['filler', /\b(in order to|due to the fact that|at this point in time|it is important to note)/i],
  ['stacked-hedge', /\b(could potentially|might possibly|may potentially)\b/i],
  ['hype-verb', /\b(surg\w+|plung\w+|soar\w*|tumbl\w+|skyrocket\w*|crash\w*)\b/i],
  ['market-cliche', /\b(rollercoaster|wild ride|bloodbath|sea of red|bulls and bears|all eyes on)\b/i],
  ['advice', /\b(you should|we recommend|investors should|must[- ]buy|guaranteed)\b/i],
  ['em-dash', /—/],
  ['opener', /(?:^|[.!?]\s+)(additionally|moreover|furthermore),/i],
]);

/** Phrase repairs that keep the meaning. Order matters: longer phrases first. */
const REPAIRS = Object.freeze([
  [/\bit is important to note that\s+/gi, ''],
  [/\bdue to the fact that\b/gi, 'because'],
  [/\bat this point in time\b/gi, 'now'],
  [/\bin order to\b/gi, 'to'],
  [/\b(serves|stands) as\b/gi, 'is'],
  [/\bcould potentially\b/gi, 'could'],
  [/\bmight possibly\b/gi, 'might'],
  [/\bmay potentially\b/gi, 'may'],
  // Hype verbs: the direction is kept, the colour dropped. "surge" (noun or present tense) becomes "rise".
  [/\b(surged|soared|skyrocketed)\b/gi, 'rose'],
  [/\b(plunged|tumbled|crashed)\b/gi, 'fell'],
  [/\b(surges|soars|skyrockets)\b/gi, 'rises'],
  [/\b(plunges|tumbles|crashes)\b/gi, 'falls'],
  [/\b(surging|soaring)\b/gi, 'rising'],
  [/\b(plunging|tumbling)\b/gi, 'falling'],
  [/\bsurge\b/gi, 'rise'],
  // AI vocabulary with a plain equivalent.
  [/\bunderscor(?:es|ing|ed|e)\b/gi, (m) => ({ underscores: 'shows', underscoring: 'showing', underscored: 'showed', underscore: 'show' })[m.toLowerCase()]],
  [/\binterplay\b/gi, 'mix'],
  // "Investors should watch X" is advice; "Watch X" is a desk-note pointer. Other verbs are left for the writer to redo.
  [/(^|[.!?]\s+)investors should (watch|monitor|track|note|expect|treat|keep|look|focus)\b/gi, (_, lead, verb) => `${lead}${verb[0].toUpperCase()}${verb.slice(1)}`],
  [/\binvestors should (watch|monitor|track|note|expect|treat|keep|look|focus)\b/gi, '$1'],
  [/\s*—\s*/g, ', '],
  [/[“”]/g, '"'],
  [/[‘’]/g, "'"],
]);

const wordCount = (text) => (String(text).match(/\S+/g) || []).length;

/**
 * Every tell found in the text.
 * @param {string} text
 * @returns {Array<{ id: string, match: string }>}
 */
export function findTells(text) {
  const source = String(text || '');
  return TELLS.flatMap(([id, re]) => {
    const found = source.match(new RegExp(re.source, `${re.flags.replace('g', '')}g`)) || [];
    return found.map((match) => ({ id, match: String(match).trim() }));
  });
}

/** Tells per 100 words; 0 for empty text. */
export function tellDensity(text) {
  const words = wordCount(text);
  return words === 0 ? 0 : (findTells(text).length / words) * 100;
}

/** Drops a leading connective ("Additionally, ") and capitalises what follows. */
function dropOpeners(text) {
  return text.replace(/(^|[.!?]\s+)(?:additionally|moreover|furthermore),\s*([a-z])/gi, (_, lead, letter) => `${lead}${letter.toUpperCase()}`);
}

/**
 * Repairs the safe tells and reports the rest.
 * @param {string} text
 * @returns {{ text: string, fixed: string[], remaining: Array<{ id: string, match: string }> }}
 */
export function humanize(text) {
  const before = findTells(text).map((t) => t.id);
  let out = String(text || '');
  for (const [re, replacement] of REPAIRS) out = out.replace(re, replacement);
  out = dropOpeners(out).replace(/ {2,}/g, ' ').replace(/ ,/g, ',').trim();
  const remaining = findTells(out);
  const left = new Set(remaining.map((t) => t.id));
  return { text: out, fixed: [...new Set(before)].filter((id) => !left.has(id)), remaining };
}

/**
 * The prompt line that asks the writer to redo a passage, naming exactly what to remove.
 * @param {Array<{ id: string, match: string }>} remaining
 * @returns {string}
 */
export function rewriteInstruction(remaining) {
  const phrases = [...new Set(remaining.map((t) => `"${t.match}"`))].join(', ');
  return `Rewrite the passage in plain words without these phrases: ${phrases}. Keep every number exactly as written.`;
}
