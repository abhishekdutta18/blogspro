/**
 * A backstop on model text: a move described the wrong way round ("gold is higher" when it is down). Each clause
 * naming an instrument is held to that instrument's sign in MARKET DATA; conditions and forecasts are left alone.
 */
const QUOTE_LINE = /^- (.+?): .*?\((?:([+\-−]?\d+(?:\.\d+)?)(?:%| bp)|change n\/a)/;
// Other ways the note names an instrument; a name not listed is matched as MARKET DATA writes it.
const ALIASES = Object.freeze({
  'Nifty Bank': /\b(Nifty Bank|Bank Nifty)\b/,
  'Brent crude': /\b(brent|crude|oil)\b/i,
  Gold: /\bgold\b/i,
  'Dow Jones': /\bDow\b/,
  'Nikkei 225': /\bNikkei\b/,
  'FTSE 100': /\bFTSE\b/,
  'US 10Y': /\b(US|U\.S\.) 10(Y|-year)\b/,
  'India 10Y': /\b(India|Indian) 10(Y|-year)\b/,
});
const UP = /\b(rose|rises?|risen|rising|gain(s|ed)?|uptick|higher|up|climb(s|ed)?|advanced|added|strengthened)\b/i;
const DOWN = /\b(fell|falls?|fallen|falling|declin(e|es|ed|ing)|lower|down|slipp?(s|ed)?|drop(s|ped)?|dip(s|ped)?|eas(es|ed)|lost)\b/i;
const FLAT = /\b(unchanged|flat|no change|held steady)\b/i;
// A move under this (per cent, or basis points) can fairly be called flat.
const FLAT_BELOW = 0.1;
// The data has closes and latest prices only, so how a market opened is never known.
const OPENED = /\bopened (\w+ly )?(lower|higher|flat|up|down|weak|firm|strong|at \d)/i;
const NOT_A_STATEMENT = /\b(if|could|may|might|would|should|will|can|further|any|usually|expected|likely|not|no|a higher|a lower|higher than|lower than)\b/i;
// Spreads and slopes move on two yields, so neither one's sign applies.
const SPREAD = /\b(spread|slope)\b/i;
const CLAUSE_BREAK = /[;,(](?!\d)|\b(?:while|whereas|but|although|as)\b/;
// "…, down 0.65%" describes the instrument named in the clause before it.
const CARRIES_ON = /^\s*(up|down|a (rise|fall|gain|decline)\b)/i;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalise = (text) => text.replace(/[‐‑‒–]/g, '-').replace(/\u00a0|\u202f/g, ' ');

function moves(marketText) {
  return marketText.split('\n').flatMap((line) => {
    const found = QUOTE_LINE.exec(line);
    if (!found) return [];
    const [, name, change] = found;
    // A line without a change keeps `move` null: nothing about its direction can be said.
    const move = change === undefined ? null : Number(change.replace('−', '-'));
    return [{ name, move, match: ALIASES[name] ?? new RegExp(`(?<![A-Za-z])${escape(name)}(?![A-Za-z])`) }];
  });
}

/** True when `word` describes `move` correctly. */
function fits(word, move) {
  if (move === null) return false;
  if (word === 'flat') return Math.abs(move) < FLAT_BELOW;
  return word === 'up' ? move > 0 : move < 0;
}

function describe({ name, move }) {
  if (move === null) return `MARKET DATA has no change for ${name}: do not say how it moved.`;
  const actual = move > 0 ? 'rose' : move < 0 ? 'fell' : 'was unchanged';
  return `MARKET DATA shows ${name} ${actual}: say so, or leave the direction out.`;
}

function directionProblem(sentence, known) {
  let previous = [];
  const clauses = sentence.split(CLAUSE_BREAK)
    .flatMap((c) => (UP.test(c) && DOWN.test(c) ? c.split(/\band\b/) : [c]));
  for (const clause of clauses) {
    const own = known.filter((m) => m.match.test(clause));
    const named = own.length || !CARRIES_ON.test(clause) ? own : previous;
    if (own.length) previous = own;
    const words = [UP.test(clause) && 'up', DOWN.test(clause) && 'down', FLAT.test(clause) && 'flat'].filter(Boolean);
    if (words.length !== 1 || NOT_A_STATEMENT.test(words[0] === 'flat' ? clause.replace(FLAT, '') : clause) || SPREAD.test(clause)) continue;
    const bad = named.find((m) => !fits(words[0], m.move));
    if (bad) return describe(bad);
  }
  return null;
}

/** The problem with `sentence` against `marketText`, or null. */
export function factProblem(sentence, marketText) {
  const text = normalise(sentence);
  if (OPENED.test(text)) return 'MARKET DATA has no opening price: do not say how a market opened.';
  return directionProblem(text, moves(marketText));
}
