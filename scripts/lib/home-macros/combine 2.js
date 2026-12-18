/**
 * Picks one figure per country for an indicator served by several sources in priority order (e.g. OECD monthly,
 * then IMF and World Bank yearly). The figure whose period ends latest wins, so a monthly figure from last month
 * beats last year's annual one, and an OECD series that stopped in 2021 loses to the IMF's 2025 figure. On a tie
 * the source listed first wins. Values are never blended: the published figure carries the one source it came from.
 */

/** Comparable end of a period: '2025' -> '2025-12-31', '2026-Q3' -> '2026-09-31', '2026-11' -> '2026-11-31'. */
export function periodEnd(period) {
  const quarter = /^(\d{4})-Q([1-4])$/.exec(period);
  if (quarter) return `${quarter[1]}-${String(Number(quarter[2]) * 3).padStart(2, '0')}-31`;
  const [year, month = '12', day = '31'] = period.split('-');
  return `${year}-${month}-${day}`;
}

/**
 * @param {Array<{ value: unknown, period: string|null, order: number }>} candidates  order = source position
 * @returns the winning candidate, or null when none has a value
 */
export function pickFreshest(candidates) {
  const usable = candidates.filter((c) => typeof c.value === 'number' && Number.isFinite(c.value) && typeof c.period === 'string');
  usable.sort((a, b) => periodEnd(b.period).localeCompare(periodEnd(a.period)) || a.order - b.order);
  return usable[0] ?? null;
}
