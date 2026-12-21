/**
 * Publishes macro indicators for the ten largest economies to data/macros.json (https://blogspro.in/data/macros.json):
 *   { generatedAt,
 *     indicators: { gdpGrowth: { label, unit, frequency, source, code, sourceUrl }, ... },
 *     sections:   { gdpGrowth: { fetchedAt, error, sources: { OECD: null | error, ... } }, ... },
 *     countries:  { US: { name, gdpGrowth: { value, period, frequency, source, fetchedAt, history: [{ period, value }], note? }, ... } } }
 * A figure with nothing to report has `value: null` and a `reason`. Sources are free and keyless: World Bank
 * WDI, IMF DataMapper, the OECD SDMX API and BIS (see lib/home-macros/indicators.js). An indicator can have
 * several sources; per country the figure with the latest period wins and names its source. Each indicator keeps
 * its last good copy when all its sources fail, with the original fetchedAt, so `sections` and the figures show
 * how old each one is.
 * Usage: node scripts/publish-home-macros.js [--out <path>]   (default: data/macros.json under the cwd)
 * Exits 1 when no source answered.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNTRIES } from './lib/home-macros/countries.js';
import { INDICATORS } from './lib/home-macros/indicators.js';
import { countryFigures } from './lib/home-macros/figures.js';
import { makeFetchers } from './lib/home-macros/http.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

async function fetchSource(source, context) {
  try {
    return { source: source.source, frequency: source.frequency, series: await source.load(context) };
  } catch (error) {
    return { source: source.source, frequency: source.frequency, error: error.message };
  }
}

/** { indicator, results: one per source, error: set only when every source failed }. */
async function fetchSection(indicator, context) {
  const results = [];
  for (const source of indicator.sources) results.push(await fetchSource(source, context));
  const failures = results.filter((r) => r.error !== undefined);
  const error = failures.length === results.length ? failures.map((r) => `${r.source}: ${r.error}`).join('; ') : undefined;
  return { indicator, results, ...(error === undefined ? {} : { error }) };
}

const describe = ({ label, unit, frequency, source, code, sourceUrl }) => ({ label, unit, frequency, source, code, sourceUrl });

/** Section freshness; `sources` says how each source fared this run, so a partial outage is visible too. */
function sectionState({ indicator, results, error }, previous, now) {
  const earlier = previous?.sections?.[indicator.key]?.fetchedAt;
  const sources = Object.fromEntries(results.map((r) => [r.source, r.error ?? null]));
  return error === undefined
    ? { fetchedAt: now, error: null, sources }
    : { fetchedAt: Number.isFinite(earlier) ? earlier : null, error, sources };
}

/** Fetches every indicator, merges with the previous file and writes it. Returns { written, fresh, failed, out }. */
export async function publishHomeMacros({ out, fetchImpl = fetch, now = Date.now(), retryDelayMs }) {
  const previous = readJsonFile(out);
  const context = { ...makeFetchers({ fetchImpl, retryDelayMs }), year: new Date(now).getUTCFullYear(), now };
  const outcomes = [];
  for (const indicator of INDICATORS) outcomes.push(await fetchSection(indicator, context));
  const fresh = outcomes.filter((o) => o.error === undefined).map((o) => o.indicator.key);
  const failed = outcomes.filter((o) => o.error !== undefined).map((o) => o.indicator.key);
  // Sources that failed while another source of the same indicator answered.
  const partial = outcomes.flatMap((o) => (o.error === undefined ? o.results.filter((r) => r.error !== undefined).map((r) => `${o.indicator.key}/${r.source}`) : []));
  if (fresh.length === 0) return { written: false, fresh, failed, partial, out };
  writeJsonAtomically(out, {
    generatedAt: now,
    indicators: Object.fromEntries(INDICATORS.map((i) => [i.key, describe(i)])),
    sections: Object.fromEntries(outcomes.map((o) => [o.indicator.key, sectionState(o, previous, now)])),
    countries: Object.fromEntries(
      COUNTRIES.map((country) => [country.code, { name: country.name, ...countryFigures({ country, outcomes, previous, now }) }]),
    ),
  });
  return { written: true, fresh, failed, partial, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeMacros({ out: outPath(process.argv, 'data/macros.json') });
  if (!result.written) {
    process.stderr.write(`[Macros] no source answered (${result.failed.join(', ')}); ${result.out} left as it was.\n`);
    process.exit(1);
  }
  const failedNote = result.failed.length ? `; kept last good copy of ${result.failed.join(', ')}` : '';
  const partialNote = result.partial.length ? `; fell back past ${result.partial.join(', ')}` : '';
  process.stdout.write(`[Macros] refreshed ${result.fresh.join(', ')} -> ${result.out}${failedNote}${partialNote}\n`);
}
