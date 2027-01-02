/**
 * Compares the prices, moves and directions a brief states with the quotes, in code, before the AI editors read it.
 * On 30 Dec 2026 the AI fact checker missed two of three planted errors ("Brent crude fell 2.43% to 88.06").
 *
 * A figure is corrected only when the one beside it, or its own size, matches the quote. When nothing matches, the
 * text stays and the mismatch goes to the fact checker. Anything that may describe another period, level or subject
 * is skipped: a missed error is better than a wrong correction.
 */

import { applyEdits, collectPassages } from './editor-desk.js';
import { nameFinder } from './quote-names.js';

/** [up, down] verbs of the same form, so that a corrected direction still reads well. */
const VERB_PAIRS = Object.freeze([
  ['rose', 'fell'], ['rise', 'fall'], ['rises', 'falls'], ['rising', 'falling'], ['risen', 'fallen'],
  ['gained', 'lost'], ['gains', 'loses'], ['gaining', 'losing'],
  ['advanced', 'declined'], ['advances', 'declines'], ['advancing', 'declining'],
  ['climbed', 'dropped'], ['climbs', 'drops'], ['climbing', 'dropping'],
  ['jumped', 'tumbled'], ['jumps', 'tumbles'], ['jumping', 'tumbling'],
  ['added', 'shed'], ['adds', 'sheds'], ['adding', 'shedding'], ['up', 'down'],
]);
/** Verbs with no partner above; they become the plain verb of the same form. */
const LONE_VERBS = Object.freeze([
  ['slipped', -1, 'rose'], ['slips', -1, 'rises'], ['slipping', -1, 'rising'], ['slid', -1, 'rose'], ['slides', -1, 'rises'], ['sliding', -1, 'rising'],
  ['surged', 1, 'fell'], ['surges', 1, 'falls'], ['surging', 1, 'falling'], ['rallied', 1, 'fell'], ['rallies', 1, 'falls'], ['rallying', 1, 'falling'],
]);
const VERBS = new Map([
  ...VERB_PAIRS.flatMap(([up, down]) => [[up, { sign: 1, opposite: down }], [down, { sign: -1, opposite: up }]]),
  ...LONE_VERBS.map(([verb, sign, opposite]) => [verb, { sign, opposite }]),
]);

const NUMBER = '\\d[\\d,]*(?:\\.\\d+)?';
/** "fell 0.78% to close at ₹25,078.65", "rising 2.6 bp to 7.25%", "trades flat at 7393.47". */
const MOVE = new RegExp(
  `\\b(?<verb>${[...VERBS.keys()].join('|')}|flat|trades|trading|traded|closed|ended|settled)\\b(?: by)?` +
  `(?: (?<move>${NUMBER}) ?(?<unit>%|bp\\b|basis points\\b))?` +
  `(?:,? (?:to|at|to (?:close|end|settle|finish|trade) at|to (?:close|end|settle|finish) the session at|closing at) [₹$€£]?(?<level>${NUMBER})(?<percent>%)?)?`,
  'gd',
);
/** The same facts the other way round: "at 25,349.65 points, down 1.75%". */
const LEVEL_FIRST = new RegExp(
  `\\b(?:at|to) [₹$€£]?(?<level>${NUMBER})(?<percent>%)?(?: (?:points|per|a|barrel|ounce|troy|pence|yen|USD|INR|EUR|JPY))*,? ` +
  `(?<verb>${[...VERBS.keys()].join('|')})\\b(?: by)? (?<move>${NUMBER}) ?(?<unit>%|bp\\b|basis points\\b)`,
  'gd',
);
/** Conditions and forecasts are not statements about the session. */
const NOT_A_FACT = /\b(?:if|unless|until|would|could|should|may|might|will|whether|not|never|target\w*|forecasts?|expect\w*)\b|n['’]t\b/i;
/** The sentence covers another period, or a move from some other starting point. */
const OTHER_PERIOD = /(?<!-)\b(?:weeks?|months?|quarters?|years?|since|yesterday|intraday|from(?! the (?:previous|prior|last) (?:close|session)))\b/i;
/** Between a name and its verb: a new subject or clause, so the figure is not the instrument's price. */
const OTHER_SUBJECT = /[\d.;:]|\b[A-Z][a-z]|\b(?:and|but|while|whereas|as|with|which|futures|options?|volumes?|turnover|profits?|revenues?|sales|earnings|income|loans?|deposits?|exports?|imports?|demand|output|average|spread|differential|gap|premium|discount|weight|outflows?|inflows?)\b/;
/** "a key component of the Nifty 50, rose 1.12%": the instrument qualifies some other subject. */
const QUALIFIES = /\b(?:of|in|on|for|to|than|from|like|into|against|over|despite)(?: the)? $/i;
const MAX_GAP = 60;
/** A stated level further than this from the price is another unit or measure ("Brent ... to ₹7,968 a barrel"). */
const MAX_LEVEL_DISTANCE = 0.2;

const toNumber = (token) => Number(token.replace(/,/g, ''));
const placesOf = (token) => (token.split('.')[1] || '').length;
/** Equal at the precision written; a last digit cut rather than rounded also passes. */
const isNear = (token, value) => Number.isFinite(value) && Math.abs(toNumber(token) - Math.abs(value)) < 10 ** -placesOf(token) - 1e-9;

/** `value` written like `token`: the same decimals, and thousands separators only where the writer used them. */
function writtenLike(token, value) {
  const places = placesOf(token);
  const useGrouping = token.includes(',') || (toNumber(token) < 1000 && value >= 1000);
  return Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping });
}

