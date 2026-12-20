/**
 * Shared shape of one parsed series: { value, period, history } where `history` holds the newest
 * HISTORY_POINTS observations, oldest first. A country with nothing to report is null, never a guess.
 */
export const HISTORY_POINTS = 10;

/**
 * @param {Array<{ period: string, value: unknown }>} points  in any order; periods sort as strings (YYYY, YYYY-MM)
 * @param {number} [limit]
 * @returns {{ value: number, period: string, history: Array<{ period: string, value: number }> } | null}
 */
export function toSeries(points, limit = HISTORY_POINTS) {
  const observed = points
    .filter((p) => typeof p.value === 'number' && Number.isFinite(p.value) && typeof p.period === 'string')
    .map((p) => ({ period: p.period, value: p.value }))
    .sort((a, b) => a.period.localeCompare(b.period))
    .slice(-limit);
  const latest = observed.at(-1);
  return latest ? { value: latest.value, period: latest.period, history: observed } : null;
}

/** Throws when no country has data: a response with nothing usable is a failed fetch, not ten gaps. */
export function requireAnyData(byCountry, source) {
  if (Object.values(byCountry).every((s) => s === null)) throw new Error(`${source}: no data for any of the ten countries`);
  return byCountry;
}
