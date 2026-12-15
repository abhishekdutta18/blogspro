/**
 * Grades the published home forecasts against the prices that arrived afterwards.
 *
 * forecasts.json is overwritten every day, so the forecasts themselves are kept in a ledger
 * (data/forecast-ledger.json): one entry per series and issue date,
 *   { kind: 'daily' | 'macro', id, label, issued, base, engine, issuedAt,
 *     steps: [{ step, value, lower, upper, target, actual }] }
 * `issued` is the date (daily) or period (macro) of the last observation the forecast was made from and
 * `base` is that observation. A step is resolved the first time the series history contains its outcome:
 * for daily series the step-th close after `issued` (the model forecasts trading sessions, so no exchange
 * calendar is needed); for macro series the period the forecast named. A resolved step is never rewritten,
 * so later data revisions cannot change a score.
 *
 * The scorecard (data/forecast-scorecard.json) reports, per series: mean absolute error, percent error,
 * the same error for a "no change" forecast (`naiveMae`), `skill` = 1 - mae / naiveMae (above 0 beats
 * doing nothing), the share of outcomes inside the published 80% interval, and how often the forecast
 * called the direction of the move. All functions are pure: they return new arrays and objects.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const RETENTION_MS = 90 * DAY_MS;
export const MIN_GRADED_POINTS = 20; // scored steps a series needs before it is graded
export const COVERAGE_TOLERANCE = 0.1; // how far coverage may sit from the nominal level and still be "calibrated"
const DECIMALS = 4;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (n) => (n === null ? null : Number(n.toFixed(DECIMALS)));
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const entryKey = (e) => `${e.kind}:${e.id}:${e.issued}`;

/** [[label, value]] pairs of a history array whose label matches `isLabel` and value is finite. */
const cleanHistory = (raw, isLabel) => (Array.isArray(raw) ? raw : []).filter((p) => Array.isArray(p) && isLabel.test(p[0]) && isNum(p[1]));

/** Every { kind, id, section, history } the forecast file carries, daily then macro. */
function* seriesOf(forecasts) {
  for (const s of forecasts?.daily?.series ?? []) {
    if (typeof s?.id === 'string') yield { kind: 'daily', id: s.id, section: forecasts.daily, history: cleanHistory(s.history, DAY), raw: s };
  }
  for (const s of forecasts?.macro?.series ?? []) {
    if (typeof s?.key === 'string') yield { kind: 'macro', id: s.key, section: forecasts.macro, history: cleanHistory(s.history, PERIOD), raw: s };
  }
}

const validStep = (f) => [f?.value, f?.lower, f?.upper].every(isNum);

function stepsOf(kind, raw) {
  const steps = (Array.isArray(raw?.forecast) ? raw.forecast : []).filter(validStep);
  return steps.map((f, i) => ({
    step: kind === 'daily' ? f.step : i + 1,
    value: f.value, lower: f.lower, upper: f.upper,
    target: kind === 'macro' && PERIOD.test(f.period) ? f.period : null,
    actual: null,
  })).filter((s) => Number.isInteger(s.step) && s.step >= 1);
}

/** The ledger plus an entry for every series in `forecasts` not already recorded for its issue date. */
export function recordForecasts(entries, forecasts, now) {
  const known = new Set(entries.map(entryKey));
  const added = [];
  for (const { kind, id, section, history, raw } of seriesOf(forecasts)) {
    const last = history.at(-1);
    const steps = stepsOf(kind, raw);
    if (!last || steps.length === 0) continue;
    const label = typeof raw.label === 'string' ? raw.label : null;
    const entry = { kind, id, label, issued: last[0], base: last[1], engine: section.engine ?? null, issuedAt: now, steps };
    if (known.has(entryKey(entry))) continue;
    known.add(entryKey(entry));
    added.push(entry);
  }
  return [...entries, ...added];
}

/** The outcome of step `s` of `entry` in `history`, as { target, actual }, or null while it is not known yet. */
function outcome(entry, s, history) {
  if (entry.kind === 'macro') {
    const hit = history.find(([period]) => period === s.target);
    return hit ? { target: s.target, actual: hit[1] } : null;
  }
  const hit = history.filter(([date]) => date > entry.issued)[s.step - 1];
  return hit ? { target: hit[0], actual: hit[1] } : null;
}

