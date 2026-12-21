/**
 * The Sentry/Telegram worker runs on a single 10-minute cron (Cloudflare's free plan allows only five per
 * account), so the daily summary has to pick its own slot out of those runs: exactly one a day, at 09:00 UTC.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { isDailySummarySlot, SCHEDULE_CRON } from "../../../workers/sentry/schedule.js";

const at = (hour, minute, second = 0) => Date.UTC(2026, 11, 7, hour, minute, second);

test("the daily summary runs on the 09:00 UTC slot only", () => {
  assert.equal(isDailySummarySlot(at(9, 0)), true);
  assert.equal(isDailySummarySlot(at(9, 10)), false);
  assert.equal(isDailySummarySlot(at(8, 50)), false);
  assert.equal(isDailySummarySlot(at(21, 0)), false);
});

test("a run started a few seconds late still counts as the 09:00 slot, once", () => {
  assert.equal(isDailySummarySlot(at(9, 0, 7)), true);
  assert.equal(isDailySummarySlot(at(9, 9, 59)), true);
  const slots = Array.from({ length: 24 * 6 }, (_, i) => at(0, 0) + i * 10 * 60_000).filter(isDailySummarySlot);
  assert.equal(slots.length, 1, "one summary per day across all 144 runs");
});

test("an unusable time never sends the summary", () => {
  assert.equal(isDailySummarySlot(undefined), false);
  assert.equal(isDailySummarySlot(Number.NaN), false);
});

test("the worker keeps a single cron, matching wrangler.toml", async () => {
  const { readFile } = await import("node:fs/promises");
  const toml = await readFile(new URL("../../../workers/sentry/wrangler.toml", import.meta.url), "utf8");
  assert.match(toml, new RegExp(`^crons = \\["${SCHEDULE_CRON.replace(/\*/g, "\\*")}"\\]$`, "m"));
});
