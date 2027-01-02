/**
 * Publishes TimesFM forecasts (BigQuery AI.FORECAST) to data/forecasts.json
 * (https://blogspro.in/data/forecasts.json):
 *   { generatedAt, model, confidence,
 *     daily: { horizon, series: [{ id, history: [['YYYY-MM-DD', close]], forecast: [{ step, value, lower, upper }] }] },
 *     macro: { horizon, series: [{ key, label, frequency, history: [['YYYY-MM', value]],
 *                                  forecast: [{ period: 'YYYY-MM', value, lower, upper }] }] } }
 * Daily series are the last year of closes (Yahoo) of every instrument in the homepage Markets table, the
 * 17 core ones first and then the wider set (home-universe.js), plus the CCIL 10-year zero rate
 * ('IN10Y', from data/bonds.json once it has enough days); forecasts are the next trading sessions.
 * Macro series come from data/policy.json (MoSPI history); forecasts are the next periods.
 * The lower/upper bounds are TimesFM's 80% prediction interval. Model output, not advice.
 * Engines: BigQuery AI.FORECAST (TimesFM 2.0) first; when it fails for a section (sign-in, quota, query
 * error) the same series go to TimesFM running locally on this server (lib/home-forecasts/local.js). Each
 * section records { engine, model } so the page can say which one answered.
 * Each run also records what it published in forecast-ledger.jsonl (with briefing stances), grades calls
 * whose outcome has arrived in forecast-grades.jsonl and rewrites forecast-scorecard.json
 * (lib/home-forecasts/track-record.js).
 * Usage: node scripts/publish-home-forecasts.js [--out <path>]  (reads data/bonds.json and data/policy.json
 * next to the output). Runs once a day. A section both engines failed keeps its previous copy. Exits 1
 * when nothing was forecast.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleAuth } from 'google-auth-library';
import { completedCloses } from './lib/home-forecasts/closes.js';
import { isAlwaysOpen } from './lib/home-forecasts/grade.js';
import { HOME_INSTRUMENTS } from './lib/market-edition/home-markets.js';
import { EXTENDED_INSTRUMENTS } from './lib/market-edition/home-universe.js';
import { buildForecastRequest, parseForecastResponse, runQuery, sessionPoints, monthStart, addMonths, MONTHS_PER_STEP, MODEL, CONFIDENCE } from './lib/home-forecasts/timesfm.js';
import { localForecaster } from './lib/home-forecasts/local.js';
import { updateTrackRecord, fetchBriefingIndex } from './lib/home-forecasts/track-record.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

export const DAILY_HORIZON = 5;
export const MACRO_HORIZON = 3;
export const MIN_DAILY_POINTS = 30;
export const MIN_MACRO_POINTS = 6;
const SHOWN_SESSIONS = 120; // history kept in the file for the chart (about six months)
const CHART_URL = 'https://query2.finance.yahoo.com/v8/finance/chart/';
const REQUEST_TIMEOUT_MS = 15_000;
const YAHOO_CONCURRENCY = 3;

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * The Markets table's core and main wider instruments get a daily forecast; its sectors, companies and extra indices
 * (WIDER_INSTRUMENTS beyond EXTENDED_INSTRUMENTS) do not. Core instruments go first, so a Yahoo rate limit
 * (which stops the run's requests for the day) only ever leaves wider ones out.
 */
export const FORECAST_INSTRUMENTS = Object.freeze([...HOME_INSTRUMENTS, ...EXTENDED_INSTRUMENTS]);

