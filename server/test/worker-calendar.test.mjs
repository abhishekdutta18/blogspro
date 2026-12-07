import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../api/upstox-worker.js';

for (const path of ['/calendar', '/calendar-india']) {
  test(`${path} reports unavailable and fetches nothing`, async t => {
    t.mock.method(globalThis, 'fetch', async () => assert.fail('the calendar must not fetch'));
    const res = await worker.fetch(new Request(`https://worker.example${path}`), { UPSTOX_ACCESS_TOKEN: 't' });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { status: 'unavailable', events: [] });
  });
}
