/**
 * posts-view.js — pure rendering for the admin posts tables. Posts are written by several
 * staff roles and the pipeline, so every stored field (the id included) is escaped.
 */
import { escapeHtml } from './chart-engine/format.js';

const STAGE_COLORS = Object.freeze({ writing: '#93c5fd', review: '#c9a84c', published: '#4ade80', archived: '#8896b3' });
const STAGE_LABELS = Object.freeze({ writing: 'Writing', review: 'Review', published: 'Published', archived: 'Archived' });

function formatViews(n) {
  if (!n) return '0';
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(n);
}

function actionButton(action, label, id, extra = '') {
  const style = action === 'delete' ? 'action-btn delete' : 'action-btn';
  return `<button class="${style}" data-action="${action}" data-id="${id}"${extra}>${label}</button>`;
}

function postRowHtml(p) {
  const id = escapeHtml(p.id);
  const date = p.createdAt ? new Date(p.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const stage = p.stage || (p.published ? 'published' : 'writing');
  const isKnownStage = Object.hasOwn(STAGE_LABELS, stage);
  const stageColor = isKnownStage ? STAGE_COLORS[stage] : '#8896b3';
  const stageLabel = isKnownStage ? STAGE_LABELS[stage] : escapeHtml(stage);
  return `<tr>
      <td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><strong>${escapeHtml(p.title || '(Untitled)')}</strong></td>
      <td>${escapeHtml(p.category || '—')}</td>
      <td><span style="font-size:0.72rem;font-weight:600;color:${stageColor};text-transform:uppercase">${stageLabel}</span></td>
      <td style="white-space:nowrap">${escapeHtml(p.authorName || p.authorEmail || 'BlogsPro')}</td>
      <td><span style="font-size:0.82rem;color:var(--muted)">&#128065; ${escapeHtml(formatViews(p.views))}</span></td>
      <td style="color:var(--muted);white-space:nowrap">${date}</td>
      <td>
        ${actionButton('edit', 'Edit', id)}
        ${actionButton('toggle', p.published ? 'Unpublish' : 'Publish', id, ` data-published="${Boolean(p.published)}"`)}
        ${stage !== 'archived' ? actionButton('archive', 'Archive', id) : ''}
        ${actionButton('delete', 'Delete', id)}
      </td></tr>`;
}

export function postRowsHtml(posts) {
  return posts.map(postRowHtml).join('');
}
