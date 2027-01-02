/**
 * What the Fed decided at the meeting its minutes cover: without it "US Fed meeting minutes" tells a reader nothing.
 * Decisions listed here were copied from the statement; a later one is read from the Fed's own statement page. A page
 * that does not parse leaves the event without the detail.
 */
import { FOMC } from './market-events.js';

const TIMEOUT_MS = 8000;
const DAY_MS = 86_400_000;
const statementUrl = (date) => `https://www.federalreserve.gov/newsevents/pressreleases/monetary${date.replace(/-/g, '')}a.htm`;
/** Copied from monetary20261209a.htm: 25 bp rise to 4 to 4-1/4 percent, all twelve members in favour. */
const LISTED = Object.freeze({ '2026-12-09': 'raised rates 25 bp to 4.00%-4.25%, unanimously' });

const VERBS = Object.freeze({ raise: 'raised rates', lower: 'cut rates', maintain: 'held rates' });
const FRACTIONS = Object.freeze({ '1/4': 0.25, '1/2': 0.5, '3/4': 0.75 });

/** '4-1/4' as 4.25, '4' as 4, else null. */
function rate(text) {
  const [, whole, fraction] = /^(\d{1,2})(?:-(1\/4|1\/2|3\/4))?$/.exec(text.trim()) || [];
  return whole ? Number(whole) + (FRACTIONS[fraction] || 0) : null;
}

/** "raised rates 25 bp to 4.00%-4.25%" from a statement page, or null. */
export function parseStatement(html) {
  const text = String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ').replace(/[‑–]/g, '-');
  const match = /decided to (raise|lower|maintain) the target range for the federal funds rate (?:by (1\/4|1\/2|3\/4) percentage points?,? )?(?:to|at) ([\d/-]+) to ([\d/-]+) percent/i.exec(text);
  if (!match) return null;
  const [low, high] = [rate(match[3]), rate(match[4])];
  if (low === null || high === null || high <= low) return null;
  const size = match[2] ? ` ${FRACTIONS[match[2]] * 100} bp` : '';
  return `${VERBS[match[1].toLowerCase()]}${size} ${match[1].toLowerCase() === 'maintain' ? 'at' : 'to'} ${low.toFixed(2)}%-${high.toFixed(2)}%`;
}

/** `{ date, text }` for the latest FOMC decision before `now`, or null. Never rejects. */
export async function fetchFedDecision({ fetchImpl = fetch, now = new Date() } = {}) {
  const today = now.toISOString().slice(0, 10);
  const date = FOMC.dates.filter((d) => d < today).at(-1);
  if (!date) return null;
  if (LISTED[date]) return { date, text: LISTED[date] };
  try {
    const res = await fetchImpl(statementUrl(date), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = parseStatement(await res.text());
    if (!text) throw new Error('no decision found on the page');
    return { date, text };
  } catch (error) {
    console.warn(`⚠️ [Edition] Fed decision of ${date} unavailable: ${error.message}`);
    return null;
  }
}

const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });

/** The events with the minutes of that decision's meeting saying what was decided. */
export function explainMinutes(events, decision) {
  if (!decision) return events;
  const last = new Date(`${decision.date}T00:00:00Z`);
  const meeting = `${DAY.format(new Date(last.getTime() - DAY_MS))} to ${DAY.format(last)}`;
  return events.map((e) => (e.id.startsWith('fomc-minutes-') && e.at.getTime() - last.getTime() < 30 * DAY_MS
    ? { ...e, event: `US Fed minutes of the ${meeting} meeting, which ${decision.text}` } : e));
}
