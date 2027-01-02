/**
 * Stops an editor deleting what the page says only once. On 30 Dec 2026 the consistency editor removed the whole
 * counter-argument from a brief because it "contradicted" the cautious view, and left an empty paragraph behind.
 */
import { reversesMeaning } from './meaning-guard.js';

const SENTENCES = new Intl.Segmenter('en', { granularity: 'sentence' });
const FILLER = new Set('a an the and or but of to in on at by for from as with is are was were be been has have had it its this that these those also which while'.split(' '));
/** Share of a sentence's words another must carry to count as a repeat; real repeats in December's editions had 0.6 or more. */
const REPEAT_SHARE = 0.6;
/** A replacement that keeps a smaller share of a sentence's own words than this has dropped the sentence. */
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

/** The sentences of `text` whose every word lies inside `find`; one it only partly covers is being edited, not dropped. */
function coveredSentences(text, find) {
  const start = text.indexOf(find);
  const end = start + find.length;
  return [...SENTENCES.segment(text)].flatMap(({ segment, index }) => {
    const first = segment.search(/[\p{L}\d]/u);
    const last = segment.search(/[\p{L}\d][^\p{L}\d]*$/u);
    return first >= 0 && index + first >= start && index + last < end ? [segment.trim()] : [];
  });
}

/** Words to look for in a rewrite. A corrected figure still fills its place, so every figure counts as the same word. */
const slotsOf = (text) => wordsOf(text).map((w) => (isFigure(w) ? '#' : w));

/** The part of `slots` found in `pool`, using each pool word once, and the pool words left over. */
function takeSlots(slots, pool) {
  return slots.reduce(({ kept, left }, slot) => {
    const at = left.indexOf(slot);
    return at < 0 ? { kept, left } : { kept: kept + 1, left: left.toSpliced(at, 1) };
  }, { kept: 0, left: pool });
}

/** The `sentences` that `replace` does not carry. The best kept goes first and uses up its words, so they cannot vouch for another. */
function droppedSentences(sentences, replace) {
  const next = (waiting, pool) => {
    const [best, ...rest] = waiting
      .map((sentence) => ({ sentence, slots: slotsOf(sentence) }))
      .map((s) => ({ ...s, ...takeSlots(s.slots, pool) }))
      .sort((a, b) => b.kept / b.slots.length - a.kept / a.slots.length);
    if (!best || best.kept < best.slots.length * KEPT_SHARE) return waiting;
    return next(rest.map((s) => s.sentence), best.left);
  };
  return next(sentences.filter((s) => slotsOf(s).length > 0), slotsOf(replace));
}

/**
 * Why an edit would lose a sentence, or null when it is safe. `text` is the passage as it stands and `others` the
 * page's other passages, where a repeated sentence may also be found. Each sentence the edit covers must survive in the
 * replacement or be said elsewhere. With `data` (the fact checker only) a sentence quoting a figure the data lacks may
 * go too, so an invented number is not kept on the page.
 */
export function losesContent({ find, replace }, { text, others = [], data = '' }) {
  const edited = text.replace(find, () => replace);
  if (edited.trim() === '') return 'would leave the passage empty';
  const isDeletion = replace.trim() === '';
  const dropped = isDeletion ? sentencesOf(find) : droppedSentences(coveredSentences(text, find), replace);
  const remaining = [isDeletion ? text.replace(find, () => ' ') : edited, ...others].flatMap(sentencesOf);
  const isLost = (sentence) => !hasUnknownFigure(sentence, data) && !remaining.some((other) => repeats(sentence, other));
  if (!dropped.some(isLost)) return null;
  return isDeletion ? 'deletes a point made only here' : 'drops a sentence or most of what it says';
}
