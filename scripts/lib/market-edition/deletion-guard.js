/**
 * Stops an editor deleting what the page says only once. On 30 Dec 2026 the consistency editor removed the whole
 * counter-argument from a brief because it "contradicted" the cautious view, and left an empty paragraph behind.
 */
import { reversesMeaning } from './meaning-guard.js';

const SENTENCES = new Intl.Segmenter('en', { granularity: 'sentence' });
const FILLER = new Set('a an the and or but of to in on at by for from as with is are was were be been has have had it its this that these those also which while'.split(' '));
/** Share of a sentence's words another must carry to count as a repeat; real repeats in December's editions had 0.6 or more. */
const REPEAT_SHARE = 0.6;
/** A replacement for whole sentences that keeps fewer of their words than this is a deletion in disguise. */
const KEPT_SHARE = 0.5;

const sentencesOf = (text) => [...SENTENCES.segment(text)].map((s) => s.segment.trim()).filter(Boolean);
const wordsOf = (text) => (text.toLowerCase().match(/\d[\d,]*(?:\.\d+)?|[\p{L}]+/gu) || []).filter((w) => !FILLER.has(w));
const isFigure = (word) => /^\d/.test(word);

/** Whether `other` says what `sentence` says: every figure, nearly every word, and not the opposite direction. */
function repeats(sentence, other) {
  const words = wordsOf(sentence);
  const known = new Set(wordsOf(other));
  if (words.some((w) => isFigure(w) && !known.has(w))) return false;
  return words.filter((w) => known.has(w)).length >= words.length * REPEAT_SHARE && !reversesMeaning({ find: sentence, replace: other });
}

/** Whether `text` quotes a figure that `data` does not hold. Without data nothing can be shown to be wrong. */
function hasUnknownFigure(text, data) {
  if (!data) return false;
  const known = new Set(wordsOf(data));
  return wordsOf(text).some((w) => isFigure(w) && !known.has(w));
}

/**
 * Why an edit to whole sentences would lose something, or null when it is safe. `text` is the passage as it stands and
 * `others` the page's other passages, where a repeated sentence may also be found. With `data` (the fact checker only) a
 * sentence quoting a figure the data lacks may go too, so an invented number is not kept on the page.
 */
export function losesContent({ find, replace }, { text, others = [], data = '' }) {
  if (text.replace(find, () => replace).trim() === '') return 'would leave the passage empty';
  const isDeletion = replace.trim() === '';
  if (!isDeletion && wordsOf(replace).length >= wordsOf(find).length * KEPT_SHARE) return null;
  if (hasUnknownFigure(find, data)) return null;
  const remaining = [text.replace(find, () => ' '), ...others].flatMap(sentencesOf);
  if (sentencesOf(find).every((sentence) => remaining.some((other) => repeats(sentence, other)))) return null;
  return isDeletion ? 'deletes a point made only here' : 'drops most of what the sentence says';
}
