/**
 * service.js — shared, cached views over Upstox. The allowlist is split into fixed chunks of
 * 500 (Upstox's per-call maximum); a request refreshes only the chunks it touches, so the
 * upstream call rate depends on time, not on how many visitors there are.
 */
import { createCache } from './cache.js';
import { log } from '../http.js';

const CHUNK_SIZE = 500;
const QUOTE_TTL_MS = 15_000;
const STATUS_TTL_MS = 60_000;
const EXCHANGES = ['NSE', 'BSE', 'MCX'];

const finite = value => (Number.isFinite(value) ? value : null);

function toQuote(instrument, record) {
  const price = finite(record.last_price);
  const change = finite(record.net_change);
  const previous = price === null || change === null ? 0 : price - change;
  return {
    symbol: instrument.symbol,
    name: instrument.name,
    kind: instrument.kind,
    price,
    change,
    changePct: previous ? (change / previous) * 100 : null,
    open: finite(record.ohlc?.open),
    high: finite(record.ohlc?.high),
    low: finite(record.ohlc?.low),
    volume: finite(record.volume)
  };
}

function logged(what, load) {
  return async () => {
    try {
      return await load();
    } catch (error) {
      log('error', `Market ${what} refresh failed`, { detail: error.message });
      throw error;
    }
  };
}

/**
 * @param {{client: ReturnType<import('./upstox.js').createUpstoxClient>,
 *   instruments: readonly {symbol: string, key: string, name: string, kind: string}[],
 *   prioritySymbols?: readonly string[], now?: () => number}} options
 */
export function createMarketService({ client, instruments, prioritySymbols = [], now }) {
  // The symbols the pages show share the first chunk, so the common request costs one call.
  const priority = new Set(prioritySymbols);
  const ordered = [...instruments].sort((a, b) => priority.has(b.symbol) - priority.has(a.symbol));
  const chunkOf = new Map();
  const chunks = [];
  for (let start = 0; start < ordered.length; start += CHUNK_SIZE) {
    const members = ordered.slice(start, start + CHUNK_SIZE);
    members.forEach(member => chunkOf.set(member.symbol, chunks.length));
    chunks.push({ members, cache: createCache({ ttlMs: QUOTE_TTL_MS, now }) });
  }
  const statusCache = createCache({ ttlMs: STATUS_TTL_MS, now });

  const loadChunk = members => logged('quote', async () => {
    const data = await client.quotes(members.map(m => m.key));
    const records = new Map(Object.values(data).map(record => [record.instrument_token, record]));
    if (!members.some(m => records.has(m.key))) throw new Error('Upstox reply matched no instrument');
    return records;
  });

  const loadStatus = logged('status', async () => {
    const results = await Promise.allSettled(EXCHANGES.map(exchange => client.status(exchange)));
    if (results.every(r => r.status === 'rejected')) throw results[0].reason;
    return Object.fromEntries(EXCHANGES.map((exchange, i) => {
      const { status, value } = results[i];
      return [exchange, status === 'fulfilled' ? { open: value.status === 'NORMAL_OPEN', status: value.status } : null];
    }));
  });

  return {
    /** @param {typeof instruments[number][]} selected */
    async quotes(selected) {
      const ids = [...new Set(selected.map(i => chunkOf.get(i.symbol)))];
      const results = await Promise.allSettled(ids.map(id => chunks[id].cache.get(loadChunk(chunks[id].members))));
      const loaded = new Map(ids.flatMap((id, i) => (results[i].status === 'fulfilled' ? [[id, results[i].value]] : [])));
      if (!loaded.size) throw results[0].reason;

      const quotes = [];
      const missing = [];
      for (const instrument of selected) {
        const record = loaded.get(chunkOf.get(instrument.symbol))?.value.get(instrument.key);
        if (record) quotes.push(toQuote(instrument, record));
        else missing.push(instrument.symbol);
      }
      const snapshots = [...loaded.values()];
      return {
        data: { quotes, missing },
        asOf: snapshots.map(s => s.asOf).sort()[0],
        stale: loaded.size < ids.length || snapshots.some(s => s.stale)
      };
    },
    async status() {
      const { value, asOf, stale } = await statusCache.get(loadStatus);
      return { data: value, asOf, stale };
    }
  };
}
