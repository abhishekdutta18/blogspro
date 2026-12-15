/**
 * Forecast scorecard on the homepage: scorecard.json is network data, so the parser keeps only well-formed
 * rows and known grade words; the row and summary text is built by pure functions (the component only
 * writes it with textContent).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScorecard } from '../frontend/src/lib/insights.js';
import { scorecardRows, scorecardSummary } from '../frontend/src/lib/scorecard.js';

const row = (over = {}) => ({
  kind: 'daily', id: 'NSE:NIFTY', label: null, n: 25, mae: 120, mape: 0.005, naiveMae: 100, skill: -0.2,
  coverage: 0.62, hitRate: 0.55, accuracy: 'trails-naive', calibration: 'too-narrow', ...over,
});
const raw = (series, over = {}) => ({
  generatedAt: 1_700_000_000_000, confidence: 0.8, minPoints: 20,
  overall: { n: 40, coverage: 0.7, hitRate: 0.5, graded: 2, beatsNaive: 1 }, series, ...over,
});

test('parseScorecard keeps well-formed series and drops the rest', () => {
  const card = parseScorecard(raw([
    row(),
    row({ id: '<script>', kind: 'daily' }),
    row({ kind: 'weekly', id: 'X' }),
    row({ id: 'USDINR', accuracy: 'amazing', calibration: 'perfect' }),
    row({ id: 'SPX', n: -3 }),
    row({ id: 'cpi', kind: 'macro', label: 'CPI inflation', coverage: 7, skill: 'x' }),
  ]));
  assert.deepEqual(card.series.map((s) => s.id), ['NSE:NIFTY', 'USDINR', 'cpi']);
  const usd = card.series.find((s) => s.id === 'USDINR');
  assert.equal(usd.accuracy, 'pending', 'unknown grade words fall back to pending');
  assert.equal(usd.calibration, 'pending');
  const cpi = card.series.find((s) => s.id === 'cpi');
  assert.equal(cpi.coverage, null, 'a share outside 0..1 is not trusted');
  assert.equal(cpi.skill, null);
  assert.equal(cpi.label, 'CPI inflation');
  assert.equal(card.minPoints, 20);
  assert.equal(card.overall.beatsNaive, 1);
});

test('parseScorecard returns an empty scorecard for no series and null for junk', () => {
  assert.deepEqual(parseScorecard(raw([])).series, []);
  assert.equal(parseScorecard(null), null);
  assert.equal(parseScorecard({ series: 'nope' }), null);
  assert.equal(parseScorecard([]), null);
  assert.equal(parseScorecard(raw([], { minPoints: 'x' })).minPoints, 20, 'falls back to the default threshold');
});

test('scorecardRows words the grades; daily before macro, graded before pending, then by name', () => {
  const card = parseScorecard(raw([
    row({ kind: 'macro', id: 'cpi', label: 'CPI inflation', skill: 0.31, accuracy: 'beats-naive', calibration: 'calibrated', coverage: 0.8 }),
    row({ id: 'IN10Y', skill: 0.004, accuracy: 'beats-naive', calibration: 'too-wide', coverage: 0.97 }),
    row({ id: 'NSE:NIFTY' }),
    row({ id: 'SPX', n: 6, skill: null, coverage: 0.5, hitRate: null, accuracy: 'pending', calibration: 'pending' }),
  ]));
  const rows = scorecardRows(card, { 'NSE:NIFTY': 'NIFTY 50' });
  assert.deepEqual(rows.map((r) => r.name), ['India 10Y G-Sec yield', 'NIFTY 50', 'SPX', 'CPI inflation']);
  const nifty = rows[1];
  assert.deepEqual(
    [nifty.skill, nifty.skillTone, nifty.coverage, nifty.calibration, nifty.direction, nifty.verdict],
    ['−20%', 'bad', '62%', 'range too narrow', '55%', 'Trails no-change'],
  );
  assert.equal(rows[0].skill, '+0%', 'a tiny edge is shown, not rounded into a loss');
  assert.equal(rows[0].skillTone, 'good');
  assert.equal(rows[0].calibration, 'range too wide');
  const spx = rows[2];
  assert.deepEqual([spx.skill, spx.skillTone, spx.direction, spx.verdict, spx.calibration], ['—', 'none', '—', 'Collecting data (6 of 20)', '']);
  assert.equal(rows[3].calibration, 'range calibrated');
  assert.equal(rows[3].verdict, 'Beats no-change');
});

test('scorecardSummary explains an empty, a collecting and a graded scorecard', () => {
  assert.match(scorecardSummary(parseScorecard(raw([], { overall: { n: 0, coverage: null, hitRate: null, graded: 0, beatsNaive: 0 } }))), /No forecasts have been scored yet.*20 scored steps/);
  const collecting = parseScorecard(raw([row({ n: 5, accuracy: 'pending', calibration: 'pending' })], { overall: { n: 5, coverage: 0.6, hitRate: 0.5, graded: 0, beatsNaive: 0 } }));
  assert.match(scorecardSummary(collecting), /5 forecast steps scored.*graded after 20/);
  const graded = parseScorecard(raw([row()]));
  assert.equal(scorecardSummary(graded), '40 forecast steps scored. 1 of 2 graded series beat a no-change forecast. The 80% range held 70% of the time.');
  assert.match(scorecardSummary(parseScorecard(raw([row()], { overall: { n: 1, coverage: null, hitRate: null, graded: 1, beatsNaive: 1 } }))), /1 forecast step scored\. 1 of 1 graded series beats a no-change forecast\.$/);
});
