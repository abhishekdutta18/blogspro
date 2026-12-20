/**
 * The Forecast page's instrument picker (pages/forecast.astro): the Markets table's groups (lib/marketRows.js)
 * with, for each row, the chart format of its display style. The homepage forecast panel gets that format from
 * the Markets table's live feed; the Forecast page has no table, so the format is chosen at build time.
 */

const DEFAULT_STYLE = 'num';

/**
 * @param {{ groups: Array<{ id: string, title: string, rows: Array<{ symbol: string, name: string }> }>,
 *   instruments: Array<{ symbol: string, style: string }>, formats: Record<string, object> }} source
 * @returns {Array<{ id: string, title: string, options: Array<{ symbol: string, name: string, fmt: object }> }>}
 */
export function forecastPickerGroups({ groups, instruments, formats }) {
  const styleOf = new Map(instruments.map((instrument) => [instrument.symbol, instrument.style]));
  const formatOf = (symbol) => formats[styleOf.get(symbol)] ?? formats[DEFAULT_STYLE];
  return groups.map(({ id, title, rows }) => ({
    id,
    title,
    options: rows.map(({ symbol, name }) => ({ symbol, name, fmt: formatOf(symbol) })),
  }));
}
