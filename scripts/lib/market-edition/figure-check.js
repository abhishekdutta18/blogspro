/**
 * Figure check for model-written text: every number must appear in the data the model was shown, either exactly
 * or as a rounding of a figure that does. Years, small counts (up to 31) and 52 / 100 are always allowed, so
 * "12 sessions", "52-week" and "2026" do not need to be in the data.
 */

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const SMALL_INTEGER_LIMIT = 31;
const ALWAYS_ALLOWED = Object.freeze([52, 100]);
const FIRST_YEAR = 1900;
const LAST_YEAR = 2100;

/** Numeric values in a text, commas removed: "7,173.04" is 7173.04. */
function numbersIn(text) {
  return (String(text).match(NUMBER) || []).map((token) => Number(token.replace(/,/g, ''))).filter(Number.isFinite);
}

const decimals = (n) => (String(n).split('.')[1] || '').length;

function isSupported(value, allowedSet, allowedList) {
  if (allowedSet.has(value)) return true;
  if (Number.isInteger(value) && value >= FIRST_YEAR && value <= LAST_YEAR) return true;
  if (Number.isInteger(value) && (value <= SMALL_INTEGER_LIMIT || ALWAYS_ALLOWED.includes(value))) return true;
  const places = decimals(value);
  return allowedList.some((a) => decimals(a) > places && Number(a.toFixed(places)) === value);
}

/**
 * Figures in `text` that `dataText` does not support.
 * @param {string} text
 * @param {string} dataText everything the model was shown
 * @returns {number[]}
 */
export function unsupportedNumbers(text, dataText) {
  const allowedList = numbersIn(dataText).flatMap((n) => [n, Math.abs(n)]);
  const allowedSet = new Set(allowedList);
  return numbersIn(text).filter((n) => !isSupported(n, allowedSet, allowedList));
}
