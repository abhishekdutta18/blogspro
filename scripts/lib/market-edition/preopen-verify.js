/**
 * A second model pass over the model's own sentences. The word rules in preopen-checks.js stop figures, dates and reported
 * moves; they cannot see a sentence that reads well and says the opposite of the facts ("delivery was higher").
 */
import { extractJson } from './json-reply.js';
import { SENTENCE_BREAK } from './preopen-checks.js';

const OUTPUT_TOKENS = 1500;

const promptFor = (facts, sentences) => [
  'You are fact-checking commentary in a market note against the only facts available.',
  'Flag a sentence that the facts contradict (a wrong direction, a wrong comparison, a spread described the wrong way round) or that asserts a cause or a present condition the facts do not show.',
  'Do not flag a forward-looking or conditional reading that fits the facts, or a well-known link such as cheaper crude helping airlines.',
  `FACTS:\n${facts}`,
  `SENTENCES:\n${sentences.map((s, i) => `${i + 1}. ${s.text}`).join('\n')}`,
  'Reply with JSON only: {"wrong":[{"n": sentence number, "why": "one short line"}]}. Use an empty list when all are sound.',
].join('\n\n');

/**
 * `texts` (key to text) without the sentences the check rejects, with the reasons in `problems`. When the check
 * itself cannot run, the text is returned as it was and a warning is logged.
 */
export async function verifySentences(texts, { askAI, env, facts }) {
  const sentences = Object.entries(texts)
    .flatMap(([key, text]) => String(text).split(SENTENCE_BREAK).filter(Boolean).map((sentence) => ({ key, text: sentence })));
  if (sentences.length === 0) return { texts, problems: [] };
  let wrong;
  try {
    const reply = await askAI(promptFor(facts, sentences), { role: 'generate', env, responseFormat: 'json', outputTokens: OUTPUT_TOKENS });
    wrong = extractJson(reply, { repair: true })?.wrong;
    if (!Array.isArray(wrong)) throw new Error('reply had no "wrong" list');
  } catch (error) {
    console.warn(`⚠️ [Preopen] Fact check did not run: ${error.message}`);
    return { texts, problems: [] };
  }
  const reasons = new Map(wrong.map((w) => [Number(w?.n) - 1, String(w?.why || 'Not supported by the facts.').slice(0, 160)]));
  const problems = sentences.flatMap((s, i) => (reasons.has(i) ? [{ text: s.text, problem: reasons.get(i) }] : []));
  problems.forEach((p) => console.warn(`⚠️ [Preopen] fact check dropped: "${p.text.slice(0, 90)}": ${p.problem}`));
  const kept = Object.fromEntries(Object.keys(texts).map((key) => [key,
    sentences.filter((s, i) => s.key === key && !reasons.has(i)).map((s) => s.text).join(' ')]));
  return { texts: kept, problems };
}
