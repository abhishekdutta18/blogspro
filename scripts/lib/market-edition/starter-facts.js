/**
 * Plain-sentence facts for the morning starter, written by code from the roundup rows. They are the base of the
 * report's prose: every number in them is a table number, so the writer stage can add context around them but has
 * nothing to invent. Each sentence states what moved and by how much, and nothing about why.
 */
const FLAT_BAND = 0.05;

const fmt = (n, d = 2) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n))}%`;
const bp = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n), 0)} bp`;

const find = (groups, id) => groups.flatMap((g) => g.rows).find((r) => r.id === id);
const inGroup = (groups, id) => groups.find((g) => g.id === id)?.rows ?? [];

/** "rose 0.4%", "fell 1.2%" or "was little changed" for a percentage move. */
function moved(value) {
  if (!Number.isFinite(value)) return null;
  if (Math.abs(value) < FLAT_BAND) return 'was little changed';
  return `${value > 0 ? 'rose' : 'fell'} ${fmt(Math.abs(value))}%`;
}

function equitiesSentence(rows) {
  const valid = rows.filter((r) => Number.isFinite(r.day));
  if (valid.length < 2) return null;
  const sorted = [...valid].sort((a, b) => b.day - a.day);
  const [best, worst] = [sorted[0], sorted[sorted.length - 1]];
  if (valid.every((r) => r.day > 0)) return `All ${valid.length} equity benchmarks closed higher. ${best.name} led with ${pct(best.day)}.`;
  if (valid.every((r) => r.day < 0)) return `All ${valid.length} equity benchmarks closed lower. ${worst.name} fell most, ${pct(worst.day)}.`;
  return `Equity benchmarks were mixed. ${best.name} gained most (${pct(best.day)}) and ${worst.name} fell most (${pct(worst.day)}).`;
}

function indiaSentence(groups, closesById) {
  const nifty = find(groups, 'nifty');
  if (!nifty) return null;
  const closes = closesById.get('nifty') || [];
  const high = closes.length ? Math.max(...closes) : null;
  const gap = high ? ((nifty.level - high) / high) * 100 : null;
  const base = `The Nifty 50 closed at ${fmt(nifty.level)}, and it ${moved(nifty.day)}`;
  const tail = Number.isFinite(gap) ? (gap > -0.05 ? ' at a 52-week high.' : `. It is ${fmt(Math.abs(gap), 1)}% below its 52-week high.`) : '.';
  return `${base}${tail.startsWith(' ') ? '' : ''}${tail}`.replace(/\.\.$/, '.');
}

function currencySentence(groups) {
  const dxy = find(groups, 'dxy');
  const inr = find(groups, 'usdinr');
  const parts = [];
  if (dxy) parts.push(`The dollar index ${moved(dxy.day)} to ${fmt(dxy.level)}`);
  if (inr) {
    const weaker = inr.day > FLAT_BAND ? ', a weaker rupee' : inr.day < -FLAT_BAND ? ', a stronger rupee' : ', a steady rupee';
    parts.push(`USD/INR ${moved(inr.day)} to ${fmt(inr.level)}${weaker}`);
  }
  return parts.length ? `${parts.join('. ')}.` : null;
}

function yieldSentence(groups) {
  const us = find(groups, 'us10y');
  if (!us) return null;
  const month = Number.isFinite(us.month) ? ` and ${bp(us.month)} over a month` : '';
  return `The US 10-year yield closed at ${fmt(us.level, 3)}%, ${bp(us.day)} on the day${month}.`;
}

function commoditySentence(groups) {
  const rows = ['brent', 'gold', 'copper'].map((id) => find(groups, id)).filter(Boolean);
  if (!rows.length) return null;
  const items = rows.map((r) => `${r.name} ${moved(r.day)} to ${fmt(r.level)}`);
  return `${items.join('. ')}.`;
}

/**
 * The fact sentences in reading order, skipping any the data cannot support.
 * @param {Array} groups output of buildRoundup
 * @param {Map<string, number[]>} closesById a year of closes by instrument id
 * @returns {string[]}
 */
export function describeMoves(groups, closesById = new Map()) {
  return [
    equitiesSentence(inGroup(groups, 'equities')),
    indiaSentence(groups, closesById),
    currencySentence(groups),
    yieldSentence(groups),
    commoditySentence(groups),
  ].filter(Boolean);
}

const MOVE_MIN = 1; // a month or year move smaller than this (in % or bp-equivalent) is not worth a clause
const NEAR_EDGE = 0.05; // within 5% of the 52-week range's top or bottom

/** The move in words, in the unit the row uses: "3.8%" or "12 bp". */
const size = (value, kind) => (kind === 'yield' ? `${fmt(Math.abs(value), 0)} bp` : `${fmt(Math.abs(value), 1)}%`);

/** Where the latest close sits in its 52-week range, as a phrase, or null mid-range. */
function rangePhrase(closes) {
  if (!Array.isArray(closes) || closes.length < 20) return null;
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  if (hi === lo) return null;
  const position = (closes[closes.length - 1] - lo) / (hi - lo);
  if (position >= 1 - NEAR_EDGE) return 'at or near its 52-week high';
  if (position <= NEAR_EDGE) return 'at or near its 52-week low';
  return null;
}

/** What the move means for a currency pair, where the pair has a plain reading. */
const CURRENCY_READING = Object.freeze({
  usdinr: (day) => (day > 0 ? 'a weaker rupee' : 'a stronger rupee'),
  eurusd: (day) => (day > 0 ? 'a stronger euro' : 'a weaker euro'),
  gbpusd: (day) => (day > 0 ? 'a stronger pound' : 'a weaker pound'),
  usdjpy: (day) => (day > 0 ? 'a weaker yen' : 'a stronger yen'),
  dxy: (day) => (day > 0 ? 'a stronger dollar' : 'a weaker dollar'),
});

/**
 * One short note for a row of the table: how today's move sits against the month, and where the close sits in its
 * 52-week range. It states what the numbers show and nothing about why. Empty when there is nothing worth saying.
 * @param {{ id: string, kind: string, day: number, month: number|null }} row a roundup row
 * @param {number[]} [closes] a year of closes, oldest first
 * @returns {string}
 */
export function metricNote(row, closes = []) {
  const parts = [];
  const flatDay = !Number.isFinite(row.day) || Math.abs(row.day) < FLAT_BAND;
  const monthBig = Number.isFinite(row.month) && Math.abs(row.month) >= MOVE_MIN;
  if (!flatDay && monthBig && Math.sign(row.day) !== Math.sign(row.month)) {
    parts.push(`${row.day > 0 ? 'Up' : 'Down'} on the day, against a ${row.month > 0 ? 'gain' : 'fall'} of ${size(row.month, row.kind)} over the month`);
  } else if (!flatDay && monthBig) {
    parts.push(`Extends a ${size(row.month, row.kind)} ${row.month > 0 ? 'gain' : 'decline'} over the month`);
  } else if (flatDay && monthBig) {
    parts.push(`Little changed on the day, ${row.month > 0 ? 'up' : 'down'} ${size(row.month, row.kind)} over the month`);
  }
  const range = rangePhrase(closes);
  if (range) parts.push(parts.length ? `and ${range}` : `Close is ${range}`);
  const reading = CURRENCY_READING[row.id];
  if (reading && !flatDay) parts.push(parts.length ? `(${reading(row.day)})` : `Move means ${reading(row.day)}`);
  return parts.length ? `${parts.join(' ')}.` : '';
}
