/**
 * Builds the published figures from fetch results, with no mutation of the previous file or the parsed series.
 * Three cases per indicator and country:
 *   section answered, country has data     -> the new figure
 *   section answered, country has no data  -> value null with a reason (never an older value)
 *   section failed                         -> the previous file's figure unchanged (original fetchedAt), or a
 *                                             null saying the source is unavailable when there is none yet
 */
const nothing = { value: null, period: null, history: [] };

export function freshFigure(indicator, series, country, now) {
  const base = { frequency: indicator.frequency, source: indicator.source, fetchedAt: now };
  if (!series) {
    return { ...nothing, ...base, reason: `${indicator.source} has no ${indicator.label.toLowerCase()} figure for ${country.name}` };
  }
  return { value: series.value, period: series.period, ...base, history: series.history, ...(series.note ? { note: series.note } : {}) };
}

export function carriedFigure(indicator, previousFigure, error) {
  if (previousFigure && typeof previousFigure === 'object') return previousFigure;
  return { ...nothing, frequency: indicator.frequency, source: indicator.source, fetchedAt: null, reason: `source unavailable: ${error}` };
}

/** { gdpGrowth: {...}, ... } for one country from this run's outcomes (see publish-home-macros.js). */
export function countryFigures({ country, outcomes, previous, now }) {
  return Object.fromEntries(
    outcomes.map(({ indicator, series, error }) => [
      indicator.key,
      error === undefined
        ? freshFigure(indicator, series[country.code] ?? null, country, now)
        : carriedFigure(indicator, previous?.countries?.[country.code]?.[indicator.key], error),
    ]),
  );
}
