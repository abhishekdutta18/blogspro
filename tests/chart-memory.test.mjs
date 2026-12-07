/** What the chart page remembers in the browser (frontend/src/lib/chart-memory.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  plainSymbol, createStorage, createDrawingStore, followDrawings, recolor, themedStorage
} from '../frontend/src/lib/chart-memory.js';

const line = id => ({ id, type: 'trendline' });
const doc = (...ids) => ({ version: 1, drawings: ids.map(line) });
const silent = () => {};

function memoryStore() {
  const entries = new Map();
  const storage = {
    get: key => entries.get(key) ?? null,
    set: (key, value) => { entries.set(key, value); }
  };
  const store = createDrawingStore(storage, silent);
  const ids = symbol => store.load(symbol)?.drawings.map(d => d.id) ?? null;
  return { entries, store, ids };
}

/** The parts of a Vela chart that followDrawings touches, switching symbols in Vela's order. */
function fakeChart(symbol = 'NSE:RELIANCE') {
  const handlers = new Map();
  let drawings = [];
  const chart = {
    market: { symbol },
    loads: 0,
    on(event, handler) {
      const set = handlers.get(event) ?? new Set();
      handlers.set(event, set.add(handler));
      return () => set.delete(handler);
    },
    emit(event, payload = {}) { [...(handlers.get(event) ?? [])].forEach(handler => handler(payload)); },
    drawings: {
      toJSON: () => ({ version: 1, drawings: [...drawings] }),
      fromJSON(next) { chart.loads++; drawings = [...next.drawings]; chart.emit('drawing:replaced', { cause: 'load' }); }
    },
    ids: () => drawings.map(d => d.id),
    draw(id) { drawings = [...drawings, line(id)]; chart.emit('drawing:created', { id }); },
    change(event, next) { drawings = next.map(line); chart.emit(event); },
    /** Vela drops the drawings (announcing it only when there were any), then changes the market. */
    startSwitch(next) {
      if (drawings.length) { drawings = []; chart.emit('drawing:replaced', { cause: 'symbol' }); }
      chart.market = { symbol: next };
    },
    land() { chart.emit('market:changed'); }
  };
  return chart;
}

test('a symbol is read without its venue prefix', () => {
  assert.equal(plainSymbol('NSE:TCS'), 'TCS');
  assert.equal(plainSymbol('M&M'), 'M&M');
});

test('blocked, full and absent storage never throw, and warn once', () => {
  const blocked = () => { throw new Error('SecurityError'); };
  const full = { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); }, removeItem() {} };
  for (const backing of [blocked, full, undefined]) {
    const warnings = [];
    const storage = createStorage(backing, (...args) => warnings.push(args));
    assert.equal(storage.get('a'), null);
    storage.set('a', '1');
    storage.set('a', '2');
    storage.remove('a');
    assert.equal(warnings.length, 1);
  }
});

test('working storage passes through', () => {
  const entries = new Map();
  const storage = createStorage({
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key)
  }, silent);
  storage.set('a', '1');
  assert.equal(storage.get('a'), '1');
  storage.remove('a');
  assert.equal(storage.get('a'), null);
});

test('damaged saved text loads as nothing and warns once', () => {
  const warnings = [];
  for (const text of ['{', '[]', '{"version":2,"drawings":[]}', '{"version":1}', 'null']) {
    const store = createDrawingStore({ get: () => text, set() {} }, (...args) => warnings.push(args));
    assert.equal(store.load('TCS'), null, text);
    assert.equal(store.load('TCS'), null, text);
  }
  assert.equal(warnings.length, 5);
});

test('drawings are kept under the plain symbol', () => {
  const { entries, store } = memoryStore();
  store.save('TCS', doc('a'));
  assert.deepEqual([...entries.keys()], ['blogspro-drawings:TCS']);
});

test('attaching restores the symbol on screen', () => {
  const { store } = memoryStore();
  store.save('RELIANCE', doc('a'));
  const chart = fakeChart();
  followDrawings(chart, store);
  assert.deepEqual(chart.ids(), ['a']);
});

test('created, edited, removed and history events save under that symbol', () => {
  const { store, ids } = memoryStore();
  const chart = fakeChart();
  followDrawings(chart, store);
  chart.draw('a');
  assert.deepEqual(ids('RELIANCE'), ['a']);
  for (const [event, left] of [['drawing:edited', ['b']], ['drawing:removed', []], ['drawing:history', ['c']]]) {
    chart.change(event, left);
    assert.deepEqual(ids('RELIANCE'), left, event);
  }
});

