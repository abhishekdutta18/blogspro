/**
 * cluster-view.js — markup for the AI-generated content cluster. The topic and every generated
 * value are escaped; cards keep calling quickNewPost(this), which reads the data attribute.
 */
import { escapeHtml } from './chart-engine/format.js';

function renderClusterCard({ title, angle }) {
  const safeTitle = escapeHtml(title || '');
  return `<div class="result-item" style="cursor:pointer" onclick="quickNewPost(this)" data-title="${safeTitle}"><div class="result-item-body"><div class="result-item-title">${safeTitle}</div><div class="result-item-sub">${escapeHtml(angle || '')}</div></div></div>`;
}

export function renderCluster(parsed, topic) {
  return `
    <div style="background:rgba(201,168,76,0.08);border:1px solid rgba(201,168,76,0.2);border-radius:3px;padding:0.8rem;margin-bottom:0.8rem">
      <div style="font-size:0.65rem;font-weight:700;text-transform:uppercase;color:var(--gold);margin-bottom:0.3rem">PILLAR</div>
      <div style="font-size:0.9rem;font-weight:600;color:var(--cream)">${escapeHtml(parsed.pillar || topic)}</div>
      <div style="font-size:0.75rem;color:var(--muted);margin-top:0.2rem">${escapeHtml(parsed.pillar_desc || '')}</div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.5rem">
      ${(parsed.clusters || []).map(renderClusterCard).join('')}
    </div>`;
}
