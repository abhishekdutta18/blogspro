/**
 * The part of the market data an editor needs for the passages it is checking. The morning brief quotes over 110
 * instruments, more than one call to the editor model can hold, while its text mentions a few dozen.
 */

/** A quote line: "- Name: 123.45 unit (move; status)...", or "- Name: unavailable". Its name is captured. */
const QUOTE_LINE = /^- ([^:]+): (?:unavailable|-?[\d.,]+%? ?[^(]*\()/;
/** Words in many instruments' names that do not identify one. */
const COMMON_WORDS = new Set(['the', 'and', 'etf', 'index', 'composite']);

const singular = (word) => (word.length > 3 ? word.replace(/s$/, '') : word);
const wordsIn = (text) => (text.toLowerCase().match(/[\p{L}\d]+/gu) || []).map(singular);
/** Decimals distinctive enough to point at one line: many instruments move 0.8%, few are at 7.25. */
const MIN_DIGITS = 3;
const digitCount = (n) => n.replace(/[.,]/g, '').replace(/^0+/, '').length;
const decimalsIn = (text) => (text.match(/\d[\d,]*\.\d+/g) || []).filter((n) => digitCount(n) >= MIN_DIGITS).map((n) => Number(n.replace(/,/g, '')));

/**
 * `marketText` without the quotes that `texts` do not mention, by a word of the name or by a figure. Lines that are
 * not quotes (market hours, notes, NSE internals, FPI flows) always stay; a heading left without lines goes.
 */
export function dataFor(marketText, texts) {
  const prose = texts.join('\n');
  const words = new Set(wordsIn(prose));
  const figures = new Set(decimalsIn(prose));
  const isMentioned = (line, name) => wordsIn(name).some((w) => w.length > 2 && !COMMON_WORDS.has(w) && words.has(w))
    || decimalsIn(line).some((n) => figures.has(n));
  const isKept = (line) => {
    const quote = line.match(QUOTE_LINE);
    return !quote || isMentioned(line, quote[1]);
  };
  return String(marketText || '').split(/\n{2,}/)
    .map((block) => block.split('\n').filter(isKept))
    .filter((lines) => lines.length > 1 || !/:$/.test(lines[0] || ':'))
    .map((lines) => lines.join('\n'))
    .join('\n\n');
}
