/**
 * The Markets table's 1M and 1Y columns for Yahoo instruments. The daily job publishes the close one month and one
 * year before each instrument's latest close (/data/markets/changes.json, scripts/publish-home-changes.js); the move
 * is worked out here against the live price the row already shows, so the three figures agree. The file comes over
 * the network, so every field is validated and written with textContent only; a missing or malformed file leaves
 * the dashes in place.
 */

export const CHANGES_URL = '/data/markets/changes.json';
const SYMBOL_PATTERN = /^[A-Z0-9:]{2,16}$/;
const UNITS = new Set(['pct', 'bp']);
const BASIS_POINTS = 100;
// The job runs daily; a file older than this is not used, so a stalled job shows as dashes, not as old figures.
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

const positive = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

/** Map<symbol, { unit, month, year }> from the published file, or null when it is unusable or too old. */
export function parseChanges(json, now = Date.now()) {
  const generatedAt = Number(json?.generatedAt);
  if (!Number.isFinite(generatedAt) || generatedAt <= 0 || now - generatedAt > MAX_AGE_MS || !Array.isArray(json.items)) return null;
  const entries = json.items
    .filter((item) => item && SYMBOL_PATTERN.test(String(item.symbol)) && UNITS.has(item.unit))
    .map((item) => [item.symbol, { unit: item.unit, month: positive(item.month), year: positive(item.year) }]);
  return entries.length > 0 ? new Map(entries) : null;
}

/** "+3.20%" or "+12 bp"; "—" without a base or a live price. The size is rounded before the sign is chosen. */
export function changeText(base, last, unit) {
  if (!Number.isFinite(base) || !Number.isFinite(last)) return '—';
  const raw = unit === 'bp' ? (last - base) * BASIS_POINTS : ((last / base) - 1) * 100;
  const size = unit === 'bp' ? Math.round(Math.abs(raw)) : Math.round(Math.abs(raw) * 100) / 100;
  const sign = size === 0 ? '' : raw > 0 ? '+' : '-';
  return unit === 'bp' ? `${sign}${size} bp` : `${sign}${size.toFixed(2)}%`;
}

/**
 * Writes the 1M and 1Y cells of every row that has a base and a live price. `lastOf(symbol)` is the row's live
 * price (null when its file has not loaded). Rows without either keep what they show, so yield rows, which carry
 * their own changes, are untouched.
 */
export function applyChanges(root, changes, lastOf) {
  if (!changes) return;
  root.querySelectorAll('[data-market-symbol]').forEach((row) => {
    const entry = changes.get(row.dataset.marketSymbol);
    const last = lastOf(row.dataset.marketSymbol);
    if (!entry || !Number.isFinite(last)) return;
    [['month', entry.month], ['year', entry.year]].forEach(([field, base]) => {
      const cell = row.querySelector(`[data-field="${field}"]`);
      if (cell && base !== null) cell.textContent = changeText(base, last, entry.unit);
    });
  });
}

/** The parsed changes file, or null when it is missing, malformed or stale. */
export async function loadChanges(fetchImpl = fetch, now = Date.now()) {
  try {
    const res = await fetchImpl(CHANGES_URL, { cache: 'no-cache' });
    return res.ok ? parseChanges(await res.json(), now) : null;
  } catch {
    return null;
  }
}
