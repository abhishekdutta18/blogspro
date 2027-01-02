/**
 * Money-supply feed: the FRED CSV reader, year-on-year change, and the publisher that writes data/money.json from
 * FRED (US, euro area, Japan), NSDL (India's daily foreign portfolio flows) and, when given, an RBI extract.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseFredCsv, yearOnYear, FRED_SERIES } from '../scripts/lib/home-money/fred.js';
import { publishHomeMoney } from '../scripts/publish-home-money.js';
import { NSDL_LATEST } from '../scripts/lib/market-edition/fpi-flows.js';

const nsdl = fs.readFileSync(new URL('./fixtures/fpi/nsdl-latest.html', import.meta.url), 'utf8');
const rbi = fs.readFileSync(new URL('./fixtures/rbi-wss-extract.html', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-15T17:00:00Z');
const RBI_URL = 'https://rbi.test/wss-extract';

/** A monthly FRED CSV from 2024-01 to 2026-10 whose value rises 1 per month from `start`. */
function monthlyCsv(id, start = 100) {
  const rows = [];
  for (let i = 0; i < 34; i += 1) {
    const d = new Date(Date.UTC(2024, i, 1));
    rows.push(`${d.toISOString().slice(0, 10)},${start + i}`);
  }
  return `observation_date,${id}\n${rows.join('\n')}\n`;
}

function fakeFetch({ failIds = [], rbiOk = true } = {}) {
  return async (url) => {
    const fred = /id=([A-Z0-9]+)$/.exec(String(url));
    if (fred) return failIds.includes(fred[1]) ? { ok: false, status: 503 } : { ok: true, text: async () => monthlyCsv(fred[1]) };
    if (String(url) === NSDL_LATEST) return { ok: true, text: async () => nsdl };
    if (String(url) === RBI_URL) return rbiOk ? { ok: true, text: async () => rbi } : { ok: false, status: 403 };
    return { ok: false, status: 404 };
  };
}
const tempOut = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'money-')), 'money.json');
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('parseFredCsv returns dated numbers oldest first and skips the "." FRED prints for a missing value', () => {
  const csv = 'observation_date,WALCL\n2026-01-07,6600000\n2026-01-14,.\n2026-01-21,6590000\n2026-01-28,\n';
  assert.deepEqual(parseFredCsv(csv), [{ date: '2026-01-07', value: 6600000 }, { date: '2026-01-21', value: 6590000 }]);
  assert.deepEqual(parseFredCsv(''), []);
});

test('yearOnYear compares the latest point with the one a year earlier, to one decimal', () => {
  const points = parseFredCsv(monthlyCsv('M2SL', 100));
  assert.deepEqual(yearOnYear(points), { asOn: '2026-10-01', value: 133, yearAgoValue: 121, pct: 9.9 });
});

test('yearOnYear is null when the series has no point near a year before its latest', () => {
  assert.equal(yearOnYear(parseFredCsv(monthlyCsv('X').split('\n').slice(0, 8).join('\n'))), null);
  assert.equal(yearOnYear([]), null);
});

test('the FRED series list names each series, its country and its unit', () => {
  const ids = FRED_SERIES.map((s) => s.id);
  assert.deepEqual(ids, ['WALCL', 'M2SL', 'ECBASSETSW', 'JPNASSETS']);
  FRED_SERIES.forEach((s) => assert.ok(s.country && s.label && s.unit && s.frequency, `${s.id} is fully described`));
});

test('the publisher writes each FRED series with its latest value, year-on-year change and points', async () => {
  const out = tempOut();
  const result = await publishHomeMoney({ out, fetchImpl: fakeFetch(), now: NOW });
  assert.equal(result.written, true);
  const file = read(out);
  assert.equal(file.generatedAt, NOW);
  assert.equal(file.series.M2SL.country, 'US');
  assert.equal(file.series.M2SL.latest.value, 133);
  assert.equal(file.series.M2SL.yearOnYear.pct, 9.9);
  assert.equal(file.series.JPNASSETS.country, 'JP');
  assert.equal(file.series.M2SL.points.length, 34);
  assert.deepEqual(file.series.M2SL.points[0], ['2024-01-01', 100]);
});

test('a FRED series that fails keeps its previous copy while the others refresh', async () => {
  const out = tempOut();
  await publishHomeMoney({ out, fetchImpl: fakeFetch(), now: NOW });
  const again = await publishHomeMoney({ out, fetchImpl: fakeFetch({ failIds: ['WALCL'] }), now: NOW + 3_600_000 });
  assert.equal(again.written, true);
  assert.ok(!again.fresh.includes('WALCL') && again.fresh.includes('M2SL'));
  const file = read(out);
  assert.equal(file.series.WALCL.latest.value, 133, 'the old WALCL stays');
  assert.equal(file.generatedAt, NOW + 3_600_000);
});

test('NSDL daily flows are recorded once per reporting date and kept as history', async () => {
  const out = tempOut();
  await publishHomeMoney({ out, fetchImpl: fakeFetch(), now: NOW });
  await publishHomeMoney({ out, fetchImpl: fakeFetch(), now: NOW + 3_600_000 });
  const { flows } = read(out);
  assert.equal(flows.india.history.length, 1, 'the same date is not added twice');
  assert.deepEqual(flows.india.latest, { date: '2026-12-08', equityNetUsdMn: 338.95, debtNetUsdMn: -29.41, totalNetUsdMn: 310.62 });
  assert.equal(flows.india.source, 'nsdl');
});

test('without an RBI address India has no M3 and the file says so instead of inventing one', async () => {
  const out = tempOut();
  await publishHomeMoney({ out, fetchImpl: fakeFetch(), now: NOW });
  const { india } = read(out);
  assert.equal(india.m3, null);
  assert.match(india.note, /RBI/);
});

test('with an RBI extract address India gets M3, its year-on-year change and the forex reserves', async () => {
  const out = tempOut();
  await publishHomeMoney({ out, fetchImpl: fakeFetch(), now: NOW, rbiUrl: RBI_URL });
  const { india } = read(out);
  assert.equal(india.m3.asOn, '2025-12-15');
  assert.equal(india.m3.outstandingCr, 29058340);
  assert.equal(india.m3.yearOnYearPct, 9.3);
  assert.equal(india.reserves.totalUsdMn, 696610);
  assert.equal(india.source, 'rbi-wss');
});

test('nothing fresh from any source means no write and a previous file is left as it was', async () => {
  const out = tempOut();
  await publishHomeMoney({ out, fetchImpl: fakeFetch(), now: NOW });
  const before = fs.readFileSync(out, 'utf8');
  const dead = async () => ({ ok: false, status: 503 });
  const result = await publishHomeMoney({ out, fetchImpl: dead, now: NOW + 7_200_000 });
  assert.equal(result.written, false);
  assert.equal(fs.readFileSync(out, 'utf8'), before);
});
