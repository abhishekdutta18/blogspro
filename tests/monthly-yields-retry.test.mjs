/** FRED answers a burst of requests with sporadic 403s; the fetcher goes one at a time and retries them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchMonthlyYields, MONTHLY_YIELDS } from '../scripts/lib/market-edition/monthly-yields.js';

const csv = ['observation_date,X', '2025-10-01,4.00', '2025-11-01,4.10', '2026-10-01,4.20', '2026-11-01,4.30'].join('\n');
const ok = () => ({ ok: true, status: 200, text: async () => csv, headers: new Headers() });
const refused = (status = 403) => ({ ok: false, status, headers: new Headers() });
const noWait = async () => {};

test('retries a refused request and keeps the country', async () => {
  const attempts = new Map();
  const fetchImpl = async (url) => {
    const n = (attempts.get(url) ?? 0) + 1;
    attempts.set(url, n);
    return url.includes('IRLTLT01KRM156N') && n < 3 ? refused() : ok();
  };
  const errors = [];
  const rows = await fetchMonthlyYields({ fetchImpl, sleep: noWait, onError: (e) => errors.push(e.message) });
  assert.equal(rows.length, MONTHLY_YIELDS.length);
  assert.deepEqual(errors, []);
});

test('gives up after the retries and reports that country once, keeping the others', async () => {
  const fetchImpl = async (url) => (url.includes('IRLTLT01ZAM156N') ? refused() : ok());
  const errors = [];
  const rows = await fetchMonthlyYields({ fetchImpl, sleep: noWait, onError: (e) => errors.push(e.message) });
  assert.equal(rows.length, MONTHLY_YIELDS.length - 1);
  assert.deepEqual(errors, ['South Africa HTTP 403']);
});

test('does not retry a missing series (404)', async () => {
  let calls = 0;
  const fetchImpl = async (url) => { if (url.includes('IRLTLT01AUM156N')) { calls += 1; return refused(404); } return ok(); };
  await fetchMonthlyYields({ fetchImpl, sleep: noWait });
  assert.equal(calls, 1);
});

test('requests one series at a time', async () => {
  let inFlight = 0;
  let peak = 0;
  const fetchImpl = async () => { inFlight += 1; peak = Math.max(peak, inFlight); await Promise.resolve(); inFlight -= 1; return ok(); };
  await fetchMonthlyYields({ fetchImpl, sleep: noWait });
  assert.equal(peak, 1);
});