const isYield = (quote) => quote.kind === 'yield';
const sessionMove = (quote) => (isYield(quote) ? quote.changeBp : quote.changePct);
const closesOf = (quote) => (quote.points || []).map((p) => p.close).filter((close) => close > 0);
const knownLevels = (q) => [...closesOf(q), q.price, q.prevClose, q.open, q.dayHigh, q.dayLow, q.trend?.average50, q.trend?.average200];

/** Percentage moves between recent daily closes: the weekly review tells single sessions, its quotes the whole week. */
function pastMoves(quote) {
  const closes = [...closesOf(quote), quote.price];
  return closes.flatMap((from, i) => [closes[i + 1], quote.price].filter(Boolean).map((to) => (to / from - 1) * 100));
}

/** The stated direction and size hold for the session, a recent one, or a longer period the brief is given. */
function isTrueMove(quote, sign, token) {
  const trend = isYield(quote) ? {} : quote.trend || {};
  const moves = [sessionMove(quote), trend.week, trend.month, trend.ytd, ...(isYield(quote) ? [] : pastMoves(quote))];
  return moves.some((v) => isNear(token, v) && (Math.sign(v) === sign || !Number(Math.abs(v).toFixed(placesOf(token)))));
}

function describe(quote) {
  const move = sessionMove(quote);
  const signed = move > 0 ? '+' : '';
  return isYield(quote) ? `${quote.name} ${quote.price.toFixed(2)}% (${signed}${move.toFixed(1)} bp)` : `${quote.name} ${quote.price.toFixed(2)} (${signed}${move.toFixed(2)}%)`;
}

/** What to do about one statement: null (nothing), 'unresolved', or the corrected { verb, move, level }. */
function judge(quote, { verb, move, unit, level, percent }) {
  const direction = VERBS.get(verb);
  const change = sessionMove(quote);
  if (!quote.ok || !Number.isFinite(change) || !Number.isFinite(quote.price)) return null;
  if (move && (!direction || (unit === '%') === isYield(quote))) return null;
  const isComparable = level && Boolean(percent) === isYield(quote) && Math.abs(toNumber(level) / quote.price - 1) <= MAX_LEVEL_DISTANCE;
  const isLevelKnown = !isComparable || knownLevels(quote).some((v) => isNear(level, v));
  if (!move) return isLevelKnown ? null : 'unresolved';

  const isMoveTrue = isTrueMove(quote, direction.sign, move);
  const isSizeRight = isNear(move, change);
  if (isMoveTrue && (isLevelKnown || !isSizeRight)) return null; // another session's move comes with its own level
  const isPrice = isComparable && isNear(level, quote.price);
  if (!isSizeRight && !isPrice) return 'unresolved';
  return {
    ...(Math.sign(change) === direction.sign || change === 0 ? {} : { verb: direction.opposite }),
    ...(isSizeRight ? {} : { move: writtenLike(move, change) }),
    ...(isLevelKnown ? {} : { level: writtenLike(level, quote.price) }),
  };
}

