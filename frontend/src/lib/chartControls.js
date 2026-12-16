/**
 * Touch-first controls shared by every homepage chart (lineChartView.js, marketChartView.js), so reading
 * a value never needs a precise touch:
 *   - a readout bar above the plot (aria-live) that names the selected point, never floating under a finger,
 *   - a touch or drag anywhere on the plot snaps to the nearest point by x alone,
 *   - big previous/next buttons (press and hold repeats) and Latest/High/Low/Forecast-end chips,
 *   - "View as table" and CSV/JSON downloads of exactly the points the chart draws.
 * createChartControls(figure, { plotBox, svg, onSelect, onClear }) -> { setModel(model), hide() }, where
 * model = { entries, positions (svg px per entry), meta, chips? }. The chart draws its own crosshair in
 * onSelect(index, { source }) and removes it in onClear(). Text is always set with textContent.
 */
import {
  nearestByX, stepIndex, jumpTargets, formatReadout, tableModel, toCsv, toJson, exportFileName, normalizeEntry,
} from './chartData.js';

const HOLD_DELAY_MS = 450;
const REPEAT_MS = 110;
const KEY_MOVES = { ArrowLeft: -1, ArrowRight: 1 };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text, label) {
  const node = el('button', className, text);
  node.type = 'button';
  if (label) node.setAttribute('aria-label', label);
  return node;
}

