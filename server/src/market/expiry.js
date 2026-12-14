/** expiry.js — how long the Upstox Analytics Token (valid one year) has left. */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * @param {string|null} date YYYY-MM-DD
 * @param {number} [now]
 * @returns {number|null} whole days left, or null when unset or unreadable
 */
export function daysUntilExpiry(date, now = Date.now()) {
  const expires = Date.parse(date ?? '');
  return Number.isNaN(expires) ? null : Math.floor((expires - now) / DAY_MS);
}
