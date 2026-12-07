import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchQuotes, fetchStatus, formatChange, staleLabel } from '../../js/market-api.js';

const respond = (body, calls = []) => async url => { calls.push(url); return { json: async () => body }; };

test('fetchQuotes asks the same-origin route and resolves the envelope', async () => {
  const calls = [];
  const body = { success: true, data: { quotes: [], missing: [] }, meta: {} };
  assert.deepEqual(await fetchQuotes(['NIFTY50', 'M&M'], respond(body, calls)), body);
  assert.equal(calls[0], '/api/market/quotes?symbols=NIFTY50%2CM%26M');
});

test('fetchStatus asks the status route', async () => {
  const calls = [];
  await fetchStatus(respond({ success: true, data: {} }, calls));
  assert.equal(calls[0], '/api/market/status');
});

test('a failed envelope throws its message', async () => {
  await assert.rejects(fetchStatus(respond({ success: false, error: 'Market data is unavailable.' })), /unavailable/);
});

test('formatChange shows direction, and a dash when unknown', () => {
  assert.equal(formatChange(1.2), '▲ 1.20%');
  assert.equal(formatChange(-1.2), '▼ 1.20%');
  assert.equal(formatChange(null), '—');
});

test('staleLabel gives the IST time and flags stale data', () => {
  const asOf = '2026-11-27T04:00:00Z';
  assert.equal(staleLabel({ stale: false, asOf }), 'Updated 09:30:00');
  assert.equal(staleLabel({ stale: true, asOf }), 'Stale · Updated 09:30:00');
});
