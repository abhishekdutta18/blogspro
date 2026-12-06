/**
 * Briefing feed — turns /briefings/<frequency>/index.json (written by the generation pipeline on
 * every run) into display-ready items for the site. The index carries model output, so every
 * field is treated as untrusted: links must match the generator's file-name pattern, and text is
 * returned as plain strings for textContent, never as HTML.
 */

const EXCERPT_MAX = 240;
const TITLE_MAX = 120;
// Editions each frequency may carry. Market editions (08:00, 16:00, 22:00 IST) live in the hourly index and the
// 05:30 IST strategy report in the daily index; older hourly entries have no edition.
const EDITION_LABELS = Object.freeze({
  hourly: Object.freeze({ morning: 'Morning brief', close: 'Market close', evening: 'Evening wrap' }),
  daily: Object.freeze({ daily: 'Daily strategy' }),
});
/** Frequencies the site lists, each read from /briefings/<frequency>/index.json. */
export const BRIEFING_FREQUENCIES = Object.freeze(['hourly', 'daily']);
const STANCES = new Set(['bearish', 'cautious', 'neutral', 'constructive', 'bullish']);
const FILE_NAME_PATTERN = /^swarm-(hourly|daily)-\d+\.html$/;
const IST_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** "21 Nov 2026, 01:30 IST" for an epoch-millisecond timestamp. */
export function formatBriefingTime(timestamp) {
  return `${IST_FORMAT.format(new Date(timestamp)).replace(' at ', ', ')} IST`;
}

function trimText(text, max) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max).trimEnd()}…` : clean;
}

function toItem(entry, frequency) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.frequency && entry.frequency !== frequency) return null;
  const timestamp = Number(entry.timestamp);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  const fileName = String(entry.fileName || '');
  if (!FILE_NAME_PATTERN.test(fileName) || !fileName.startsWith(`swarm-${frequency}-`)) return null;
  const labels = EDITION_LABELS[frequency] || {};
  const edition = Object.hasOwn(labels, entry.edition) ? entry.edition : null;
  return {
    href: `/briefings/${frequency}/${fileName}`,
    timestamp,
    time: formatBriefingTime(timestamp),
    label: edition ? labels[edition] : 'Briefing',
    // Only edition titles are written for readers; older hourly titles were internal labels.
    headline: edition ? trimText(entry.title, TITLE_MAX) : '',
    stance: edition && STANCES.has(entry.stance) ? entry.stance : null,
    excerpt: trimText(entry.excerpt, EXCERPT_MAX),
  };
}

/** Newest-first briefing items for one frequency; [] for a missing or malformed index. */
export function parseBriefingIndex(index, { frequency = 'hourly', limit = Infinity } = {}) {
  if (!Array.isArray(index)) return [];
  return index
    .map((entry) => toItem(entry, frequency))
    .filter(Boolean)
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit);
}

/**
 * Newest-first items from several frequency indexes, e.g. { hourly: [...], daily: [...] }.
 * A frequency whose index failed to load can be passed as null; it simply contributes nothing.
 * @param {Record<string, unknown>} indexes
 * @param {{ limit?: number }} [options]
 */
export function mergeBriefingIndexes(indexes, { limit = Infinity } = {}) {
  return BRIEFING_FREQUENCIES
    .flatMap((frequency) => parseBriefingIndex(indexes?.[frequency], { frequency }))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit);
}
