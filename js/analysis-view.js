/**
 * analysis-view.js — markup for the AI-generated SEO analysis list. Each finding is escaped.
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
