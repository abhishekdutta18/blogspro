/**
 * Draws the homepage market charts from parsed /data/markets.json items (see lib/markets.js):
 * a sparkline per Markets-table row, and one larger chart of the selected instrument with a previous-close
 * reference line, a crosshair that snaps to the nearest 5-minute close, a tooltip and arrow-key reading.
 * All text goes in with textContent; colours come from the theme tokens in global.css (.mc-* classes).
 */
import {
  scaleLinear, valueDomain, linePath, areaPath, valueTicks, timeTicks,
  formatChartValue, formatIstTime, changeFromClose, direction, unitsOf,
} from './marketChart.js';
import { chartHeight } from './chartData.js';
import { createChartControls } from './chartControls.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SPARK = { width: 80, height: 24, pad: 3 };
const DETAIL = { height: 220, top: 12, right: 76, bottom: 24, left: 2 };
const Y_TICKS = 4;
const X_TICKS = 5;
const TIP_GAP = 12;

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([name, value]) => node.setAttribute(name, String(value)));
  if (text !== undefined) node.textContent = text;
  return node;
}

const toneClass = (item) => `mc-${direction(item.last, item.prevClose)}`;
const hasChart = (item) => Boolean(item) && item.points.length >= 2;

/** Today's line in a table row's <svg>, or an empty box when there are fewer than two points. */
export function renderSparkline(svg, item) {
  const { width, height, pad } = SPARK;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  if (!hasChart(item)) {
    svg.replaceChildren();
    return;
  }
  const { points } = item;
  const x = scaleLinear([points[0][0], points.at(-1)[0]], [pad, width - pad]);
  const y = scaleLinear(valueDomain(points, item.prevClose), [height - pad, pad]);
  const parts = [];
  if (item.prevClose !== null) {
    parts.push(svgEl('line', { class: 'mc-ref', x1: 0, x2: width, y1: y(item.prevClose), y2: y(item.prevClose) }));
  }
  const [lastT, lastV] = points.at(-1);
  parts.push(
    svgEl('path', { class: `mc-line mc-thin ${toneClass(item)}`, d: linePath(points, x, y) }),
    svgEl('circle', { class: `mc-dot ${toneClass(item)}`, cx: x(lastT), cy: y(lastV), r: 2.5 }),
  );
  svg.replaceChildren(...parts);
}

// Gridlines with value labels on the right, IST time labels along the bottom.
function axes(item, x, y, plot) {
  const [lo, hi] = valueDomain(item.points, item.prevClose);
  const grid = valueTicks(lo, hi, Y_TICKS).flatMap((v) => [
    svgEl('line', { class: 'mc-grid', x1: plot.left, x2: plot.right, y1: y(v), y2: y(v) }),
    svgEl('text', { class: 'mc-label', x: plot.right + 8, y: y(v), 'dominant-baseline': 'middle' }, formatChartValue(v, item.fmt)),
  ]);
  const times = timeTicks(item.points[0][0], item.points.at(-1)[0], X_TICKS).map((t) =>
    svgEl('text', { class: 'mc-label', x: x(t), y: plot.bottom + 16, 'text-anchor': 'middle' }, formatIstTime(t)));
  return [...grid, ...times];
}

function referenceLine(item, y, plot) {
  if (item.prevClose === null) return [];
  const at = y(item.prevClose);
  return [
    svgEl('line', { class: 'mc-ref', x1: plot.left, x2: plot.right, y1: at, y2: at }),
    // Right end, above the line: the session opens next to the previous close, so the left end is crowded.
    svgEl('text', { class: 'mc-label', x: plot.right - 4, y: at - 5, 'text-anchor': 'end' }, `Prev close ${formatChartValue(item.prevClose, item.fmt)}`),
  ];
}

// Draws the chart at `width` px and returns what the crosshair needs.
function drawDetail(svg, item, width) {
  const height = chartHeight(width, DETAIL.height);
  const plot = { left: DETAIL.left, right: width - DETAIL.right, top: DETAIL.top, bottom: height - DETAIL.bottom };
  const { points } = item;
  const x = scaleLinear([points[0][0], points.at(-1)[0]], [plot.left, plot.right]);
  const y = scaleLinear(valueDomain(points, item.prevClose), [plot.bottom, plot.top]);
  const tone = toneClass(item);
  const [lastT, lastV] = points.at(-1);
  const cross = svgEl('g', { class: 'mc-cross', visibility: 'hidden', 'data-export': 'skip' });
  const crossLine = svgEl('line', { class: 'mc-cross-line', y1: plot.top, y2: plot.bottom });
  const crossDot = svgEl('circle', { class: `mc-dot mc-ring ${tone}`, r: 4 });
  cross.append(crossLine, crossDot);
  const hit = svgEl('rect', { class: 'mc-hit', x: plot.left, y: 0, width: plot.right - plot.left, height, 'data-export': 'skip' });
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  svg.replaceChildren(
    ...axes(item, x, y, plot),
    ...referenceLine(item, y, plot),
    svgEl('path', { class: `mc-area ${tone}`, d: areaPath(points, x, y, plot.bottom) }),
    svgEl('path', { class: `mc-line ${tone}`, d: linePath(points, x, y) }),
    svgEl('circle', { class: `mc-dot mc-ring ${tone}`, cx: x(lastT), cy: y(lastV), r: 4 }),
    cross,
    hit,
  );
  return { x, y, plot, cross, crossLine, crossDot, hit };
}

