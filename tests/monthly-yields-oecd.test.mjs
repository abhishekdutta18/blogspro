/** The six monthly yields come from the OECD's own API in one request; FRED (behind bot protection) is the fallback. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchMonthlyYields, parseOecdCsv, MONTHLY_YIELDS } from '../scripts/lib/market-edition/monthly-yields.js';

const OECD_HEADER = 'STRUCTURE,STRUCTURE_ID,ACTION,REF_AREA,FREQ,MEASURE,UNIT_MEASURE,TIME_PERIOD,OBS_VALUE';
const oecdLine = (iso, month, value) => `DATAFLOW,X,I,${iso},M,IRLT,PA,${month},${value}`;
const monthsFor = (iso, base) => ['2025-10', '2025-11', '2026-10', '2026-11'].map((m, i) => oecdLine(iso, m, base + i / 10));
const oecdCsv = (isos) => [OECD_HEADER, ...isos.flatMap((iso, i) => monthsFor(iso, 3 + i))].join('\n');
const fredCsv = ['observation_date,X', '2025-10-01,5.00', '2025-11-01,5.10', '2026-10-01,5.20', '2026-11-01,5.30'].join('\n');
const reply = (body, status = 200) => ({ ok: status === 200, status, text: async () => body, headers: new Headers() });
const noWait = async () => {};
const ALL = MONTHLY_YIELDS.map((c) => c.iso);

test('parses the OECD CSV into points by country, skipping bad rows', () => {
  const parsed = parseOecdCsv([OECD_HEADER, oecdLine('AUS', '2026-11', '4.993'), oecdLine('AUS', '2026-10', 'x'), 'garbage'].join('\n'));
  assert.deepEqual(parsed.get('AUS'), [{ month: '2026-11', value: 4.993 }]);
});

test('one OECD request supplies every country, and FRED is not called', async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return reply(oecdCsv(ALL)); };
  const rows = await fetchMonthlyYields({ fetchImpl, sleep: noWait });
  assert.equal(rows.length, MONTHLY_YIELDS.length);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /sdmx\.oecd\.org/);
  assert.equal(rows[0].month, '2026-11');
});

test('countries the OECD answer lacks come from FRED', async () => {
  const fetchImpl = async (url) => (url.includes('oecd') ? reply(oecdCsv(ALL.filter((i) => i !== 'ZAF'))) : reply(fredCsv));
  const rows = await fetchMonthlyYields({ fetchImpl, sleep: noWait });
  assert.equal(rows.length, MONTHLY_YIELDS.length);
  assert.equal(rows.find((r) => r.id === 'za').level, 5.3);
});

test('an OECD failure falls back to FRED for everything and says so once', async () => {
  const errors = [];
  const fetchImpl = async (url) => (url.includes('oecd') ? reply('down', 503) : reply(fredCsv));
  const rows = await fetchMonthlyYields({ fetchImpl, sleep: noWait, onError: (e) => errors.push(e.message) });
  assert.equal(rows.length, MONTHLY_YIELDS.length);
  assert.deepEqual(errors, ['OECD yields HTTP 503']);
});
