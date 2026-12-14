import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCache } from '../src/market/cache.js';

function harness(ttlMs = 15_000) {
  const clock = { time: Date.parse('2026-11-27T04:00:00Z') };
  const source = { calls: 0, error: null };
  const loader = async () => {
    source.calls += 1;
    if (source.error) throw source.error;
    return `value-${source.calls}`;
  };
  const cache = createCache({ ttlMs, now: () => clock.time });
  return { clock, source, loader, get: () => cache.get(loader) };
}

test('concurrent callers share one load', async () => {
  const { source, get } = harness();
  await Promise.all([get(), get()]);
  assert.equal(source.calls, 1);
});

test('loads again only after the TTL', async () => {
  const { clock, source, get } = harness();
  await get();
  clock.time += 14_999;
  await get();
  assert.equal(source.calls, 1);
  clock.time += 1;
  assert.equal((await get()).value, 'value-2');
});

test('a failed refresh serves the old value, marked stale, with its old time', async () => {
  const { clock, source, get } = harness();
  const first = await get();
  clock.time += 15_000;
  source.error = new Error('down');
  assert.deepEqual(await get(), { value: 'value-1', asOf: first.asOf, stale: true });
});

test('after a failure no retry happens within the TTL', async () => {
  const { clock, source, get } = harness();
  await get();
  clock.time += 15_000;
  source.error = new Error('down');
  await get();
  clock.time += 1_000;
  assert.equal((await get()).stale, true);
  assert.equal(source.calls, 2);
});

test('with no good value a failure rejects, and is not retried within the TTL', async () => {
  const { source, get } = harness();
  source.error = new Error('down');
  await assert.rejects(get, /down/);
  await assert.rejects(get, /down/);
  assert.equal(source.calls, 1);
});

test('retryMs shortens the wait after a failure, not the TTL after success', async () => {
  const clock = { time: 0 };
  let calls = 0;
  let broken = true;
  const cache = createCache({ ttlMs: 3_600_000, retryMs: 60_000, now: () => clock.time });
  const get = () => cache.get(async () => {
    calls += 1;
    if (broken) throw new Error('down');
    return 'ok';
  });
  await assert.rejects(get);
  clock.time += 59_999;
  await assert.rejects(get);
  assert.equal(calls, 1);
  clock.time += 1;
  broken = false;
  assert.equal((await get()).value, 'ok');
  clock.time += 3_599_999;
  await get();
  assert.equal(calls, 2);
});

test('retryAfterMs on the error holds retries off for that long', async () => {
  const { clock, source, get } = harness();
  source.error = Object.assign(new Error('limited'), { retryAfterMs: 60_000 });
  await assert.rejects(get);
  clock.time += 59_999;
  await assert.rejects(get);
  assert.equal(source.calls, 1);
  clock.time += 1;
  source.error = null;
  assert.equal((await get()).stale, false);
});
