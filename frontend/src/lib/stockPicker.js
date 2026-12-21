/**
 * Searchable stock dropdown for the stock explorer: a button showing the current pick opens a panel with
 * a search box (an ARIA 1.2 combobox) over a listbox of matching stocks with today's change. Arrow keys
 * move through the list, Enter picks, Escape or a click outside closes. All text goes in with
 * textContent. filterStocks and moveActive are pure and tested in tests/stock-picker.test.mjs.
 */
import { formatChange } from './movers.js';

/** How many stocks the list shows at most; the file has 100, so normally all of them. */
export const PICKER_LIMIT = 100;

/**
 * Stocks matching `query`, best first: exact symbol, symbol prefix, a word of the name starting with it,
 * then the query anywhere in the symbol or name. Ties keep the file's order (largest first).
 * An empty query lists the first `limit` stocks.
 */
export function filterStocks(stocks, query, limit = PICKER_LIMIT) {
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!q) return stocks.slice(0, limit);
  const rank = (stock) => {
    const symbol = stock.symbol.toLowerCase();
    const name = stock.name.toLowerCase();
    if (symbol === q) return 0;
    if (symbol.startsWith(q)) return 1;
    if (name.split(/[\s.&-]+/).some((word) => word.startsWith(q))) return 2;
    if (symbol.includes(q) || name.includes(q)) return 3;
    return null;
  };
  return stocks
    .map((stock, order) => ({ stock, order, rank: rank(stock) }))
    .filter((entry) => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.stock);
}

/** The option index after pressing an arrow key (`delta` ±1), wrapping; -1 when the list is empty. */
export function moveActive(index, delta, count) {
  if (count <= 0) return -1;
  if (index < 0) return delta > 0 ? 0 : count - 1;
  return (index + delta + count) % count;
}

const NONE = Object.freeze({ symbol: '', name: 'No comparison' });

function optionNode(entry, id) {
  const li = Object.assign(document.createElement('li'), { id, className: 'sp-option' });
  li.setAttribute('role', 'option');
  const symbol = Object.assign(document.createElement('span'), { className: 'sp-symbol', textContent: entry.symbol || '—' });
  const name = Object.assign(document.createElement('span'), { className: 'sp-name', textContent: entry.name });
  li.append(symbol, name);
  if (typeof entry.change === 'number') {
    const change = Object.assign(document.createElement('span'), { className: 'sp-change', textContent: formatChange(entry.change) });
    change.classList.toggle('text-up', entry.change > 0);
    change.classList.toggle('text-down', entry.change < 0);
    li.append(change);
  }
  return li;
}

/**
 * Wires a picker inside `root`, which holds [data-picker-button], [data-picker-panel], [data-picker-search]
 * and [data-picker-list] (see StockExplorer.astro). `onPick(stock | null)` runs on a pick; null is the
 * "No comparison" entry, offered when `allowNone`. Returns { set(stock | null) } to show a pick made elsewhere.
 */
export function createStockPicker(root, { stocks, allowNone = false, placeholder = 'Choose a stock', onPick }) {
  const button = root.querySelector('[data-picker-button]');
  const panel = root.querySelector('[data-picker-panel]');
  const search = root.querySelector('[data-picker-search]');
  const list = root.querySelector('[data-picker-list]');
  const view = { entries: [], active: -1 };

  function setActive(index) {
    view.active = index;
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === index)));
    const node = list.children[index];
    if (node) {
      search.setAttribute('aria-activedescendant', node.id);
      node.scrollIntoView({ block: 'nearest' });
    } else search.removeAttribute('aria-activedescendant');
  }

  function renderList() {
    const query = search.value;
    view.entries = [...(allowNone && !query.trim() ? [NONE] : []), ...filterStocks(stocks, query)];
    list.replaceChildren(...view.entries.map((entry, i) => optionNode(entry, `${list.id}-${i}`)));
    if (view.entries.length === 0) list.append(Object.assign(document.createElement('li'), { className: 'sp-empty', textContent: `No match for “${query.trim()}”` }));
    setActive(query.trim() && view.entries.length ? 0 : -1);
  }

  function setOpen(isOpen) {
    panel.hidden = !isOpen;
    button.setAttribute('aria-expanded', String(isOpen));
    search.setAttribute('aria-expanded', String(isOpen));
    if (!isOpen) return;
    search.value = '';
    renderList();
    search.focus();
  }

  function choose(index) {
    const entry = view.entries[index];
    if (!entry) return;
    setOpen(false);
    button.focus();
    onPick(entry === NONE ? null : entry);
  }

  function onKey(event) {
    const moves = { ArrowDown: 1, ArrowUp: -1 };
    if (event.key in moves) {
      event.preventDefault();
      setActive(moveActive(view.active, moves[event.key], view.entries.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(view.active < 0 ? 0 : view.active);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      button.focus();
    } else if (event.key === 'Tab') setOpen(false);
  }

  button.addEventListener('click', () => setOpen(panel.hidden));
  search.addEventListener('input', renderList);
  search.addEventListener('keydown', onKey);
  // pointerdown keeps focus in the search box, so the click lands before anything closes the panel.
  list.addEventListener('pointerdown', (event) => event.preventDefault());
  list.addEventListener('click', (event) => {
    const li = event.target.closest('[role="option"]');
    if (li) choose([...list.children].indexOf(li));
  });
  document.addEventListener('pointerdown', (event) => {
    if (!panel.hidden && !root.contains(event.target)) setOpen(false);
  });

  const label = button.querySelector('[data-picker-value]');
  return {
    set(stock) {
      label.textContent = stock ? `${stock.symbol} · ${stock.name}` : placeholder;
      label.classList.toggle('text-ink-3', !stock);
    },
  };
}
