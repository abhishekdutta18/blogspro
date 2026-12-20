/**
 * Builds the published figures from fetch results, with no mutation of the previous file or the parsed series.
 * An indicator's outcome lists one result per source ({ source, frequency, series } or { source, error }).
 * Per country:
 *   some source answered        -> the freshest figure among the answering sources (combine.js); the previous
 *                                  file's figure also competes when it came from a source that failed this run,
 *                                  so a one-day OECD outage does not swap last month's CPI for last year's
 *   answered, nobody has data   -> value null with a reason (never an older value from an answering source)
 *   every source failed         -> the previous file's figure unchanged (original fetchedAt), or a null saying
 *                                  the source is unavailable when there is none yet
 */
import { pickFreshest } from './combine.js';

const nothing = { value: null, period: null, history: [] };

export function freshFigure(indicator, series, country, now, { source = indicator.source, frequency = indicator.frequency } = {}) {
  const base = { frequency, source, fetchedAt: now };
  if (!series) {
    return { ...nothing, ...base, reason: `${indicator.source.replace(/, ([^,]+)$/, ' or $1')} has no ${indicator.label.toLowerCase()} figure for ${country.name}` };
  }
  return { value: series.value, period: series.period, ...base, history: series.history, ...(series.note ? { note: series.note } : {}) };
}

export function carriedFigure(indicator, previousFigure, error) {
  if (previousFigure && typeof previousFigure === 'object') return previousFigure;
  return { ...nothing, frequency: indicator.frequency, source: indicator.source, fetchedAt: null, reason: `source unavailable: ${error}` };
}

const answered = (results) => results.filter((r) => r.error === undefined);

function combinedFigure(indicator, results, country, previousFigure, now) {
  const failedSources = results.filter((r) => r.error !== undefined).map((r) => r.source);
  const candidates = results.flatMap((r, order) => {
    const series = r.error === undefined ? r.series[country.code] : null;
    return series ? [{ ...series, order, make: () => freshFigure(indicator, series, country, now, r) }] : [];
  });
  if (previousFigure && failedSources.includes(previousFigure.source)) {
    const order = results.findIndex((r) => r.source === previousFigure.source);
    candidates.push({ value: previousFigure.value, period: previousFigure.period, order, make: () => previousFigure });
  }
  const best = pickFreshest(candidates);
  return best ? best.make() : freshFigure(indicator, null, country, now);
}

/** { gdpGrowth: {...}, ... } for one country from this run's outcomes (see publish-home-macros.js). */
export function countryFigures({ country, outcomes, previous, now }) {
  return Object.fromEntries(
    outcomes.map(({ indicator, results, error }) => {
      const previousFigure = previous?.countries?.[country.code]?.[indicator.key];
      return [
        indicator.key,
        answered(results).length
          ? combinedFigure(indicator, results, country, previousFigure, now)
          : carriedFigure(indicator, previousFigure, error),
      ];
    }),
  );
}
