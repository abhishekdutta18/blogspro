/**
 * budget.js — how many history calls may go to Upstox. Its documented limits are 50/s, 500/min
 * and 2000 per 30 minutes; these defaults stay under them.
 */

const SECOND_MS = 1000;
const MINUTE_MS = 60_000;

/**
 * @param {{now?: () => number, perSecond?: number, perMinute?: number, perWindow?: number, windowMs?: number,
 *   reserved?: number}} [options] `reserved` is the part of the window only priority symbols can reach
 */
export function createBudget({
  now = () => Date.now(), perSecond = 25, perMinute = 300, perWindow = 1500, windowMs = 30 * MINUTE_MS, reserved = 300
} = {}) {
  let granted = []; // {time, priority} of the calls inside the window, oldest first
  let pausedUntil = 0;

  return {
    /** @returns {boolean} true when one upstream call may be made now; the call is then counted */
    take(isPriority) {
      const time = now();
      if (time < pausedUntil) return false;
      granted = granted.filter(call => call.time > time - windowMs);
      const within = ms => granted.filter(call => call.time > time - ms).length;
      if (granted.length >= perWindow || within(MINUTE_MS) >= perMinute || within(SECOND_MS) >= perSecond) return false;
      if (!isPriority && granted.filter(call => !call.priority).length >= perWindow - reserved) return false;
      granted.push({ time, priority: Boolean(isPriority) });
      return true;
    },
    /** Refuses every call for `ms`, after Upstox says we are over its limit. */
    pause(ms) {
      pausedUntil = Math.max(pausedUntil, now() + ms);
    }
  };
}
