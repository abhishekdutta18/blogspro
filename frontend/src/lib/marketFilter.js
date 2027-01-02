/**
 * The Markets table's two filters, which combine: asset class (buttons) and country (a select). A row shows when it
 * matches both; a group whose rows are all hidden hides its heading too, and a message says so when nothing is left.
 * With neither filter set, each group shows only its key rows (marketRows.js) until its "Show all" button is pressed.
 */
import { ECONOMY_ORDER } from './marketRows.js';

export const ALL = 'all';
const GLOBAL = 'GLOBAL';

/** Whether a row ({ cls, region }) passes both filters. */
export function matches(row, { cls = ALL, region = ALL } = {}) {
  return (cls === ALL || row.cls === cls) && (region === ALL || row.region === region);
}

/** The countries the table has rows for, as [{ id, label }]: ECONOMY_ORDER first, "Global" (commodities, crypto) last. */
export function countryOptions(groups) {
  const names = new Map(groups.flatMap((group) => group.rows).map((row) => [row.region, row.regionName]));
  const rank = (id) => {
    if (id === GLOBAL) return ECONOMY_ORDER.length + 1;
    const index = ECONOMY_ORDER.indexOf(id);
    return index === -1 ? ECONOMY_ORDER.length : index;
  };
  return [...names].map(([id, label]) => ({ id, label })).sort((a, b) => rank(a.id) - rank(b.id));
}

/**
 * Shows and hides `root`'s .market-row and .market-group elements for `filter`; returns how many rows are visible.
 * `isCollapsed(group)` says whether a group shows only its key rows.
 */
export function applyFilter(root, filter, isCollapsed = () => false) {
  let visible = 0;
  root.querySelectorAll('.market-group').forEach((group) => {
    const collapsed = isCollapsed(group);
    let shown = 0;
    group.querySelectorAll('.market-row').forEach((row) => {
      row.hidden = !matches({ cls: row.dataset.class, region: row.dataset.region }, filter) || (collapsed && row.dataset.key === undefined);
      if (!row.hidden) shown += 1;
    });
    group.hidden = shown === 0;
    visible += shown;
  });
  root.querySelectorAll('[data-market-none]').forEach((el) => { el.hidden = visible > 0; });
  return visible;
}

/** Wires the asset-class buttons, the country select and each group's "Show all" button inside `root`. */
export function wireMarketFilters(root) {
  const buttons = [...root.querySelectorAll('.market-filter')];
  const country = root.querySelector('[data-market-country]');
  const toggles = [...root.querySelectorAll('[data-market-more]')];
  const expanded = (toggle) => toggle.getAttribute('aria-expanded') === 'true';
  const update = () => {
    const filter = {
      cls: buttons.find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.class ?? ALL,
      region: country?.value ?? ALL,
    };
    // A chosen type or country is already a shorter list, so it always shows every match.
    const unfiltered = filter.cls === ALL && filter.region === ALL;
    toggles.forEach((toggle) => {
      toggle.closest('tr').hidden = !unfiltered;
      toggle.textContent = expanded(toggle) ? 'Show fewer' : toggle.dataset.marketMore;
    });
    return applyFilter(root, filter, (group) => {
      const toggle = group.querySelector('[data-market-more]');
      return unfiltered && Boolean(toggle) && !expanded(toggle);
    });
  };
  toggles.forEach((toggle) => toggle.addEventListener('click', () => {
    toggle.setAttribute('aria-expanded', String(!expanded(toggle)));
    update();
    toggle.scrollIntoView({ block: 'nearest' }); // collapsing a long group would otherwise leave the reader far below it
  }));
  buttons.forEach((button) => button.addEventListener('click', () => {
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    update();
  }));
  country?.addEventListener('change', update);
  update(); // browsers restore a select's value on reload and back navigation
}
