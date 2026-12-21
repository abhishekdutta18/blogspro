/**
 * The public scorecard: how the recorded calls did, per model and per model and horizon.
 *
 * Every row counts graded calls (`n`) and carries the sample size of each percentage next to it. A row with
 * fewer than MIN_GRADED_CALLS graded calls is `tooEarly`, and so is any single percentage resting on fewer
 * than that many outcomes. All graded calls ever recorded are counted: there is no window to pick.
 *
 *   direction  of the calls that made a directional call on a move that happened (a flat outcome has none),
 *              the share that called it right
 *   error      mean absolute error as a share of the base value, next to the same error for a "no change"
 *              forecast; skill = 1 - error / baseline, above 0 means the forecast beat doing nothing
 *   coverage   share of outcomes inside the published interval (numeric forecasts only)
 *   stance     neutral calls (no direction to grade) and how an always-up call would have done on the same
 *              windows, so a bullish tilt in a rising market is not mistaken for skill
 * Calls made by the same forecast overlap (five steps of one forecast share a start), so the count of calls
 * overstates the number of independent forecasts.
 */

export const MIN_GRADED_CALLS = 30;
const DECIMALS = 4;
const UNIT_ORDER = Object.freeze({ session: 0, month: 1 });

const round = (n) => (n === null ? null : Number(n.toFixed(DECIMALS)));
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const share = (hits, n) => (n > 0 ? round(hits / n) : null);
const metric = (hits, n) => ({ n, hits, rate: share(hits, n), tooEarly: n < MIN_GRADED_CALLS });

/** 'Next session' is one session; amounts are sessions for daily calls and months for macro calls. */
export function horizonLabel({ unit, amount }) {
  return `${amount} ${unit}${amount === 1 ? '' : 's'}`;
}

const moved = (p) => p.grade.actual !== p.grade.base;

function directionOf(points) {
  const hits = (p) => {
    const { call, grade } = p;
    if (call.kind === 'stance') return (call.call === 'up') === (grade.actual > grade.base);
    return Math.sign(grade.actual - grade.base) === Math.sign(call.value - grade.base);
  };
  const judged = points.filter((p) => moved(p) && (p.call.kind === 'numeric' || p.call.call !== 'none'));
  return { judged, ...metric(judged.filter(hits).length, judged.length) };
}

function errorOf(points) {
  const usable = points.filter((p) => p.grade.base !== 0);
  const errors = usable.map((p) => Math.abs(p.grade.actual - p.call.value) / Math.abs(p.grade.base));
  const baseline = usable.map((p) => Math.abs(p.grade.actual - p.grade.base) / Math.abs(p.grade.base));
  const pct = mean(errors);
  const baselinePct = mean(baseline);
  return {
    n: usable.length, pct: round(pct), baselinePct: round(baselinePct),
    skill: baselinePct > 0 ? round(1 - pct / baselinePct) : null,
    tooEarly: usable.length < MIN_GRADED_CALLS,
  };
}

function coverageOf(points) {
  const hits = points.filter((p) => p.grade.actual >= p.call.lower && p.grade.actual <= p.call.upper).length;
  return metric(hits, points.length);
}

function buildRow({ model, kind, horizon }, points) {
  const direction = directionOf(points);
  const { judged, ...directionMetric } = direction;
  const numeric = kind === 'numeric';
  const alwaysUpHits = judged.filter((p) => p.grade.actual > p.grade.base).length;
  return {
    model, kind, horizon,
    label: horizon ? horizonLabel(horizon) : 'All horizons',
    n: points.length,
    tooEarly: points.length < MIN_GRADED_CALLS,
    direction: directionMetric,
    error: numeric ? errorOf(points) : null,
    coverage: numeric ? coverageOf(points) : null,
    stance: numeric ? null : {
      neutral: points.filter((p) => p.call.call === 'none').length,
      alwaysUp: { n: judged.length, hits: alwaysUpHits, rate: share(alwaysUpHits, judged.length) },
    },
  };
}

function group(points, keyOf) {
  const groups = new Map();
  for (const p of points) {
    const key = keyOf(p);
    const id = JSON.stringify(key);
    groups.set(id, { key, points: [...(groups.get(id)?.points ?? []), p] });
  }
  return [...groups.values()];
}

const byModelThenHorizon = (a, b) => a.model.localeCompare(b.model) || a.kind.localeCompare(b.kind)
  || (UNIT_ORDER[a.horizon?.unit] ?? -1) - (UNIT_ORDER[b.horizon?.unit] ?? -1) || (a.horizon?.amount ?? 0) - (b.horizon?.amount ?? 0);

/**
 * { generatedAt, confidence, minCalls, ledger, models, horizons } from the recorded calls and their grades.
 * `ledger` is { head, total } of the calls file, so readers can compare it with the file they download.
 */
export function summarize({ calls, grades, confidence, now, ledger }) {
  const gradeById = new Map(grades.map((g) => [g.id, g]));
  const graded = calls.filter((c) => gradeById.has(c.id)).map((call) => ({ call, grade: gradeById.get(call.id) }));
  const points = graded.filter((p) => !p.grade.late); // published after the outcome: kept in the ledger, not counted
  const keyOf = (p) => ({ model: p.call.model ?? 'unknown', kind: p.call.kind });
  const models = group(points, keyOf).map(({ key, points: ps }) => buildRow({ ...key, horizon: null }, ps));
  const horizons = group(points, (p) => ({ ...keyOf(p), horizon: p.call.horizon })).map(({ key, points: ps }) => buildRow(key, ps));
  return {
    generatedAt: now,
    confidence,
    minCalls: MIN_GRADED_CALLS,
    ledger: {
      calls: ledger?.total ?? calls.length,
      graded: points.length,
      late: graded.length - points.length,
      head: ledger?.head ?? null,
      firstMadeAt: calls.length ? Math.min(...calls.map((c) => c.madeAt)) : null,
    },
    models: models.sort(byModelThenHorizon),
    horizons: horizons.sort(byModelThenHorizon),
  };
}
