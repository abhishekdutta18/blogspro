/**
 * Text for the public forecast scorecard (pages/scorecard.astro), from a parsed scorecard
 * (insights.js parseScorecard). Pure functions: the page only writes these strings with textContent.
 * Every percentage comes with its sample size (`n=…`), and one resting on too few outcomes is `muted`.
 */

const PERCENT = 100;
const DASH = Object.freeze({ text: '—', sample: '', muted: true });

const percent = (share) => `${Math.round(share * PERCENT)}%`;
const oneDecimal = (share) => `${(share * PERCENT).toFixed(1)}%`;

/** A model name without its long parenthetical; the local engine stays marked as local. */
export function shortModel(model) {
  const [name, extra = ''] = model.split(' (');
  return extra.includes('local') ? `${name} (local)` : name;
}

const shareCell = (metric) => (metric && metric.rate !== null
  ? { text: percent(metric.rate), sample: `n=${metric.n}`, muted: metric.tooEarly }
  : DASH);

/** `skill` as a signed percentage: plus means the forecast's error was smaller than not forecasting at all. */
function errorCell(error) {
  if (!error || error.skill === null) return { ...DASH, tone: 'none', detail: '' };
  const points = Math.round(Math.abs(error.skill) * PERCENT);
  const sign = error.skill > 0 ? '+' : error.skill < 0 ? '−' : '';
  const detail = error.pct !== null && error.baselinePct !== null ? `error ${oneDecimal(error.pct)} · no-change ${oneDecimal(error.baselinePct)}` : '';
  return { text: `${sign}${points}%`, sample: `n=${error.n}`, muted: error.tooEarly, tone: error.skill > 0 ? 'good' : error.skill < 0 ? 'bad' : 'none', detail };
}

function stanceNote(stance) {
  if (!stance) return '';
  const up = stance.alwaysUp && stance.alwaysUp.rate !== null ? [`Always calling up: ${percent(stance.alwaysUp.rate)} (n=${stance.alwaysUp.n})`] : [];
  const neutral = stance.neutral > 0 ? [`${stance.neutral} neutral, not scored for direction`] : [];
  return [...up, ...neutral].join(' · ');
}

const rowView = (row) => ({
  label: row.label,
  calls: `${row.n} graded`,
  tooEarly: row.tooEarly,
  direction: shareCell(row.direction),
  error: errorCell(row.error),
  range: shareCell(row.coverage),
  note: stanceNote(row.stance),
});

const isoDate = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

function summaryText({ ledger, minCalls }) {
  if (ledger.calls === 0) return 'No calls recorded yet. The first ones appear after the next daily forecast.';
  if (ledger.graded === 0) return `${ledger.calls} calls recorded, none graded yet. A call is graded once its date has passed.`;
  const since = ledger.firstMadeAt ? `, from ${isoDate(ledger.firstMadeAt)}` : '';
  return `${ledger.graded} of ${ledger.calls} recorded calls graded${since}. Anything resting on fewer than ${minCalls} outcomes is too early to judge.`;
}

/** { summary, groups: [{ name, rows }], bars } for the page: one group per model, all horizons first when there are several. */
export function scorecardView(scorecard) {
  const groups = scorecard.models.map((total) => {
    const horizons = scorecard.horizons.filter((h) => h.model === total.model && h.kind === total.kind);
    // With a single horizon the total is the same row twice.
    const rows = horizons.length === 1 ? horizons : [total, ...horizons];
    return { name: shortModel(total.model), model: total.model, rows: rows.map(rowView) };
  });
  const bars = scorecard.horizons
    .filter((h) => h.direction.rate !== null)
    .map((h) => ({
      label: `${shortModel(h.model)} · ${h.label}`,
      width: Math.round(h.direction.rate * PERCENT),
      text: `${percent(h.direction.rate)} (n=${h.direction.n})${h.direction.tooEarly ? ' · too early' : ''}`,
      muted: h.direction.tooEarly,
    }));
  return { summary: summaryText(scorecard), groups, bars };
}
