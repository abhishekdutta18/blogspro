/**
 * analysis-view.js — markup for the SEO analysis panel: the post picker and the AI-generated
 * findings list. Stored and generated values are escaped.
 */
import { escapeHtml } from './chart-engine/format.js';

function renderItem(icon, text) {
  return `<div class="result-item"><div class="result-item-icon">${icon}</div><div class="result-item-body"><div class="result-item-title">${escapeHtml(text)}</div></div></div>`;
}

export function renderAnalysisList({ strengths, improvements }) {
  return [
    ...(strengths || []).map((text) => renderItem('✅', text)),
    ...(improvements || []).map((text) => renderItem('⚠️', text)),
  ].join('');
}

const PLACEHOLDER_OPTION = '<option value="">— Select a post —</option>';

/** Options for the post picker: published posts only, ids and titles escaped. */
export function renderPostOptions(posts) {
  const options = (posts || [])
    .filter((post) => post.published)
    .map((post) => `<option value="${escapeHtml(post.id)}">${escapeHtml(post.title || '(Untitled)')}</option>`);
  return PLACEHOLDER_OPTION + options.join('');
}
