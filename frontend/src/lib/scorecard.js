/**
 * Text for the forecast scorecard table (components/ForecastScorecard.astro), from a parsed scorecard
 * (insights.js parseScorecard). Pure functions: the component only writes the strings with textContent.
 * "Accuracy vs no-change" is the scorecard's `skill`: how much smaller the forecast's average error was than
 * the error of simply repeating the last close (+20% means 20% smaller; a minus sign means worse).
 */

const NAMES = Object.freeze({ IN10Y: 'India 10Y G-Sec yield' });
const CALIBRATION_TEXT = Object.freeze({ calibrated: 'range calibrated', 'too-narrow': 'range too narrow', 'too-wide': 'range too wide', pending: '' });
const VERDICT_TEXT = Object.freeze({ 'beats-naive': 'Beats no-change', 'trails-naive': 'Trails no-change' });
const PERCENT = 100;

const percent = (share) => (share === null ? '—' : `${Math.round(share * PERCENT)}%`);

function skillText(skill) {
  if (skill === null) return '—';
  const points = Math.round(Math.abs(skill) * PERCENT);
  if (skill === 0) return '0%';
  return `${skill > 0 ? '+' : '−'}${points}%`;
}

const skillTone = (skill) => (skill === null || skill === 0 ? 'none' : skill > 0 ? 'good' : 'bad');

function verdictText(series, minPoints) {
  if (series.accuracy !== 'pending') return VERDICT_TEXT[series.accuracy];
  return series.n >= minPoints ? 'Not enough movement to grade' : `Collecting data (${series.n} of ${minPoints})`;
}

/** Table rows, daily series before macro, graded before still-collecting, then by name. */
export function scorecardRows(scorecard, names = {}) {
  const rows = scorecard.series.map((s) => ({
    id: s.id,
    kind: s.kind,
    name: names[s.id] ?? s.label ?? NAMES[s.id] ?? s.id,
    n: s.n,
    graded: s.accuracy !== 'pending',
    skill: skillText(s.skill),
    skillTone: skillTone(s.skill),
    coverage: percent(s.coverage),
    calibration: CALIBRATION_TEXT[s.calibration],
    direction: percent(s.hitRate),
    verdict: verdictText(s, scorecard.minPoints),
  }));
  const kindOrder = (row) => (row.kind === 'daily' ? 0 : 1);
  return rows.sort((a, b) => kindOrder(a) - kindOrder(b) || Number(b.graded) - Number(a.graded) || a.name.localeCompare(b.name));
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One or two sentences above the table: how much has been scored and what it says so far. */
export function scorecardSummary(scorecard) {
  const { overall, minPoints, confidence, series } = scorecard;
  if (series.length === 0) {
    return `No forecasts have been scored yet. The first results appear after the next daily forecast; each series is graded after ${minPoints} scored steps.`;
  }
  const scored = `${plural(overall.n, 'forecast step')} scored.`;
  if (overall.graded === 0) return `${scored} Series are graded after ${minPoints} scored steps.`;
  const verb = overall.graded === 1 ? 'beats' : 'beat';
  const verdict = `${overall.beatsNaive} of ${overall.graded} graded series ${verb} a no-change forecast.`;
  const held = overall.coverage === null ? '' : ` The ${Math.round((confidence ?? 0.8) * PERCENT)}% range held ${percent(overall.coverage)} of the time.`;
  return `${scored} ${verdict}${held}`;
}
