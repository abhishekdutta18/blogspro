/**
 * A date label with no time ("Oct 20, 2026") is parsed as local midnight, so converting it through UTC
 * moved it back a day east of Greenwich. CI runs in UTC, so these tests pin the zones that show it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { toLastmod } from '../scripts/generate-sitemap.js';
import { toIsoDate } from '../frontend/src/lib/structuredData.js';

for (const zone of ['Asia/Kolkata', 'UTC', 'America/Los_Angeles']) {
  test(`date labels keep their calendar day in ${zone}`, (t) => {
    const original = process.env.TZ;
    process.env.TZ = zone;
    t.after(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });

    for (const convert of [toLastmod, toIsoDate]) {
      assert.equal(convert('Oct 20, 2026'), '2026-10-20', convert.name);
      assert.equal(convert('2026-10-20'), '2026-10-20', convert.name);
      assert.equal(convert('2026-10-20T00:00:00Z'), '2026-10-20', convert.name);
    }
  });
}
