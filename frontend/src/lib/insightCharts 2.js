/**
 * Chart specs (see lib/lineChartView.js) for the yield curve, the macro series and the instrument
 * forecasts, built from the parsed files in lib/insights.js and lib/policy.js. Pure functions: tested in
 * tests/insight-charts.test.mjs.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CURVE_TICKS = [1, 5, 10, 15, 20, 30, 40];
const SHOWN_SESSIONS = 60;
const X_LABELS = 6;
const CHIP_TENORS = [2, 5, 10];
const TENOR_TOLERANCE = 0.26;

export const pct = (v) => `${v.toFixed(2)}%`;
const pct1 = (v) => `${v.toFixed(1)}%`;
const signed = (d, digits, unit) => `${d < 0 ? '-' : '+'}${Math.abs(d).toFixed(digits)}${unit}`;
const bp = (d) => `${d < 0 ? '-' : '+'}${Math.abs(Math.round(d * 100))} bp`;

/** "Oct 2026" / "Oct 26" for 'YYYY-MM'. */
export const monthName = (key, short = false) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${short ? key.slice(2, 4) : key.slice(0, 4)}`;

/** "3 mo", "1y", "7.5y" for a maturity in years. */
export const maturityLabel = (m) => (m < 1 ? `${Math.round(m * 12)} mo` : `${Number(m.toFixed(1))}y`);

/** About `count` evenly spread labels from `labels` (indexed by x), always ending on the last. */
export function spreadTicks(labels, count = X_LABELS) {
  const last = labels.length - 1;
  const every = Math.max(1, Math.ceil(labels.length / count));
  return labels.map((label, x) => ({ x, label })).filter((t) => t.x === last || (t.x % every === 0 && last - t.x >= every / 2));
}

/** Chips for the 2-, 5- and 10-year points of a curve [[years, yield]], where the curve reaches them. */
function tenorChips(curve) {
  return CHIP_TENORS.map((years) => ({ years, index: curve.findIndex(([m]) => Math.abs(m - years) < TENOR_TOLERANCE) }))
    .filter((chip) => chip.index >= 0)
    .map(({ years, index }) => ({ label: `${years}y`, index }));
}

export function yieldCurveSpec(bonds) {
  const { latest, previous } = bonds;
  const prevAt = new Map((previous?.curve ?? []).map(([m, y]) => [m, y]));
  const maxM = latest.curve.at(-1)[0];
  return {
    series: [
      ...(previous ? [{ cls: 'lc-compare', points: previous.curve }] : []),
      { cls: 'lc-accent', points: latest.curve },
    ],
    dots: bonds.benchmarks.map((b) => [b.years, b.yield]),
    xTicks: CURVE_TICKS.filter((m) => m <= maxM).map((m) => ({ x: m, label: `${m}y` })),
    yFormat: pct,
    hover: latest.curve.map(([m, y]) => {
      const before = prevAt.get(m);
      const change = Number.isFinite(before) ? `${bp(y - before)} vs ${previous.date}` : '';
      return { x: m, y, xLabel: maturityLabel(m), xValue: m, value: pct(y), change, title: `${maturityLabel(m)}: ${pct(y)}`, detail: change || latest.date };
    }),
    latestLabel: 'Longest',
    extraChips: tenorChips(latest.curve),
    meta: { title: `India government bond zero-coupon yield curve, ${latest.date}`, units: '% per annum; maturity in years', source: 'Clearing Corporation of India (CCIL), Nelson-Siegel-Svensson zero-coupon curve', xHeader: 'maturity' },
    label: `India government bond zero-coupon yield curve on ${latest.date}: ${pct(latest.curve[0][1])} at ${maturityLabel(latest.curve[0][0])}, `
      + `${pct(latest.curve.at(-1)[1])} at ${maturityLabel(maxM)}.${previous ? ` Grey line: ${previous.date}.` : ''} Use the arrow keys to read yields.`,
  };
}

/**
 * History plus forecast on one index axis: the forecast line starts at the last actual point and the 80%
 * band opens from it, so the projection visibly continues the series.
 */
function withForecast(values, forecast) {
  const last = values.length - 1;
  const lastValue = values[last];
  return {
    actual: values.map((v, i) => [i, v]),
    projected: forecast.length ? [[last, lastValue], ...forecast.map((f, i) => [last + 1 + i, f.value])] : [],
    band: forecast.length ? [[last, lastValue, lastValue], ...forecast.map((f, i) => [last + 1 + i, f.lower, f.upper])] : [],
  };
}

const forecastDetail = (f, fmt) => `TimesFM forecast · 80%: ${fmt(f.lower)} to ${fmt(f.upper)}`;

export function macroSpec(series, forecast = []) {
  const values = series.points.map((p) => p[1]);
  const periods = [...series.points.map((p) => p[0]), ...forecast.map((f) => f.period)];
  const { actual, projected, band } = withForecast(values, forecast);
  const move = (i, v) => (i > 0 ? `${signed(v - allValues[i - 1], 1, ' pp')} vs ${monthName(periods[i - 1])}` : '');
  const allValues = [...values, ...forecast.map((f) => f.value)];
  const hover = [
    ...series.points.map(([period, v], i) => ({
      x: i, y: v, series: series.label, xLabel: monthName(period), xValue: period, value: pct1(v), change: move(i, v), kind: 'actual',
      title: `${monthName(period)}: ${pct1(v)}`, detail: 'MoSPI',
    })),
    ...forecast.map((f, i) => ({
      x: values.length + i, y: f.value, series: series.label, xLabel: monthName(f.period), xValue: f.period, value: pct1(f.value),
      change: move(values.length + i, f.value), kind: 'forecast', lower: f.lower, upper: f.upper, lowerText: pct1(f.lower), upperText: pct1(f.upper),
      title: `${monthName(f.period)}: ${pct1(f.value)}`, detail: forecastDetail(f, pct1),
    })),
  ];
  return {
    series: [{ cls: 'lc-accent', points: actual, end: !forecast.length }, ...(projected.length ? [{ cls: 'lc-accent lc-dash', points: projected, end: true }] : [])],
    bands: band.length ? [{ points: band }] : [],
    xTicks: spreadTicks(periods.map((p) => monthName(p, true)), 4),
    yFormat: pct1,
    hover,
    meta: { title: `${series.label}, India`, units: '%', source: `MoSPI${forecast.length ? '; forecast: Google TimesFM (80% range)' : ''}`, xHeader: 'period' },
    label: `${series.label}, ${monthName(series.points[0][0])} to ${monthName(series.points.at(-1)[0])}: latest ${pct1(values.at(-1))}.`
      + (forecast.length ? ` Forecast for ${monthName(forecast.at(-1).period)}: ${pct1(forecast.at(-1).value)}.` : ''),
  };
}

/** `format` turns a value into the instrument's style (see lib/marketChart.js formatChartValue). */
export function dailyForecastSpec(name, entry, format, units = 'index points or price') {
  const history = entry.history.slice(-SHOWN_SESSIONS);
  const values = history.map((p) => p[1]);
  const { actual, projected, band } = withForecast(values, entry.forecast);
  const labels = [...history.map(([d]) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`), ...entry.forecast.map((f) => `+${f.step}`)];
  return {
    series: [{ cls: 'lc-accent', points: actual }, { cls: 'lc-accent lc-dash', points: projected, end: true }],
    bands: [{ points: band }],
    xTicks: spreadTicks(labels, 5),
    yFormat: format,
    hover: [
      ...history.map(([d, v], i) => ({
        x: i, y: v, series: name, xLabel: `${labels[i]} ${d.slice(0, 4)}`, xValue: d, value: format(v),
        change: i > 0 ? `${signed((v / values[i - 1] - 1) * 100, 2, '%')} vs ${labels[i - 1]}` : '', kind: 'actual',
        title: format(v), detail: `Close ${labels[i]} ${d.slice(0, 4)}`,
      })),
      ...entry.forecast.map((f, i) => ({
        x: values.length + i, y: f.value, series: name, xLabel: `Session +${f.step}`, xValue: `+${f.step}`, value: format(f.value),
        change: `${signed((f.value / (i === 0 ? values.at(-1) : entry.forecast[i - 1].value) - 1) * 100, 2, '%')} vs ${i === 0 ? labels[history.length - 1] : `+${f.step - 1}`}`,
        kind: 'forecast', lower: f.lower, upper: f.upper, lowerText: format(f.lower), upperText: format(f.upper),
        title: format(f.value), detail: `Session +${f.step}: ${forecastDetail(f, format)}`,
      })),
    ],
    meta: { title: `${name}: daily closes and ${entry.forecast.length}-session forecast`, units, source: 'Exchange closes via the BlogsPro markets feed; forecast: Google TimesFM (80% range)', xHeader: 'date' },
    label: `${name}: ${history.length} daily closes to ${history.at(-1)[0]}, last ${format(values.at(-1))}; `
      + `TimesFM forecast for ${entry.forecast.length} sessions ahead ends at ${format(entry.forecast.at(-1).value)}.`,
  };
}

/**
 * The numbers a small multiple always prints beside its title: the latest reading and, with a forecast,
 * where it ends and the 80% range, as { latest, period, forecastEnd }; null without history.
 */
export function macroKeyNumbers(series, forecast = []) {
  if (!series?.points?.length) return null;
  const [period, value] = series.points.at(-1);
  const last = forecast.at(-1);
  return {
    latest: pct(value),
    period: monthName(period),
    forecastEnd: last ? { period: monthName(last.period), value: pct1(last.value), range: `${pct1(last.lower)} to ${pct1(last.upper)}` } : null,
  };
}
