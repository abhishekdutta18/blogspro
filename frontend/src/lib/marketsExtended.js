/**
 * The wider Markets rows, browser side: loads the seven small group files the 15-minute job publishes under
 * /data/markets/ (scripts/publish-home-markets-extended.js), validates them with the same parser as
 * data/markets.json, and writes the figures into rows by data attribute with textContent only. A file that
 * is missing or malformed is skipped, so one bad group never blanks the others; rows with no data keep
 * their dash and the label says so.
 */
import { parseMarkets, applyMarkets, marketsLabel } from './markets.js';

export const EXTENDED_URLS = Object.freeze(['indices', 'sectors', 'stocks', 'fx', 'rates', 'commodities', 'crypto'].map((group) => `/data/markets/${group}.json`));

// The server republishes every 15 minutes; checking every 5 keeps the page at most ~20 minutes behind.
const REFRESH_MS = 5 * 60 * 1000;
const NEAR_VIEWPORT = '600px';

async function loadOne(fetchImpl, url) {
  try {
    const res = await fetchImpl(url, { cache: 'no-cache' });
    return res.ok ? parseMarkets(await res.json()) : null;
  } catch {
    return null;
  }
}

/** The parsed files that loaded and passed validation, in EXTENDED_URLS order. */
export async function loadExtended(fetchImpl = fetch) {
  const files = await Promise.all(EXTENDED_URLS.map((url) => loadOne(fetchImpl, url)));
  return files.filter(Boolean);
}

/** Writes every file's rows into `root`'s [data-market-symbol] rows. */
export function applyExtended(root, files, now = Date.now()) {
  files.forEach((data) => applyMarkets(root, data, now));
}

/** "Updated 15 Dec, 17:34 IST" for the newest file, or a plain statement when nothing loaded. */
export function extendedLabel(files, now = Date.now()) {
  if (files.length === 0) return 'Live figures unavailable';
  return marketsLabel(Math.max(...files.map((data) => data.updatedAt)), now);
}

async function refresh(root, rows, onUpdate) {
  const files = await loadExtended();
  applyExtended(rows, files);
  root.querySelectorAll('[data-world-label]').forEach((el) => { el.textContent = extendedLabel(files); });
  onUpdate?.(files);
}

/**
 * Starts loading when `root` is within 600px of the viewport (at once without IntersectionObserver), then
 * re-checks every five minutes while the tab is visible. The files are not requested for a reader who never
 * scrolls that far.
 * `rows` is where the figures go (default `root`): the Markets section passes its table, so applyMarkets'
 * caption update never overwrites the 5-minute file's label above it. `onUpdate(files)` gets every load,
 * so the table can draw sparklines and the picked chart for these rows too.
 */
export function watchExtendedMarkets(root, { rows = root, onUpdate } = {}) {
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    refresh(root, rows, onUpdate);
    setInterval(() => { if (document.visibilityState === 'visible') refresh(root, rows, onUpdate); }, REFRESH_MS);
  };
  if (typeof IntersectionObserver === 'undefined') return start();
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      start();
    }
  }, { rootMargin: NEAR_VIEWPORT });
  observer.observe(root);
}
