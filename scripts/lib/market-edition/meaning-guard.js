/**
 * Catches an edit that turns a sentence into its opposite. On 30 Dec 2026 an editor changed "push crude above ninety
 * dollars" to "keep crude below ninety dollars": every figure was right and the meaning was reversed.
 */

const MOVES = Object.freeze({
  up: /\b(?:ris(?:e|es|ing|en)|rose|climb\w*|gain(?:s|ed|ing)?|advanc(?:e|es|ed|ing)|jump\w*|surg(?:e|es|ed|ing)|rall(?:y|ies|ied|ying)|increas\w*|strengthen\w*|stronger|higher|above|up)\b/gi,
  down: /\b(?:f(?:a|e)ll(?:s|ing|en)?|drop(?:s|ped|ping)?|declin\w*|slip(?:s|ped|ping)?|slid(?:e|es|ing)?|sank|sink(?:s|ing)?|tumbl\w*|decreas\w*|weaken\w*|weaker|lower|below|down)\b/gi,
});
/** Opposites the fact checker may swap, because the data it reads says which is right; no other editor may. */
const DATA_OPPOSITES = Object.freeze([
  [/\b(?:open|opens|opened)\b/gi, /\b(?:closed|shut)\b/gi],
  [/\b(?:widen\w*|deepen\w*|expand\w*|grew|grown)\b/gi, /\b(?:narrow(?:s|ed|ing)|shr[iau]nk\w*|contract(?:ed|ing))\b/gi],
]);
const OTHER_OPPOSITES = Object.freeze([
  [/\b(?:inflows?|buying|bought|buyers?)\b/gi, /\b(?:outflows?|selling|sold|sellers?)\b/gi],
  [/\b(?:support\w*|in favou?r of)\b/gi, /\b(?:against|undermin\w*|contradict\w*)\b/gi],
  [/\bnet long\b/gi, /\bnet short\b/gi],
  [/\b(?:eas(?:e|es|ed|ing)|loosen\w*)\b/gi, /\btighten\w*\b/gi],
]);
const NEGATIONS = /\b(?:not|no|never|without|neither|nor|unless|cannot)\b|n['’]t\b/gi;

const count = (text, pattern) => (text.match(pattern) || []).length;
const change = (pattern, find, replace) => count(replace, pattern) - count(find, pattern);
/** +1 when the edit swaps `b` words for `a` words, -1 for the other way round, 0 when it does neither. */
function swap([a, b], find, replace) {
  const [da, db] = [change(a, find, replace), change(b, find, replace)];
  if (da > 0 && db < 0) return 1;
  return da < 0 && db > 0 ? -1 : 0;
}

/** Whether a line of `data` gives one of the edit's figures moving `direction` (+1 up, -1 down). */
function isBacked({ find, replace }, direction, data) {
  const figures = (`${find} ${replace}`.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => Number(n.replace(/,/g, '')));
  const signed = direction > 0 ? /\+(\d[\d,]*(?:\.\d+)?)|(\d[\d.]*)% above/g : /[-−](\d[\d,]*(?:\.\d+)?)|(\d[\d.]*)% below/g;
  const known = [...data.matchAll(signed)].map((m) => Number((m[1] || m[2]).replace(/,/g, '')));
  return figures.some((f) => known.includes(f));
}

/**
 * Whether an edit reverses the meaning of the text it replaces. With `data` (the fact checker, given the lines on the
 * instruments its passage names), a turn is let through when the data shows it, or when it corrects market hours or whether a position widened.
 */
export function reversesMeaning({ find, replace }, { data = null } = {}) {
  if (replace === '') return false; // a deleted sentence says nothing, so it cannot say the opposite
  if (change(NEGATIONS, find, replace) !== 0) return true;
  if (OTHER_OPPOSITES.some((pair) => swap(pair, find, replace) !== 0)) return true;
  if (data === null && DATA_OPPOSITES.some((pair) => swap(pair, find, replace) !== 0)) return true;
  const turn = swap([MOVES.up, MOVES.down], find, replace);
  return turn !== 0 && (data === null || !isBacked({ find, replace }, turn, data));
}
