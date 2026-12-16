/**
 * Publishes macro indicators for the ten largest economies to data/macros.json (https://blogspro.in/data/macros.json):
 *   { generatedAt,
 *     indicators: { gdpGrowth: { label, unit, frequency, source, code, sourceUrl }, ... },
 *     sections:   { gdpGrowth: { fetchedAt, error }, ... },
 *     countries:  { US: { name, gdpGrowth: { value, period, frequency, source, fetchedAt, history: [{ period, value }], note? }, ... } } }
 * A figure with nothing to report has `value: null` and a `reason`. Sources are free and keyless: World Bank
 * WDI, IMF DataMapper and BIS (see lib/home-macros/indicators.js). Each indicator keeps its last good copy when
 * its source fails, with the original fetchedAt, so `sections` and the figures show how old each one is.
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

async function fetchSection(indicator, context) {
  try {
    return { indicator, series: await indicator.load(context) };
  } catch (error) {
    return { indicator, error: error.message };
  }
}

const describe = ({ label, unit, frequency, source, code, sourceUrl }) => ({ label, unit, frequency, source, code, sourceUrl });

function sectionState({ indicator, error }, previous, now) {
  const earlier = previous?.sections?.[indicator.key]?.fetchedAt;
  return error === undefined ? { fetchedAt: now, error: null } : { fetchedAt: Number.isFinite(earlier) ? earlier : null, error };
}

/** Fetches every indicator, merges with the previous file and writes it. Returns { written, fresh, failed, out }. */
export async function publishHomeMacros({ out, fetchImpl = fetch, now = Date.now(), retryDelayMs }) {
  const previous = readJsonFile(out);
  const context = { ...makeFetchers({ fetchImpl, retryDelayMs }), year: new Date(now).getUTCFullYear() };
  const outcomes = [];
  for (const indicator of INDICATORS) outcomes.push(await fetchSection(indicator, context));
  const fresh = outcomes.filter((o) => o.error === undefined).map((o) => o.indicator.key);
  const failed = outcomes.filter((o) => o.error !== undefined).map((o) => o.indicator.key);
  if (fresh.length === 0) return { written: false, fresh, failed, out };
  writeJsonAtomically(out, {
    generatedAt: now,
    indicators: Object.fromEntries(INDICATORS.map((i) => [i.key, describe(i)])),
    sections: Object.fromEntries(outcomes.map((o) => [o.indicator.key, sectionState(o, previous, now)])),
    countries: Object.fromEntries(
      COUNTRIES.map((country) => [country.code, { name: country.name, ...countryFigures({ country, outcomes, previous, now }) }]),
    ),
  });
  return { written: true, fresh, failed, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeMacros({ out: outPath(process.argv, 'data/macros.json') });
  if (!result.written) {
    process.stderr.write(`[Macros] no source answered (${result.failed.join(', ')}); ${result.out} left as it was.\n`);
    process.exit(1);
  }
  const failedNote = result.failed.length ? `; kept last good copy of ${result.failed.join(', ')}` : '';
  process.stdout.write(`[Macros] refreshed ${result.fresh.join(', ')} -> ${result.out}${failedNote}\n`);
}
