/**
 * The worker's one cron trigger. Cloudflare's free plan allows five cron triggers per account, so this
 * worker keeps a single one: every 10 minutes for the homepage feed freshness check, with the daily
 * summary riding on the run that falls in its 09:00 UTC slot. Keep SCHEDULE_CRON equal to wrangler.toml.
 */

export const SCHEDULE_CRON = "*/10 * * * *";
const SLOT_MS = 10 * 60_000;
const DAILY_SUMMARY_UTC_HOUR = 9;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** True for the one 10-minute run a day that starts in the 09:00 UTC slot (a run can start a few seconds late). */
export function isDailySummarySlot(scheduledTime) {
  if (!Number.isFinite(scheduledTime)) return false;
  const sinceSlotStart = (scheduledTime % DAY_MS) - DAILY_SUMMARY_UTC_HOUR * HOUR_MS;
  return sinceSlotStart >= 0 && sinceSlotStart < SLOT_MS;
}
