/**
 * Reasoning for the morning starter, written by code from the roundup rows.
 *
 * Two layers, kept apart on purpose. An observation is arithmetic on the table's numbers. An inference is what
 * those numbers usually mean, stated with the condition that triggers it ("a firmer dollar with higher US
 * yields tends to tighten conditions"). Neither names a cause for a move: that needs a headline, and the writer
 * stage may add one only when a supplied headline states it.
 */

const FLAT_BAND = 0.05;
const SWING_WINDOW = 60;
const UNUSUAL = 1.5;
const QUIET = 0.5;

const fmt = (n, d = 1) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const find = (groups, id) => groups.flatMap((g) => g.rows).find((r) => r.id === id);
const up = (r) => Number.isFinite(r?.day) && r.day > FLAT_BAND;
const down = (r) => Number.isFinite(r?.day) && r.day < -FLAT_BAND;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Why each market matters, as plain durable facts about what it is and what it responds to. */
export const WHY_IT_MATTERS = Object.freeze({
  dow: 'A price-weighted index of 30 large US companies, so a few high-priced shares carry extra weight.',
  sp500: 'The broad US large-cap benchmark and the most-followed gauge of US equity sentiment.',
  nasdaq: 'Weighted towards technology and growth shares, which tend to be more sensitive to interest rates than the other US indices.',
  ftse: 'Large weights in energy, banks and miners, so it often follows commodity prices more closely than other equity benchmarks.',
  nikkei: 'Exporters make up much of the index, so a weaker yen tends to help it.',
  hangseng: 'Dominated by Chinese companies listed in Hong Kong, so it reflects sentiment on China’s growth and policy.',
  nifty: 'India’s main large-cap benchmark, and the reference for the Indian open.',
  sensex: 'Tracks 30 of India’s largest companies and usually moves with the Nifty 50.',
  us10y: 'The benchmark for global borrowing costs. Higher yields raise the rate at which future earnings are discounted.',
  dxy: 'The dollar against a basket of six currencies, led by the euro. It tends to firm when US rates rise or investors want safety.',
  eurusd: 'The most traded currency pair, driven by the gap between US and euro-area interest rates and growth.',
  gbpusd: 'Sensitive to expectations for UK interest rates relative to those in the US.',
  usdjpy: 'Often rises when US yields rise relative to Japanese yields. The yen is also a common safe-haven currency.',
  usdinr: 'A higher figure means a weaker rupee, which raises the rupee cost of imported oil.',
  brent: 'India imports most of its crude, so higher oil raises the import bill and the risk to inflation.',
  gold: 'Tends to rise when real yields fall or the dollar weakens, and when investors want a hedge.',
  copper: 'Used across construction and manufacturing, so it is read as a gauge of industrial demand, particularly in China.',
});

/**
 * Mean absolute daily move over the last SWING_WINDOW sessions, in the row's own unit (% or bp).
 * @param {number[]} closes oldest first
 * @param {'pct'|'yield'} kind
 * @returns {number|null}
 */
export function usualSwing(closes, kind) {
  if (!Array.isArray(closes) || closes.length < 20) return null;
  const tail = closes.slice(-(SWING_WINDOW + 1));
  const moves = tail.slice(1).map((c, i) => (kind === 'yield' ? (c - tail[i]) * 100 : ((c - tail[i]) / tail[i]) * 100));
  const swing = mean(moves.map(Math.abs));
  return swing > 0 ? swing : null;
}

/** How today's move compares with the usual daily swing, as a sentence, or null when it is unremarkable. */
export function swingSentence(row, closes) {
  const swing = usualSwing(closes, row.kind);
  if (swing === null || !Number.isFinite(row.day)) return null;
  const ratio = Math.abs(row.day) / swing;
  const unit = row.kind === 'yield' ? 'bp' : '%';
  const usual = `${fmt(swing, row.kind === 'yield' ? 0 : 2)}${row.kind === 'yield' ? ' bp' : '%'}`;
  if (ratio >= UNUSUAL) return `Today’s move is about ${fmt(ratio)} times its usual daily swing of ${usual}.`;
  if (ratio <= QUIET && Math.abs(row.day) >= FLAT_BAND) return `A quiet session against a usual daily swing of ${usual}.`.replace(unit === 'bp' ? '' : '', '');
  return null;
}

const averageDay = (groups, ids) => {
  const days = ids.map((id) => find(groups, id)?.day).filter(Number.isFinite);
  return days.length ? mean(days) : null;
};
const sentenceMove = (value) => `${value > 0 ? 'rose' : 'fell'} ${fmt(Math.abs(value), 2)}% on average`;

function breadth(groups) {
  const rows = groups.find((g) => g.id === 'equities')?.rows.filter((r) => Number.isFinite(r.day)) ?? [];
  if (rows.length < 4) return null;
  const rising = rows.filter(up).length;
  const us = averageDay(groups, ['dow', 'sp500', 'nasdaq']);
  const asia = averageDay(groups, ['nikkei', 'hangseng', 'nifty', 'sensex']);
  const observation = `${rising} of ${rows.length} equity benchmarks rose.${us !== null && asia !== null ? ` The US indices ${sentenceMove(us)} and the Asian ones ${sentenceMove(asia)}.` : ''}`;
  const opposite = us !== null && asia !== null && Math.sign(us) !== Math.sign(asia) && Math.abs(us) >= FLAT_BAND && Math.abs(asia) >= FLAT_BAND;
  return {
    heading: 'Breadth and regions',
    observation,
    inference: opposite
      ? 'Asian markets trade before Europe and the US, so part of the US move may not yet be in Asian prices. Whether the gap closes is the question for the Indian open.'
      : 'US and Asian indices moved in the same direction, which points to a shared driver and not a regional one.',
  };
}