/** One sentence's corrections as [{ start, end, text }] and what it could not settle. */
function checkSentence(sentence, findNames) {
  const result = { splices: [], fixes: [], unresolved: [] };
  if (NOT_A_FACT.test(sentence) || OTHER_PERIOD.test(sentence)) return result;
  const names = findNames(sentence);
  for (const match of [...sentence.matchAll(MOVE), ...sentence.matchAll(LEVEL_FIRST)]) {
    const { move, level, verb, unit } = match.groups;
    const name = names.filter((n) => n.end <= match.index).at(-1);
    if (!(move || level) || !name?.quote || QUALIFIES.test(sentence.slice(0, name.start))) continue;
    const gap = sentence.slice(name.end, match.index);
    if (gap.length > MAX_GAP || OTHER_SUBJECT.test(gap)) continue;
    // "Nifty 50 and Sensex fell 0.78% and 0.66%", "The Nifty, dragged by HDFC Bank, fell 0.78%".
    const isAnothers = move && unit === '%' && names.some(({ quote }) => quote?.ok && quote !== name.quote && !isYield(quote) && isTrueMove(quote, VERBS.get(verb)?.sign, move));
    if (isAnothers && !isTrueMove(name.quote, VERBS.get(verb)?.sign, move)) continue;
    const verdict = judge(name.quote, match.groups);
    if (!verdict) continue;
    const entry = { text: sentence.slice(name.start, match.index + match[0].length), data: describe(name.quote) };
    if (verdict === 'unresolved') { result.unresolved.push(entry); continue; }
    result.fixes.push({ ...entry, corrected: verdict });
    for (const [part, text] of Object.entries(verdict)) {
      const [start, end] = match.indices.groups[part];
      result.splices.push({ start, end, text });
    }
  }
  return result;
}

const applySplices = (text, splices) => [...splices].sort((a, b) => b.start - a.start).reduce((out, s) => out.slice(0, s.start) + s.text + out.slice(s.end), text);

function checkWith(text, findNames) {
  const parts = text.split(/(?<=[.!?]\s+)(?=[A-Z₹])/).map((sentence) => ({ sentence, ...checkSentence(sentence, findNames) }));
  return {
    text: parts.map((p) => applySplices(p.sentence, p.splices)).join(''),
    fixes: parts.flatMap((p) => p.fixes),
    unresolved: parts.flatMap((p) => p.unresolved),
  };
}

/** `text` with its provable errors corrected: { text, fixes, unresolved }. */
export const checkText = (text, quotes) => checkWith(text, nameFinder(quotes));

/** News stories quote their own day's prices; an invalidation is a condition, not a fact. */
const isChecked = ({ path }) => !['news', 'stories', 'calendar'].includes(path[0]) && path.at(-1) !== 'invalidation';

/**
 * Checks a writer's object (see runEditorDesk for `layout`) against the market groups. Returns { content, report }:
 * a corrected copy, or the original object when nothing changed, and what was fixed and left unresolved.
 */
export function checkContent({ content, layout, markets }) {
  const findNames = nameFinder(markets.flatMap((group) => group.quotes));
  const passages = collectPassages(content, layout).filter(isChecked);
  const checked = passages.map((passage) => ({ passage, ...checkWith(passage.text, findNames) }));
  const list = (key) => checked.flatMap((c) => c[key].map((entry) => ({ passage: c.passage.id, ...entry })));
  const report = { fixes: list('fixes'), unresolved: list('unresolved') };
  if (report.fixes.length || report.unresolved.length) {
    console.log(`🔢 [Figures] ${report.fixes.length} statement(s) corrected, ${report.unresolved.length} left for the fact checker`);
  }
  if (report.fixes.length === 0) return { content, report };
  const edits = checked.filter((c) => c.fixes.length).map((c) => ({ passage: c.passage.id, find: c.passage.text, replace: c.text }));
  return { content: applyEdits(content, passages, edits), report };
}
