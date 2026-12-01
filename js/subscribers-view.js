/**
 * subscribers-view.js — pure rendering for the subscriber table and its CSV export.
 * Every value comes from the public signup form, so all of it is untrusted.
 */
import { escapeHtml } from './chart-engine/format.js';

/** Leading characters that make a spreadsheet evaluate a cell as a formula. */
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

const formatDate = (value, options) => (value ? new Date(value).toLocaleDateString('en-IN', options) : '');

export function subscriberRowsHtml(subs) {
  return subs.map((s, i) => {
    const date = formatDate(s.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }) || '—';
    return `<tr><td style="color:var(--muted);font-size:0.82rem">${i + 1}</td><td><strong>${escapeHtml(s.email || '—')}</strong></td>
      <td style="color:var(--muted);font-size:0.83rem;white-space:nowrap">${date}</td>
      <td><button class="action-btn delete" data-action="remove" data-id="${escapeHtml(s.id)}">Remove</button></td></tr>`;
  }).join('');
}

function csvCell(value) {
  const text = String(value ?? '');
  const inert = FORMULA_PREFIX.test(text) ? `'${text}` : text;
  return `"${inert.replace(/"/g, '""')}"`;
}

export function subscribersCsv(subs) {
  const rows = subs.map((s) => [s.email, formatDate(s.createdAt)].map(csvCell).join(','));
  return ['Email,Date', ...rows].join('\n');
}