function ratesAndDollar(groups) {
  const dxy = find(groups, 'dxy');
  const us10y = find(groups, 'us10y');
  if (!dxy || !us10y || !Number.isFinite(dxy.day) || !Number.isFinite(us10y.day)) return null;
  const observation = `The dollar index ${dxy.day > 0 ? 'rose' : 'fell'} ${fmt(Math.abs(dxy.day), 2)}% and the US 10-year yield moved ${us10y.day > 0 ? 'up' : 'down'} ${fmt(Math.abs(us10y.day), 0)} bp.`;
  let inference = 'The dollar and US yields moved in different directions, so rates give no single signal today.';
  if (up(dxy) && up(us10y)) inference = 'A firmer dollar with higher US yields usually means tighter financial conditions, which tend to weigh on emerging-market currencies and Asian equities.';
  if (down(dxy) && down(us10y)) inference = 'A softer dollar with lower US yields usually eases conditions for emerging markets.';
  return { heading: 'Rates and the dollar', observation, inference };
}

function indiaChannel(groups) {
  const brent = find(groups, 'brent');
  const inr = find(groups, 'usdinr');
  if (!brent || !inr) return null;
  const observation = `Brent ${brent.day > 0 ? 'rose' : 'fell'} ${fmt(Math.abs(brent.day), 2)}% and USD/INR ${inr.day > 0 ? 'rose' : 'fell'} ${fmt(Math.abs(inr.day), 2)}%.`;
  let inference = 'Crude and the rupee did not move together, so the import-bill effect is mixed.';
  if (up(brent) && up(inr)) inference = 'Dearer crude and a weaker rupee work against India together, because oil is mostly imported and paid for in dollars.';
  if (down(brent) && down(inr)) inference = 'Cheaper crude and a stronger rupee both ease India’s import bill.';
  return { heading: 'Oil and the rupee', observation, inference };
}

function indiaVsUs(groups) {
  const nifty = find(groups, 'nifty');
  const sp = find(groups, 'sp500');
  if (!nifty || !sp || !Number.isFinite(nifty.month) || !Number.isFinite(sp.month)) return null;
  const gap = nifty.month - sp.month;
  const lead = gap >= 0 ? 'India has outperformed' : 'India has lagged';
  const sign = (v) => `${v > 0 ? 'up' : 'down'} ${fmt(Math.abs(v), 1)}%`;
  return {
    heading: 'India against the US',
    observation: `Over a month the Nifty 50 is ${sign(nifty.month)} and the S&P 500 ${sign(sp.month)}, so ${lead.toLowerCase()} by ${fmt(Math.abs(gap), 1)} points.`,
    inference: Math.abs(gap) < 1 ? 'The two markets have tracked each other closely over the month.' : `${lead} over the month; that is a statement about relative performance, not a forecast.`,
  };
}

function safeHaven(groups) {
  const gold = find(groups, 'gold');
  const copper = find(groups, 'copper');
  if (!gold || !copper) return null;
  const observation = `Gold ${gold.day > 0 ? 'rose' : 'fell'} ${fmt(Math.abs(gold.day), 2)}% and copper ${copper.day > 0 ? 'rose' : 'fell'} ${fmt(Math.abs(copper.day), 2)}%.`;
  let inference = 'Gold and copper pointed different ways, which is the usual split between a defensive bid and a growth bid.';
  if (up(gold) && up(copper)) inference = 'Both rose, which fits a broad commodity bid more than a flight to safety.';
  if (down(gold) && down(copper)) inference = 'Both fell, which fits weaker commodity demand more than a rotation between them.';
  if (up(gold) && down(copper)) inference = 'Gold up with copper down points to a defensive bid more than a growth bid.';
  return { heading: 'Gold and copper', observation, inference };
}

function unusualMoves(groups, closesById) {
  const scored = groups.flatMap((g) => g.rows).map((r) => {
    const swing = usualSwing(closesById.get(r.id), r.kind);
    return swing && Number.isFinite(r.day) ? { r, ratio: Math.abs(r.day) / swing } : null;
  }).filter((x) => x && x.ratio >= UNUSUAL).sort((a, b) => b.ratio - a.ratio).slice(0, 3);
  if (!scored.length) return null;
  const items = scored.map(({ r, ratio }) => `${r.name} (${fmt(ratio)} times its usual daily swing)`).join(', ');
  return {
    heading: 'Largest moves for their size',
    observation: `Measured against each market’s own recent daily swing, the most unusual moves were ${items}.`,
    inference: 'A large move in a normally quiet market says more than the same percentage in a volatile one.',
  };
}

/**
 * The readings in reading order, skipping any the data cannot support.
 * @param {Array} groups output of buildRoundup
 * @param {Map<string, number[]>} closesById a year of closes by instrument id
 * @returns {Array<{ heading: string, observation: string, inference: string }>}
 */
export function buildReadings(groups, closesById = new Map()) {
  return [breadth(groups), ratesAndDollar(groups), indiaChannel(groups), indiaVsUs(groups), safeHaven(groups), unusualMoves(groups, closesById)].filter(Boolean);
}
