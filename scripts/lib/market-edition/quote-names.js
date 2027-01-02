/**
 * Finds the quoted instruments a sentence names, so that a figure can be compared with the right quote.
 */

/** Short forms the writers use for some names. */
const SHORT_FORMS = Object.freeze({ 'Nifty 50': ['Nifty'], 'Brent crude': ['Brent'], 'WTI crude': ['WTI'] });
/** Capitalised words that may stand right before a name without being part of a longer one ("Adani Energy" is not Energy). */
const LEAD_WORDS = new Set(['The', 'Nifty', 'While', 'And', 'But', 'As', 'With', 'In', 'Meanwhile', 'Overnight']);

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The ways a quote may be named in prose: "USD/CNH (offshore yuan)" as USD/CNH, "US 10Y" as "US 10-year yield". */
function spellings({ name }) {
  const plain = name.replace(/\s*\(.*\)$/, '');
  const maturity = plain.match(/^(.+ )(\d+)Y$/);
  const years = maturity ? [`${maturity[1]}${maturity[2]}-year yield`, `${maturity[1]}${maturity[2]}-year`] : [];
  return [name, plain, ...years, ...(SHORT_FORMS[plain] || [])];
}

/** Returns find(text) -> [{ quote, start, end }] in reading order; the longest name wins ("HDFC Bank ADR", not "HDFC Bank"). */
export function nameFinder(quotes) {
  const byName = new Map(quotes.flatMap((quote) => spellings(quote).map((s) => [s, quote])));
  if (byName.size === 0) return () => [];
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escaped);
  const pattern = new RegExp(`(?<![\\w/&-])(?:${names.join('|')})(?![\\w/&-])`, 'g');
  const isWhole = (text, start, end) => {
    const before = text.slice(0, start).match(/(\b[A-Z][\w&.]*) $/);
    return !/^ (?:[A-Z]|\d)/.test(text.slice(end)) && (!before || LEAD_WORDS.has(before[1]));
  };
  // A name that is part of a longer, unquoted one still comes back, with no quote: figures after it belong to neither.
  return (text) => [...text.matchAll(pattern)].map((m) => {
    const [start, end] = [m.index, m.index + m[0].length];
    return { quote: isWhole(text, start, end) ? byName.get(m[0]) : null, start, end };
  });
}
