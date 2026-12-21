/**
 * The writer's input and output on the page: the roundup as the plain text the model sees (so its numbers can
 * be checked against it), and the finished note as HTML with each cited headline's source printed under the
 * paragraph that relies on it.
 */

import { escapeHtml } from './edition-template.js';
import { levelDecimals } from './starter-visuals.js';

const num = (value, digits) => (Number.isFinite(value) ? value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : 'n/a');
const signed = (value, digits, unit) => {
  if (!Number.isFinite(value)) return 'n/a';
  const shown = num(Math.abs(value), digits);
  const isZero = Number(shown.replace(/,/g, '')) === 0; // -0.001 prints as 0.00, not -0.00
  return `${value > 0 && !isZero ? '+' : value < 0 && !isZero ? '-' : ''}${shown}${unit}`;
};

/** One line per instrument: level and the 1-day, 1-month and 1-year change, as the table shows them. */
export function roundupToText(groups) {
  return groups.map((group) => {
    const lines = group.rows.map((r) => {
      const isYield = r.kind === 'yield';
      const unit = isYield ? ' bp' : '%';
      const digits = isYield ? 0 : 2;
      return `${r.name}: ${num(r.level, levelDecimals(r.level, r.kind))}; 1 day ${signed(r.day, digits, unit)}; 1 month ${signed(r.month, digits, unit)}; 1 year ${signed(r.year, digits, unit)}`;
    });
    return `${group.title}\n${lines.join('\n')}`;
  }).join('\n\n');
}

/** The sources a paragraph cites, as "Reuters, Mint" with duplicates removed. */
const sourceNames = (paragraph, headlines) => [...new Set(paragraph.sources.map((n) => headlines[n - 1]?.source).filter(Boolean))].join(', ');

/** The note's sections as HTML. Unknown source numbers cannot appear: parseStarter already dropped them. */
export function renderStarterNote(note, headlines) {
  return note.sections.map((section) => `<h2>${escapeHtml(section.heading)}</h2>\n${section.paragraphs.map((p) => {
    const names = sourceNames(p, headlines);
    return `<p>${escapeHtml(p.text)}${names ? ` <span class="cite">(${escapeHtml(names)})</span>` : ''}</p>`;
  }).join('\n')}`).join('\n');
}
