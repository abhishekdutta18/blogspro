/**
 * swarm-status.js — reads the server's swarm telemetry ({history, latest, active}).
 */

/** Clock slack, so an event logged a moment before the browser's own dispatch time still counts. */
const CLOCK_SKEW_MS = 5_000;

/**
 * True once an event logged at or after `startedAtMs` shows the run is no longer active.
 * The latest event can belong to an earlier, finished run until the new one logs anything,
 * so "inactive" alone must not stop the wait.
 */
export function runFinishedSince(data, startedAtMs) {
  const stamp = Date.parse(data?.latest?.timestamp ?? '');
  if (!Number.isFinite(stamp)) return false;
  return data.active === false && stamp >= startedAtMs - CLOCK_SKEW_MS;
}
