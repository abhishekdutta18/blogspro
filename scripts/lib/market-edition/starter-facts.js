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
