/**
 * What the chart page remembers in the browser: guarded storage, and drawings kept per symbol.
 * A chart is expected to run with `drawings: { clearOnSymbolChange: true }`, so it holds one
 * symbol's drawings at a time.
 */

const DRAWINGS_KEY = 'blogspro-drawings:';
const SAVE_EVENTS = ['drawing:created', 'drawing:edited', 'drawing:removed', 'drawing:history'];

export const plainSymbol = (symbol) => String(symbol ?? '').split(':').pop();

/**
 * Vela's storage contract over `localStorage`, never throwing.
 * @param {Storage|(() => Storage)|undefined} backing a getter, because reading `localStorage`
 *   itself throws when the browser blocks it
 * @param {(...args: unknown[]) => void} [warn] called once, on the first failure
 */
export function createStorage(backing, warn = console.warn) {
  let warned = false;
  const attempt = (use) => {
    try {
      return use(typeof backing === 'function' ? backing() : backing);
    } catch (error) {
      if (!warned) warn('[stock] storage:', error.message);
      warned = true;
      return null;
    }
  };
  return {
    get: (key) => attempt((store) => store.getItem(key)),
    set: (key, value) => { attempt((store) => store.setItem(key, value)); },
    remove: (key) => { attempt((store) => store.removeItem(key)); },
  };
}

function parseDrawings(text) {
  try {
    const doc = JSON.parse(text);
    return doc?.version === 1 && Array.isArray(doc.drawings) ? doc : null;
  } catch {
    return null; // the caller reports damaged text
  }
}

/**
 * @param {ReturnType<typeof createStorage>} storage
 * @param {(...args: unknown[]) => void} [warn] called once per symbol whose saved text is damaged
 */
export function createDrawingStore(storage, warn = console.warn) {
  const damaged = new Set();
  return {
    load(symbol) {
      const text = storage.get(DRAWINGS_KEY + symbol);
      if (text === null) return null;
      const doc = parseDrawings(text);
      if (!doc && !damaged.has(symbol)) {
        damaged.add(symbol);
        warn('[stock] saved drawings are damaged:', symbol);
      }
      return doc;
    },
    save(symbol, doc) {
      storage.set(DRAWINGS_KEY + symbol, JSON.stringify(doc));
    },
  };
}

/**
 * Keeps a chart's drawings filed under the symbol they were drawn on.
 * @param {object} chart a Vela chart
 * @param {ReturnType<typeof createDrawingStore>} store
 * @param {() => object[]} [peers] every chart on the page; those on the same symbol get each save
 * @returns {() => void} stops following
 */
export function followDrawings(chart, store, peers = () => []) {
  const requested = () => plainSymbol(chart.market.symbol);
  let symbol = requested(); // whose drawings the chart holds
  let dropped = false; // the chart discarded them for a switch that has not landed yet

  function save() {
    // `market.symbol` names the requested market at once, so a mismatch means a switch is loading.
    if (dropped || requested() !== symbol) return;
    const doc = chart.drawings.toJSON();
    store.save(symbol, doc);
    peers().filter((peer) => peer !== chart && plainSymbol(peer.market.symbol) === symbol)
      .forEach((peer) => peer.drawings.fromJSON(doc));
  }

  /** Puts the saved drawings of `next` on the chart, with `added` ones that are not among them. */
  function restore(next, added) {
    const saved = store.load(next)?.drawings ?? [];
    const ids = new Set(saved.map(({ id }) => id));
    const extra = added.filter(({ id }) => !ids.has(id));
    symbol = next;
    dropped = false;
    chart.drawings.fromJSON({ version: 1, drawings: [...saved, ...extra] });
    if (extra.length) save();
  }

  const offs = [
    ...SAVE_EVENTS.map((event) => chart.on(event, save)),
    chart.on('drawing:replaced', ({ cause }) => { if (cause === 'symbol') dropped = true; }),
    chart.on('market:changed', () => {
      const next = requested();
      // What is on the chart now was drawn while the new symbol was loading.
      if (dropped || next !== symbol) restore(next, chart.drawings.toJSON().drawings);
    }),
  ];
  restore(symbol, []);

  return () => offs.forEach((off) => off());
}
