/**
 * Rules for the pre-open note's analyst view that a figure check cannot make: no ranking claims (the data is not
 * checked for "largest" or "worst") and sector calls that fit the board's house stance.
 */
const RANKING = /\b(largest|biggest|smallest|worst|best|strongest|weakest|highest|lowest|steepest|sharpest|most (?:affected|pronounced|significant|notable|severe)|the only|only (?:sector|index))\b/i;
export const RANKING_PROBLEM = 'Do not rank or compare ("largest", "worst", "strongest"): rankings are not checked against the data. State the figure itself.';
export const hasRanking = (text) => RANKING.test(text);

const BEARISH = new Set(['bearish', 'cautious']);
const BULLISH = new Set(['bullish', 'constructive']);
export const MIN_SECTOR_CALLS = 3;
const count = (sectors, call) => sectors.filter((s) => s.call === call).length;

/** A problem when the sector calls contradict the house stance, else null. Skipped without a stance or with fewer than 3 calls. */
export function stanceProblem(sectors, stance) {
  if (!stance || sectors.length < MIN_SECTOR_CALLS) return null;
  const half = sectors.length / 2;
  if (BEARISH.has(stance) && count(sectors, 'overweight') > half) return `The house stance is ${stance}: most sector calls cannot be overweight.`;
  if (BULLISH.has(stance) && count(sectors, 'underweight') > half) return `The house stance is ${stance}: most sector calls cannot be underweight.`;
  if (stance === 'neutral' && new Set(sectors.map((s) => s.call)).size === 1) return 'The house stance is neutral: the sector calls must not all point the same way; include at least one overweight and one underweight.';
  return null;
}
