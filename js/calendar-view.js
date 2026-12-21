/**
 * calendar-view.js — markup for the AI-generated content calendar. Every generated value is
 * escaped; cards keep calling quickNewPost(this), which reads the title from the data attribute.
 */
import { escapeHtml } from './chart-engine/format.js';

const WEEKS = Object.freeze([
  { key: 'week1', label: 'Week 1', color: 'rgba(201,168,76,0.1)', border: 'rgba(201,168,76,0.3)' },
  { key: 'week2', label: 'Week 2', color: 'rgba(59,130,246,0.08)', border: 'rgba(59,130,246,0.3)' },
  { key: 'week3', label: 'Week 3', color: 'rgba(34,197,94,0.08)', border: 'rgba(34,197,94,0.3)' },
  { key: 'week4', label: 'Week 4', color: 'rgba(168,85,247,0.08)', border: 'rgba(168,85,247,0.3)' },
]);

function renderCard(item) {
  return `<div style="background:var(--navy);border:1px solid var(--border);border-radius:3px;padding:0.6rem 0.75rem;margin-bottom:0.5rem;cursor:pointer;transition:all 0.15s" onmouseover="this.style.borderColor='var(--gold)'" onmouseout="this.style.borderColor='var(--border)'" onclick="quickNewPost(this)" data-title="${escapeHtml(item.title)}"><div style="font-size:0.68rem;color:var(--muted)">Day ${escapeHtml(item.day)} · ${escapeHtml(item.category || 'Fintech')}</div><div style="font-size:0.82rem;font-weight:600;color:var(--cream);margin:0.2rem 0">${escapeHtml(item.title || '—')}</div><div style="font-size:0.7rem;color:var(--muted);font-style:italic">${escapeHtml(item.hook)}</div></div>`;
}

export function renderCalendar(parsed) {
  return WEEKS.map(({ key, label, color, border }) => `
    <div style="background:${color};border:1px solid ${border};border-radius:3px;padding:1rem">
      <div style="font-size:0.65rem;font-weight:700;text-transform:uppercase;color:var(--muted);margin-bottom:0.75rem">${label}</div>
      ${(parsed[key] || []).map(renderCard).join('')}
    </div>`).join('');
}
