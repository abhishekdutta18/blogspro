/**
 * hil-view.js — markup and click handling for the HIL audit queue. Record values are escaped,
 * manuscript HTML is sanitized, and ids travel as data attributes, never as inline script.
 */
import { escapeHtml } from './chart-engine/format.js';
import { sanitize } from './utils.js';

function renderAudit(data) {
  const id = escapeHtml(data.id);
  const frequency = escapeHtml(String(data.frequency || 'INSTITUTIONAL').toUpperCase());
  return `
    <div class="saas-panel" style="background:rgba(0,0,0,0.2); border:1px solid rgba(168,85,247,0.3); margin-bottom:1rem">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.8rem">
        <div>
          <div style="font-size:0.85rem; font-weight:700; color:var(--purple2)">${frequency} TOME</div>
          <div style="font-size:0.65rem; color:var(--muted)">Job ID: <code>${id}</code> • ${escapeHtml(data.wordCount || 0)} words</div>
        </div>
        <div style="display:flex; gap:0.5rem">
          <button class="v2-btn-top" data-hil-action="preview" data-hil-id="${id}">👁 Review</button>
          <button class="v2-btn-pub" data-hil-action="approve" data-hil-id="${id}" style="background:var(--emerald); border-color:var(--emerald); color:white">✅ Approve</button>
        </div>
      </div>
      <div id="hil-preview-${id}" data-hil-preview style="display:none; max-height:400px; overflow-y:auto; background:var(--navy); padding:1rem; border-radius:4px; font-size:0.8rem; line-height:1.6; border:1px solid var(--border);">
        ${sanitize(data.content) || 'No content found.'}
      </div>
    </div>
  `;
}

export function renderAuditList(audits) {
  return audits.map(renderAudit).join('');
}

/**
 * Run `actions[name](id)` for the queue's own buttons. Manuscript content may carry data
 * attributes, so clicks inside a preview are ignored. Safe to call again: it replaces the handler.
 */
export function bindAuditActions(list, actions) {
  list.onclick = (event) => {
    const button = event.target.closest('button[data-hil-action]');
    if (!button || button.closest('[data-hil-preview]')) return;
    const { hilAction, hilId } = button.dataset;
    if (Object.hasOwn(actions, hilAction)) actions[hilAction](hilId);
  };
}