function summary(name, item) {
  const values = item.points.map((p) => p[1]);
  const fmt = (v) => formatChartValue(v, item.fmt);
  const change = changeFromClose(item.last ?? values.at(-1), item.prevClose, item.fmt);
  return `${name}, today in 5-minute closes: from ${fmt(values[0])} to ${fmt(values.at(-1))}` +
    `${change ? ` (${change} on the previous close)` : ''}; high ${fmt(Math.max(...values))}, low ${fmt(Math.min(...values))}.` +
    ' Use the left and right arrow keys, or the buttons below, to read prices.';
}

/** The 5-minute closes as controls entries: IST time, formatted price, move on the previous close. */
function detailEntries(name, item) {
  return item.points.map(([t, v]) => {
    const change = changeFromClose(v, item.prevClose, item.fmt);
    return {
      x: t, y: v, series: name, xLabel: `${formatIstTime(t)} IST`, xValue: new Date(t * 1000).toISOString(),
      value: formatChartValue(v, item.fmt), change: change ? `${change} vs previous close` : '', kind: 'actual',
    };
  });
}

/**
 * Wires the [data-market-detail] figure. Returns { show(item, name), unavailable() }; `show` redraws for a
 * new instrument or a newer file and on resize. Selection, readout, buttons and exports: lib/chartControls.js.
 */
export function createDetailChart(figure) {
  const q = (name) => figure.querySelector(`[data-detail-${name}]`);
  const [plotBox, svg, tip, tipValue, tipLabel, empty] = ['plot', 'svg', 'tip', 'tip-value', 'tip-label', 'empty'].map(q);
  const state = { item: null, name: '', geo: null, entries: [] };

  function hideCrosshair() {
    if (state.geo) state.geo.cross.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  }

  // The tooltip is for a mouse; touch and keyboard read the readout bar.
  function setActive(index, { source }) {
    const { item, geo, entries } = state;
    if (!geo || !entries[index]) return;
    const [t, v] = item.points[index];
    const cx = geo.x(t);
    geo.crossLine.setAttribute('x1', cx);
    geo.crossLine.setAttribute('x2', cx);
    geo.crossDot.setAttribute('cx', cx);
    geo.crossDot.setAttribute('cy', geo.y(v));
    geo.cross.setAttribute('visibility', 'visible');
    tip.hidden = source !== 'mouse';
    if (tip.hidden) return;
    tipValue.textContent = entries[index].value;
    tipLabel.textContent = [entries[index].xLabel, entries[index].change].filter(Boolean).join(' · ');
    const maxLeft = plotBox.clientWidth - tip.offsetWidth;
    const left = cx + TIP_GAP + tip.offsetWidth > geo.plot.right ? cx - TIP_GAP - tip.offsetWidth : cx + TIP_GAP;
    tip.style.left = `${Math.max(0, Math.min(maxLeft, left))}px`;
  }

  const controls = createChartControls(figure, { plotBox, svg, onSelect: setActive, onClear: hideCrosshair });

  function draw() {
    const { item } = state;
    const ready = hasChart(item);
    empty.hidden = ready;
    if (!ready) empty.textContent = `No intraday prices for ${state.name} right now.`;
    svg.toggleAttribute('hidden', !ready); // SVG elements have no .hidden property
    hideCrosshair();
    if (!ready) {
      state.geo = null;
      state.entries = [];
      controls.setModel({ entries: [], positions: [], meta: {} });
      return;
    }
    state.geo = drawDetail(svg, item, Math.max(plotBox.clientWidth, DETAIL.right + 120));
    state.entries = detailEntries(state.name, item);
    svg.setAttribute('aria-label', summary(state.name, item));
    controls.setModel({
      entries: state.entries, positions: item.points.map(([t]) => state.geo.x(t)),
      meta: { title: `${state.name}, latest session, 5-minute closes`, units: unitsOf(item.fmt), source: 'BlogsPro markets feed (data/markets.json); times in IST', xHeader: 'time_utc' },
    });
  }

  new ResizeObserver(() => { if (state.item) draw(); }).observe(plotBox);

  return {
    show(item, name) {
      state.item = item;
      state.name = name;
      draw();
    },
    unavailable() {
      empty.textContent = 'Intraday prices are unavailable right now.';
      empty.hidden = false;
      svg.toggleAttribute('hidden', true);
      state.geo = null;
      controls.setModel({ entries: [], positions: [], meta: {} });
    },
  };
}