/** Entries with every still-open step filled in from the histories in `forecasts`. */
export function resolveActuals(entries, forecasts) {
  const histories = new Map([...seriesOf(forecasts)].map((s) => [`${s.kind}:${s.id}`, s.history]));
  return entries.map((entry) => {
    const history = histories.get(`${entry.kind}:${entry.id}`);
    if (!history) return entry;
    return { ...entry, steps: entry.steps.map((s) => (s.actual === null ? { ...s, ...outcome(entry, s, history) } : s)) };
  });
}

const sign = (n) => Math.sign(n);

function metrics(points) {
  const errors = points.map((p) => Math.abs(p.actual - p.value));
  const naive = points.map((p) => Math.abs(p.actual - p.base));
  const mae = mean(errors);
  const naiveMae = mean(naive);
  const moved = points.filter((p) => p.actual !== p.base);
  const nonZero = points.filter((p) => p.actual !== 0);
  return {
    n: points.length,
    mae, naiveMae,
    mape: nonZero.length ? mean(nonZero.map((p) => Math.abs(p.actual - p.value) / Math.abs(p.actual))) : null,
    skill: naiveMae > 0 ? 1 - mae / naiveMae : null,
    coverage: mean(points.map((p) => (p.actual >= p.lower && p.actual <= p.upper ? 1 : 0))),
    hitRate: moved.length ? mean(moved.map((p) => (sign(p.actual - p.base) === sign(p.value - p.base) ? 1 : 0))) : null,
  };
}

function grade(m, confidence) {
  const graded = m.n >= MIN_GRADED_POINTS;
  let accuracy = 'pending';
  if (graded && m.skill !== null) accuracy = m.skill > 0 ? 'beats-naive' : 'trails-naive';
  let calibration = 'pending';
  if (graded) {
    if (m.coverage < confidence - COVERAGE_TOLERANCE) calibration = 'too-narrow';
    else if (m.coverage > confidence + COVERAGE_TOLERANCE) calibration = 'too-wide';
    else calibration = 'calibrated';
  }
  return { accuracy, calibration };
}

const roundMetrics = (m) => ({ ...m, mae: round(m.mae), naiveMae: round(m.naiveMae), mape: round(m.mape), skill: round(m.skill), coverage: round(m.coverage), hitRate: round(m.hitRate) });

/** Per-series grades and an overall line, from the resolved steps in `entries`. */
export function summarize(entries, confidence) {
  const groups = new Map();
  for (const e of entries) {
    for (const s of e.steps) {
      if (!isNum(s.actual)) continue;
      const key = `${e.kind}:${e.id}`;
      const list = groups.get(key) ?? { kind: e.kind, id: e.id, label: e.label ?? null, points: [] };
      list.points.push({ value: s.value, lower: s.lower, upper: s.upper, actual: s.actual, base: e.base });
      groups.set(key, list);
    }
  }
  const series = [...groups.values()]
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id))
    .map(({ kind, id, label, points }) => {
      const m = metrics(points);
      return { kind, id, label, ...roundMetrics(m), ...grade(m, confidence) };
    });
  const all = metrics([...groups.values()].flatMap((g) => g.points));
  return {
    confidence,
    minPoints: MIN_GRADED_POINTS,
    series,
    overall: {
      n: all.n,
      coverage: round(all.coverage),
      hitRate: round(all.hitRate),
      graded: series.filter((s) => s.accuracy !== 'pending').length,
      beatsNaive: series.filter((s) => s.accuracy === 'beats-naive').length,
    },
  };
}

const isEntry = (e) => e && typeof e.id === 'string' && (e.kind === 'daily' || e.kind === 'macro') && isNum(e.base) && isNum(e.issuedAt) && Array.isArray(e.steps);

/**
 * One pass: record `forecasts`, resolve every open step against their histories, drop entries older than
 * the retention window. Returns { ledger, summary } ready to be written. A damaged ledger starts over.
 */
export function updateScorecard({ ledger, forecasts, now }) {
  const existing = (Array.isArray(ledger?.entries) ? ledger.entries : []).filter(isEntry).filter((e) => e.issuedAt >= now - RETENTION_MS);
  const entries = resolveActuals(recordForecasts(existing, forecasts, now), forecasts);
  const confidence = isNum(forecasts?.confidence) ? forecasts.confidence : 0.8;
  return { ledger: { generatedAt: now, entries }, summary: { generatedAt: now, ...summarize(entries, confidence) } };
}