/** One year of finished daily closes per Markets-table instrument: [{ id, closes: [{ t, close }] }], failures skipped. */
async function fetchDailyCloses(fetchImpl, now) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < FORECAST_INSTRUMENTS.length) {
      const instrument = FORECAST_INSTRUMENTS[next];
      next += 1;
      try {
        const res = await fetchImpl(`${CHART_URL}${encodeURIComponent(instrument.yahoo)}?interval=1d&range=1y`, {
          headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.status === 429) break; // leave the rest for tomorrow rather than push a rate limit
        if (res.ok) results.push({ id: instrument.symbol, closes: completedCloses(await res.json(), now, { continuous: isAlwaysOpen(instrument.symbol) }) });
      } catch (error) {
        console.warn(`⚠️ [Forecasts] ${instrument.symbol} history unavailable: ${error.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: YAHOO_CONCURRENCY }, worker));
  return results;
}

/** Daily series ready to forecast: [{ id, dates, values }] with at least MIN_DAILY_POINTS sessions. */
export function dailyInputs(closesById, bondHistory = []) {
  const series = closesById.map(({ id, closes }) => ({ id, dates: closes.map((c) => isoDay(c.t)), values: closes.map((c) => c.close) }));
  const gsec = bondHistory.filter((h) => Number.isFinite(h.y10));
  series.push({ id: 'IN10Y', dates: gsec.map((h) => h.date), values: gsec.map((h) => h.y10) });
  return series.filter((s) => s.values.length >= MIN_DAILY_POINTS);
}

/** The newest run of points spaced exactly `step` months apart (TimesFM needs regular spacing). */
export function regularTail(points, step) {
  let start = points.length - 1;
  while (start > 0 && addMonths(points[start - 1][0], step) === points[start][0]) start -= 1;
  return points.slice(start);
}

/** Macro series ready to forecast, from policy.json's macro.history. */
export function macroInputs(history = []) {
  return history
    .filter((s) => MONTHS_PER_STEP[s.frequency])
    .map((s) => ({ ...s, points: regularTail(s.points, MONTHS_PER_STEP[s.frequency]) }))
    .filter((s) => s.points.length >= MIN_MACRO_POINTS);
}

/**
 * A forecaster takes [{ id, points: [[ISO time, value]] }] and a horizon and returns { model, forecasts: Map }.
 * The BigQuery one signs in on first use, so a sign-in failure is just another failure the fallback handles.
 */
export function bigQueryForecaster(query) {
  let runner = query ? Promise.resolve(query) : null;
  return async (series, horizon) => {
    runner ??= bigQueryRunner();
    const run = await runner.catch((error) => { runner = null; throw new Error(`BigQuery sign-in failed: ${error.message}`); });
    const forecasts = parseForecastResponse(await run(buildForecastRequest(series, { horizon })));
    if (forecasts.size === 0) throw new Error('BigQuery returned no forecasts');
    return { model: `${MODEL} (Google, via BigQuery AI.FORECAST)`, forecasts };
  };
}

/** Adapts the local forecaster (values only, no timestamps) to the same input shape. */
const localFromPoints = (local) => (series, horizon) => local(series.map(({ id, points }) => ({ id, values: points.map((p) => p[1]) })), horizon);

/** Tries each engine in turn; returns { engine, model, forecasts } from the first that answers. */
export async function forecastWith(engines, name, series, horizon) {
  const errors = [];
  for (const [engine, forecast] of engines) {
    try {
      return { engine, ...(await forecast(series, horizon)) };
    } catch (error) {
      errors.push(`${engine}: ${error.message}`);
      console.warn(`⚠️ [Forecasts] ${name} via ${engine} failed: ${error.message}`);
    }
  }
  throw new Error(errors.join('; '));
}

async function forecastDaily(fetchImpl, bonds, engines, now) {
  const inputs = dailyInputs(await fetchDailyCloses(fetchImpl, now), bonds?.history);
  if (inputs.length === 0) return null;
  const series = inputs.map((s) => ({ id: s.id, points: sessionPoints(s.values, now) }));
  const { engine, model, forecasts } = await forecastWith(engines, 'daily', series, DAILY_HORIZON);
  const shaped = inputs.filter((s) => forecasts.has(s.id)).map((s) => ({
    id: s.id,
    history: s.dates.map((d, i) => [d, s.values[i]]).slice(-SHOWN_SESSIONS),
    forecast: forecasts.get(s.id),
  }));
  return shaped.length ? { horizon: DAILY_HORIZON, engine, model, series: shaped } : null;
}

async function forecastMacro(policy, engines) {
  const inputs = macroInputs(policy?.macro?.history);
  if (inputs.length === 0) return null;
  const series = inputs.map((s) => ({ id: s.key, points: s.points.map(([k, v]) => [monthStart(k), v]) }));
  const { engine, model, forecasts } = await forecastWith(engines, 'macro', series, MACRO_HORIZON);
  const shaped = inputs.filter((s) => forecasts.has(s.key)).map((s) => ({
    key: s.key,
    label: s.label,
    frequency: s.frequency,
    history: s.points,
    forecast: forecasts.get(s.key).map(({ step, ...f }) => ({ period: addMonths(s.points.at(-1)[0], step * MONTHS_PER_STEP[s.frequency]), ...f })),
  }));
  return shaped.length ? { horizon: MACRO_HORIZON, engine, model, series: shaped } : null;
}

/** A BigQuery runner using the service account in GOOGLE_APPLICATION_CREDENTIALS. */
async function bigQueryRunner() {
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/bigquery'] });
  const [client, project] = await Promise.all([auth.getClient(), auth.getProjectId()]);
  return (body) => runQuery(body, { client, project });
}

async function attempt(name, task) {
  try {
    return await task();
  } catch (error) {
    console.warn(`⚠️ [Forecasts] ${name} failed: ${error.message}`);
    return null;
  }
}

/** The model line for the file: each distinct model that answered. */
const modelsUsed = (...sections) => [...new Set(sections.filter(Boolean).map((s) => s.model))].join('; ') || `${MODEL} (Google)`;

/**
 * Forecasts both sections and writes the file; a section every engine failed keeps its previous copy.
 * `query` stubs BigQuery and `local` stubs the local model in tests.
 */
export async function publishHomeForecasts({ out, fetchImpl = fetch, query, local = localForecaster(), now = Date.now() }) {
  const dir = path.dirname(out);
  const previous = readJsonFile(out);
  const engines = [['bigquery', bigQueryForecaster(query)], ['local', localFromPoints(local)]];
  const [daily, macro] = await Promise.all([
    attempt('daily forecast', () => forecastDaily(fetchImpl, readJsonFile(path.join(dir, 'bonds.json')), engines, now)),
    attempt('macro forecast', () => forecastMacro(readJsonFile(path.join(dir, 'policy.json')), engines)),
  ]);
  const fresh = [daily && `daily (${daily.engine})`, macro && `macro (${macro.engine})`].filter(Boolean);
  if (fresh.length === 0) return { written: false, fresh, out };
  const kept = { daily: daily ?? previous?.daily ?? null, macro: macro ?? previous?.macro ?? null };
  const published = { generatedAt: now, model: modelsUsed(kept.daily, kept.macro), confidence: CONFIDENCE, ...kept };
  writeJsonAtomically(out, published);
  const freshSections = { generatedAt: now, daily: daily ?? undefined, macro: macro ?? undefined };
  await attempt('track record', async () => updateTrackRecord({ dir, fresh: freshSections, published, briefings: await fetchBriefingIndex(fetchImpl), now }));
  return { written: true, fresh, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeForecasts({ out: outPath(process.argv, 'data/forecasts.json') });
  if (!result.written) {
    console.error(`❌ [Forecasts] nothing forecast; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Forecasts] ${result.fresh.join(' + ')} -> ${result.out}`);
}