function saveText(text, name, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function buildTable(model) {
  const { columns, rows } = tableModel(model.entries, { xHeader: model.meta.xHeader });
  const table = el('table', 'cc-table');
  const head = el('tr');
  columns.forEach((name) => head.append(Object.assign(el('th', undefined, name), { scope: 'col' })));
  const thead = el('thead');
  thead.append(head);
  table.append(el('caption', 'cc-caption', `${model.meta.title} · ${model.meta.units}`), thead);
  const body = el('tbody');
  rows.forEach((row) => {
    const tr = el('tr');
    row.forEach((text, i) => tr.append(i === 0 ? Object.assign(el('th', undefined, text), { scope: 'row' }) : el('td', undefined, text)));
    body.append(tr);
  });
  table.append(body);
  return table;
}

export function createChartControls(figure, { plotBox, svg, onSelect, onClear }) {
  const readout = el('div', 'cc-readout');
  readout.setAttribute('role', 'status');
  readout.setAttribute('aria-live', 'polite');
  readout.setAttribute('aria-atomic', 'true');
  const readPrimary = el('strong', 'cc-read-primary');
  const readSecondary = el('span', 'cc-read-secondary');
  readout.append(readPrimary, readSecondary);

  const prev = button('cc-step', '‹', 'Previous point');
  const next = button('cc-step', '›', 'Next point');
  const chipBox = el('div', 'cc-chips');
  chipBox.setAttribute('role', 'group');
  chipBox.setAttribute('aria-label', 'Jump to');
  const nav = el('div', 'cc-nav');
  nav.append(prev, next, chipBox);

  const toggle = button('cc-tool', 'View as table');
  toggle.setAttribute('aria-expanded', 'false');
  const svgButton = figure.querySelector('[data-svg-download]');
  // Beside the existing "Download SVG" link when the figure has one, else as buttons in the tools row.
  const csv = button(svgButton ? 'lc-action' : 'cc-tool', 'Download CSV');
  const json = button(svgButton ? 'lc-action' : 'cc-tool', 'Download JSON');
  const tools = el('div', 'cc-tools');
  tools.append(toggle);
  const tableWrap = el('div', 'cc-table-wrap');
  tableWrap.hidden = true;

  if (svgButton) svgButton.after(csv, json);
  else tools.append(csv, json);

  plotBox.before(readout);
  plotBox.after(nav, tools, tableWrap);

  // entries: normalized points; index: the point the readout names; shown: whether a crosshair is drawn.
  const state = { model: null, entries: [], index: -1, shown: false, chips: [] };
  const defaultIndex = () => state.chips[0]?.index ?? state.entries.length - 1;

  function paintReadout() {
    const { primary, secondary } = formatReadout(state.entries[state.index]);
    readPrimary.textContent = primary;
    readSecondary.textContent = secondary;
    readout.classList.toggle('cc-idle', !state.shown);
    [...chipBox.children].forEach((chip, i) => chip.setAttribute('aria-pressed', String(state.shown && state.chips[i]?.index === state.index)));
  }

  function select(index, source) {
    if (state.entries.length === 0) return;
    state.index = stepIndex(index, 0, state.entries.length);
    state.shown = true;
    paintReadout();
    onSelect(state.index, { source });
  }

  function hide() {
    state.shown = false;
    state.index = defaultIndex();
    paintReadout();
    onClear();
  }

  const step = (delta) => select(stepIndex(state.index < 0 ? defaultIndex() : state.index, delta, state.entries.length), 'button');

  // Press and hold: step now, then repeat. A keyboard click has detail 0; pointer clicks were already handled.
  function wireHold(node, delta) {
    let delay = 0;
    let repeat = 0;
    const stop = () => { clearTimeout(delay); clearInterval(repeat); };
    node.addEventListener('pointerdown', (event) => {
      if (event.button > 0) return;
      step(delta);
      stop();
      delay = setTimeout(() => { repeat = setInterval(() => step(delta), REPEAT_MS); }, HOLD_DELAY_MS);
    });
    ['pointerup', 'pointercancel', 'pointerleave', 'blur'].forEach((type) => node.addEventListener(type, stop));
    node.addEventListener('click', (event) => { if (event.detail === 0) step(delta); });
    node.addEventListener('contextmenu', (event) => event.preventDefault());
  }
  wireHold(prev, -1);
  wireHold(next, 1);

  function pick(event) {
    const { model } = state;
    const box = svg.getBoundingClientRect();
    if (!model || box.width === 0) return;
    const index = nearestByX(model.positions, ((event.clientX - box.left) * svg.viewBox.baseVal.width) / box.width || event.clientX - box.left);
    if (index >= 0) select(index, event.pointerType || 'mouse');
  }

  svg.addEventListener('pointerdown', pick);
  svg.addEventListener('pointermove', (event) => { if (event.pointerType === 'mouse' || event.buttons > 0 || event.pressure > 0) pick(event); });
  svg.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') hide(); });
  svg.addEventListener('focus', () => { if (!state.shown && svg.matches(':focus-visible')) select(defaultIndex(), 'key'); });
  svg.addEventListener('keydown', (event) => {
    const last = state.entries.length - 1;
    if (last < 0) return;
    const base = state.index < 0 ? defaultIndex() : state.index;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? last : base + (KEY_MOVES[event.key] ?? 0);
    if (event.key === 'Escape') hide();
    if (!(event.key in KEY_MOVES) && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    select(target, 'key');
  });

  function download(makeText, ext, mime) {
    const { model } = state;
    if (model) saveText(makeText(model.meta, state.entries, new Date()), exportFileName(model.meta.title, ext), mime);
  }
  csv.addEventListener('click', () => download(toCsv, 'csv', 'text/csv;charset=utf-8'));
  json.addEventListener('click', () => download(toJson, 'json', 'application/json'));

  function paintTable() {
    tableWrap.replaceChildren(...(state.model && !tableWrap.hidden ? [buildTable({ ...state.model, entries: state.entries })] : []));
  }
  toggle.addEventListener('click', () => {
    tableWrap.hidden = !tableWrap.hidden;
    toggle.setAttribute('aria-expanded', String(!tableWrap.hidden));
    toggle.textContent = tableWrap.hidden ? 'View as table' : 'Hide table';
    paintTable();
  });

  function setChips(model) {
    state.chips = jumpTargets(state.entries, { latestLabel: model.latestLabel, extra: model.extraChips });
    chipBox.replaceChildren(...state.chips.map((chip) => {
      const node = button('cc-chip', chip.label);
      node.setAttribute('aria-pressed', 'false');
      node.addEventListener('click', () => select(chip.index, 'chip'));
      return node;
    }));
  }

  return {
    /** New data or a redraw. A shown selection survives a redraw of the same series (resize). */
    setModel(model) {
      const entries = model.entries.map(normalizeEntry);
      const same = state.shown && entries.length === state.entries.length && entries.at(-1)?.xValue === state.entries.at(-1)?.xValue;
      const kept = state.index;
      state.model = model;
      state.entries = entries;
      setChips(model);
      state.shown = false;
      state.index = defaultIndex();
      paintTable();
      for (const node of [nav, tools]) node.hidden = entries.length === 0;
      readout.hidden = entries.length === 0;
      paintReadout();
      if (same) select(kept, 'restore');
    },
    hide,
  };
}
