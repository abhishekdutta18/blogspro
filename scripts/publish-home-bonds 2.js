/**
 * Publishes the Indian government bond yield curve from CCIL to data/bonds.json
 * (https://blogspro.in/data/bonds.json):
 *   { generatedAt, sources: { tenorwise, zcyc, worldgovbonds }, tenorsSource: 'ccil' | 'worldgovernmentbonds',
 *     tenors:  { asOn, gsec: [{ bucket, years, security, yield }], sgs: [...] } | null,
 *     zcyc:    { latest: { date, params, curve: [[years, yield]] }, previous: {...} | null } | null,
 *     history: [{ date, params, y10 }] }   (oldest first, at most HISTORY_DAYS entries)
 * CCIL only shows the latest two curve fits without a sign-in, so `history` is built up here, one fitted
 * curve per business day, and feeds the 10-year yield forecast once it is long enough.
 * Usage: node scripts/publish-home-bonds.js [--out <path>]   (default: data/bonds.json under the cwd)
 * Each page is read with a plain fetch, then headless Chrome; tenor yields fall back to worldgovernmentbonds.com when
 * CCIL fails both ways. Each part keeps its last good copy when its sources fail. Exits 1 when nothing could be read.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CCIL_SOURCES, parseTenorwise, parseZcyc, nssYield, zcycCurve } from './lib/home-bonds/ccil.js';
import { WGB_SOURCE, parseWorldGovBonds } from './lib/home-bonds/worldgovbonds.js';
import { plainStep, renderStep, loadFirstParsed } from './lib/home-bonds/page-source.js';
import { renderPage } from './lib/home-bonds/headless.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

export const HISTORY_DAYS = 400;
const BENCHMARK_YEARS = 10;

/** Loads one source through the steps, logging each failed step and what finally worked. Null when all failed. */
async function load(name, url, parse, steps) {
  const { data, via, errors } = await loadFirstParsed(url, parse, steps);
  (errors ?? []).forEach((e) => console.warn(`⚠️ [Bonds] ${name}: ${e}`));
  if (data && via !== steps[0].name) console.warn(`⚠️ [Bonds] ${name}: read via ${via}`);
  return data;
}

const fit = (row) => (row ? { date: row.date, params: row.params, curve: zcycCurve(row.params) } : null);
const round4 = (n) => Math.round(n * 10_000) / 10_000;

/** Previous history plus the newly seen fits, one per date (newest copy wins), oldest first, capped. */
export function mergeHistory(previous = [], fits = []) {
  const byDate = new Map(previous.map((h) => [h.date, h]));
  fits.forEach((f) => byDate.set(f.date, { date: f.date, params: f.params, y10: round4(nssYield(f.params, BENCHMARK_YEARS)) }));
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-HISTORY_DAYS);
}

/**
 * Tenor yields: CCIL first (plain fetch, then headless Chrome), then worldgovernmentbonds.com (headless Chrome only,
 * its table is drawn by JavaScript). Returns { tenors, source } or null. The curve parameters have no second source.
 */
async function loadTenors(fetchImpl, render) {
  const ccil = await load('CCIL tenorwise yields', CCIL_SOURCES.tenorwise, parseTenorwise, [plainStep(fetchImpl), renderStep(render)]);
  if (ccil) return { tenors: ccil, source: 'ccil' };
  const wgb = await load('worldgovernmentbonds.com yields', WGB_SOURCE, parseWorldGovBonds, [renderStep(render)]);
  return wgb ? { tenors: wgb, source: 'worldgovernmentbonds' } : null;
}

async function loadZcyc(fetchImpl, render) {
  return load('CCIL ZCYC parameters', CCIL_SOURCES.zcyc, (html) => {
    const rows = parseZcyc(html);
    return rows.length ? rows : null;
  }, [plainStep(fetchImpl), renderStep(render)]);
}

/**
 * Reads the sources and merges them with the previous file. Returns { written, fresh, out }.
 * The sources are read one after the other so a bad day never has two browsers open on the small VPS.
 */
export async function publishHomeBonds({ out, fetchImpl = fetch, render = renderPage, now = Date.now() }) {
  const previous = readJsonFile(out);
  const found = await loadTenors(fetchImpl, render);
  const fits = await loadZcyc(fetchImpl, render);
  const fresh = [found && 'tenors', fits && 'zcyc'].filter(Boolean);
  if (fresh.length === 0) return { written: false, fresh, out };
  writeJsonAtomically(out, {
    generatedAt: now,
    sources: { ...CCIL_SOURCES, worldgovbonds: WGB_SOURCE },
    tenorsSource: found ? found.source : previous?.tenorsSource ?? 'ccil',
    tenors: found?.tenors ?? previous?.tenors ?? null,
    zcyc: fits ? { latest: fit(fits[0]), previous: fit(fits[1]) } : previous?.zcyc ?? null,
    history: mergeHistory(previous?.history, fits ?? []),
  });
  return { written: true, fresh, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeBonds({ out: outPath(process.argv, 'data/bonds.json') });
  if (!result.written) {
    console.error(`❌ [Bonds] CCIL did not answer; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Bonds] refreshed ${result.fresh.join(' + ')} -> ${result.out}`);
}
