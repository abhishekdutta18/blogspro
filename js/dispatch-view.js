/**
 * dispatch-view.js — markup for the swarm dispatch log and status line. Stage and message come
 * from stored telemetry, so both are escaped.
 */
import { escapeHtml } from './chart-engine/format.js';

export function renderNewsfeedEntry(ts, stage, message) {
  return `
    <span class="newsfeed-ts">${escapeHtml(ts)}</span>
    <span class="newsfeed-stage">${escapeHtml(stage)}</span>
    <span class="newsfeed-msg">${escapeHtml(message)}</span>
  `;
}

export function renderDispatchStatus(stage, message) {
  return `🛰 <span style="color:var(--gold)">${escapeHtml(stage)}</span>: ${escapeHtml(message)}`;
}
