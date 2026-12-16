/**
 * The public scorecard page: forecast-scorecard.json is network data, so the parser keeps only well-formed
 * rows; the view text is built by pure functions, with the sample size next to every percentage.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScorecard } from '../frontend/src/lib/insights.js';
import { scorecardView, shortModel } from '../frontend/src/lib/scorecard.js';

const numeric = (over = {}) => ({
  model: 'TimesFM 2.0 (Google, via BigQuery AI.FORECAST)', kind: 'numeric', horizon: { unit: 'session', amount: 1 }, label: '1 session',
  n: 40, tooEarly: false,
  direction: { n: 39, hits: 23, rate: 0.5897, tooEarly: false },
  error: { n: 40, pct: 0.021, baselinePct: 0.018, skill: -0.1667, tooEarly: false },
  coverage: { n: 40, hits: 33, rate: 0.825, tooEarly: false },
  stance: null, ...over,
});
const stanceRow = (over = {}) => ({
  model: 'Briefing house view (AI view board)', kind: 'stance', horizon: { unit: 'session', amount: 1 }, label: '1 session',
  n: 12, tooEarly: true,
  direction: { n: 8, hits: 3, rate: 0.375, tooEarly: true }, error: null, coverage: null,
  stance: { neutral: 4, alwaysUp: { n: 8, hits: 5, rate: 0.625 } }, ...over,
});
const raw = (over = {}) => ({
  generatedAt: Date.parse('2026-12-16T01:30:00Z'), confidence: 0.8, minCalls: 30,
  ledger: { calls: 500, graded: 52, head: 'a'.repeat(64), firstMadeAt: Date.parse('2026-11-29T04:00:00Z') },
  models: [numeric({ horizon: null, label: 'All horizons' }), stanceRow({ horizon: null, label: 'All horizons' })],
  horizons: [numeric(), stanceRow()], ...over,
});

test('parseScorecard keeps well-formed rows and drops the rest', () => {
  const card = parseScorecard(raw({
    horizons: [numeric(), numeric({ kind: 'weekly' }), numeric({ model: '' }), numeric({ n: -1 }), numeric({ direction: { n: 3, hits: 2, rate: 7 } })],
  }));
  assert.equal(card.horizons.length, 2);
  assert.equal(card.horizons[1].direction.rate, null, 'a share outside 0..1 is not trusted');
  assert.equal(card.ledger.head, 'a'.repeat(64));
  assert.equal(parseScorecard(raw({ ledger: { head: '<b>' } })).ledger.head, null);
  assert.equal(parseScorecard(null), null);
  assert.equal(parseScorecard({ models: [], horizons: 'x' }), null);
});

test('every percentage in the view carries its sample size', () => {
  const view = scorecardView(parseScorecard(raw()));
  const [timesfm, house] = view.groups;
  assert.equal(timesfm.name, 'TimesFM 2.0');
  const row = timesfm.rows[0];
  assert.deepEqual([row.calls, row.tooEarly], ['40 graded', false]);
  assert.deepEqual([row.direction.text, row.direction.sample], ['59%', 'n=39']);
  assert.deepEqual([row.error.text, row.error.sample, row.error.tone, row.error.detail], ['−17%', 'n=40', 'bad', 'error 2.1% · no-change 1.8%']);
  assert.deepEqual([row.range.text, row.range.sample], ['83%', 'n=40']);
  const stance = house.rows[0];
  assert.equal(house.name, 'Briefing house view');
  assert.equal(stance.tooEarly, true);
  assert.deepEqual([stance.direction.text, stance.direction.sample, stance.direction.muted], ['38%', 'n=8', true]);
  assert.deepEqual([stance.error.text, stance.range.text, stance.error.sample], ['—', '—', '']);
  assert.equal(stance.note, 'Always calling up: 63% (n=8) · 4 neutral, not scored for direction');
});

test('the summary says how much is graded and since when, without overclaiming', () => {
  assert.equal(scorecardView(parseScorecard(raw())).summary, '52 of 500 recorded calls graded, from 29 Nov 2026. Anything resting on fewer than 30 outcomes is too early to judge.');
  const none = (ledger) => scorecardView(parseScorecard(raw({ models: [], horizons: [], ledger }))).summary;
  assert.equal(none({ calls: 0, graded: 0, head: null, firstMadeAt: null }), 'No calls recorded yet. The first ones appear after the next daily forecast.');
  assert.equal(none({ calls: 80, graded: 0, head: null, firstMadeAt: 1 }), '80 calls recorded, none graded yet. A call is graded once its date has passed.');
});

test('the chart lists direction hit rates by model and horizon with their sample sizes', () => {
  const view = scorecardView(parseScorecard(raw()));
  assert.deepEqual(view.bars, [
    { label: 'TimesFM 2.0 · 1 session', width: 59, text: '59% (n=39)', muted: false },
    { label: 'Briefing house view · 1 session', width: 38, text: '38% (n=8) · too early', muted: true },
  ]);
  assert.equal(shortModel('TimesFM 2.0 (local, on this server)'), 'TimesFM 2.0 (local)');
});

test('a model with one horizon shows it once; with several, the total comes first', () => {
  const rows = (horizons) => scorecardView(parseScorecard(raw({ horizons }))).groups[0].rows.map((r) => r.label);
  assert.deepEqual(rows([numeric(), stanceRow()]), ['1 session']);
  assert.deepEqual(rows([numeric(), numeric({ horizon: { unit: 'session', amount: 2 }, label: '2 sessions' }), stanceRow()]), ['All horizons', '1 session', '2 sessions']);
});
