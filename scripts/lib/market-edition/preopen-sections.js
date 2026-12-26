/**
 * "Due today and this week" for the pre-open layout: the next few fixed events (RBI, Fed, F&O expiry, NSE
 * holidays) from event-calendar.js, as a table for the page and as text for the writer. Never model-written.
 */
import { escapeHtml } from './edition-template.js';
import { eventWhen } from './event-calendar.js';

const MAX_EVENTS = 6;

/** The events the page and the writer both use: the next few, in time order. */
export const dueEvents = (events) => (events ?? []).slice(0, MAX_EVENTS);

/** The table, or '' when nothing is due. `reasons` maps an event id to the one-line "why it matters". */
export function eventsHtml(events, now, reasons = new Map()) {
  const next = dueEvents(events);
  if (!next.length) return '';
  const why = (e) => (reasons.get(e.id) ? `<small class="why">${escapeHtml(reasons.get(e.id))}</small>` : '');
  const rows = next.map((e) => `<tr><th scope="row">${escapeHtml(eventWhen(e, now))}</th><td>${escapeHtml(e.event)}${why(e)}</td></tr>`).join('');
  return `<section class="due"><h2>Due today and this week</h2><table class="quotes internals"><tbody>${rows}</tbody></table></section>`;
}

/** The same events as a block the writer may cite, or '' when nothing is due. */
export function eventsToText(events, now) {
  const next = dueEvents(events);
  if (!next.length) return '';
  return `Due today and this week (fixed calendar):\n${next.map((e) => `- [${e.id}] ${eventWhen(e, now)}: ${e.event}`).join('\n')}`;
}