test('nothing is saved between a symbol drop and the new market', () => {
  const { store, ids } = memoryStore();
  store.save('TCS', doc('t'));
  const chart = fakeChart();
  followDrawings(chart, store);
  chart.draw('a');
  chart.startSwitch('NSE:TCS');
  chart.draw('during');
  assert.deepEqual(ids('RELIANCE'), ['a']);
  assert.deepEqual(ids('TCS'), ['t']);
});

test('nothing is saved during a switch away from a chart with no drawings', () => {
  const { store, ids } = memoryStore();
  store.save('TCS', doc('t'));
  const chart = fakeChart();
  followDrawings(chart, store);
  chart.startSwitch('NSE:TCS'); // no drawing:replaced: there was nothing to drop
  chart.draw('during');
  assert.equal(ids('RELIANCE'), null);
  assert.deepEqual(ids('TCS'), ['t']);
});

test('the new market restores saved drawings and keeps ones made while loading', () => {
  const { store, ids } = memoryStore();
  store.save('TCS', doc('t'));
  const chart = fakeChart();
  followDrawings(chart, store);
  chart.draw('a');
  chart.startSwitch('NSE:TCS');
  chart.draw('during');
  chart.land();
  assert.deepEqual(chart.ids(), ['t', 'during']);
  assert.deepEqual(ids('TCS'), ['t', 'during']);
  assert.deepEqual(ids('RELIANCE'), ['a']);
});

test('switching back before the other symbol lands restores the first one', () => {
  const { store, ids } = memoryStore();
  const chart = fakeChart();
  followDrawings(chart, store);
  chart.draw('a');
  chart.startSwitch('NSE:TCS');
  chart.startSwitch('NSE:RELIANCE');
  chart.land();
  assert.deepEqual(chart.ids(), ['a']);
  assert.equal(ids('TCS'), null);
});

test('a timeframe change does not reload drawings', () => {
  const { store } = memoryStore();
  const chart = fakeChart();
  followDrawings(chart, store);
  const loads = chart.loads;
  chart.land();
  assert.equal(chart.loads, loads);
});

test('a save is copied to other charts showing the same symbol, and to no others', () => {
  const { store, ids } = memoryStore();
  const charts = [fakeChart(), fakeChart(), fakeChart('NSE:TCS')];
  charts.forEach(chart => followDrawings(chart, store, () => charts));
  charts[0].draw('a');
  assert.deepEqual(charts[1].ids(), ['a']);
  assert.deepEqual(charts[2].ids(), []);
  charts[1].draw('b');
  assert.deepEqual(charts[0].ids(), ['a', 'b']);
  assert.deepEqual(ids('RELIANCE'), ['a', 'b']);
});

test('after detach nothing is saved', () => {
  const { store, ids } = memoryStore();
  const chart = fakeChart();
  const detach = followDrawings(chart, store);
  chart.draw('a');
  detach();
  chart.change('drawing:removed', []);
  assert.deepEqual(ids('RELIANCE'), ['a']);
});

const light = { background: '#f7f4ee', textColor: '#1b1a17', gridColor: '#ddd7cb', upColor: '#1d6b45', downColor: '#b42318' };
const dark = { background: '#151412', textColor: '#ece8df', gridColor: '#34312c', upColor: '#5cc493', downColor: '#f08a78' };
const chartColours = theme => JSON.stringify({ grid: theme.gridColor, up: theme.upColor, text: theme.textColor, mine: '#ff00ff' });

function memoryBacking() {
  const entries = new Map();
  return {
    get: key => entries.get(key) ?? null,
    set: (key, value) => { entries.set(key, value); },
    remove: key => { entries.delete(key); }
  };
}

test('recolouring swaps the site theme colours and keeps the reader’s own', () => {
  assert.equal(recolor(chartColours(light), light, dark), chartColours(dark));
});

test('state saved in one colour scheme is read in the other', () => {
  const backing = memoryBacking();
  let theme = light;
  const storage = themedStorage(backing, () => theme);
  storage.set('chart', chartColours(light));
  assert.equal(storage.get('chart'), chartColours(light));
  theme = dark;
  assert.equal(storage.get('chart'), chartColours(dark));
  storage.remove('chart');
  assert.equal(storage.get('chart'), null);
  assert.equal(backing.get('chart:theme'), null);
});

test('state with no theme record, or a damaged one, is read as saved', () => {
  const backing = memoryBacking();
  const storage = themedStorage(backing, () => dark);
  backing.set('chart', chartColours(light));
  assert.equal(storage.get('chart'), chartColours(light));
  backing.set('chart:theme', 'not json');
  assert.equal(storage.get('chart'), chartColours(light));
});
