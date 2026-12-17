/**
 * Morning starter roundup — the global table at the top of the report: for each instrument its level and its
 * change over one day, one month and one year, computed here from daily closes and never written by the model.
 * Equities, currencies and commodities change in %, a yield in basis points. A change the history does not reach
 * back far enough for is null; an instrument with fewer than two closes is left out, and so is a group left empty.
 * UK and Japan 10-year yields are not here: no free quote source is wired up for them.
 */

import { withLatestClose } from './market-data.js';

const row = (id, symbol, name, group, kind = 'pct') => Object.freeze({ id, symbol, name, group, kind });

export const ROUNDUP_GROUPS = Object.freeze([
  Object.freeze({ id: 'equities', title: 'Equities' }),
  Object.freeze({ id: 'yields', title: '10-year yield' }),
  Object.freeze({ id: 'currencies', title: 'Currencies' }),
  Object.freeze({ id: 'commodities', title: 'Commodities' }),
]);

/** Instruments in reading order; `symbol` is the Yahoo chart symbol. */
export const ROUNDUP_INSTRUMENTS = Object.freeze([
  row('dow', '^DJI', 'Dow Jones', 'equities'),
  row('sp500', '^GSPC', 'S&P 500', 'equities'),
  row('nasdaq', '^IXIC', 'Nasdaq', 'equities'),
  row('ftse', '^FTSE', 'FTSE 100', 'equities'),
  row('nikkei', '^N225', 'Nikkei 225', 'equities'),
  row('hangseng', '^HSI', 'Hang Seng', 'equities'),
  row('nifty', '^NSEI', 'Nifty 50', 'equities'),
  row('sensex', '^BSESN', 'Sensex', 'equities'),
  row('us10y', '^TNX', 'US 10-year', 'yields', 'yield'),
  row('dxy', 'DX-Y.NYB', 'Dollar index', 'currencies'),
  row('eurusd', 'EURUSD=X', 'EUR/USD', 'currencies'),
  row('gbpusd', 'GBPUSD=X', 'GBP/USD', 'currencies'),
  row('usdjpy', 'JPY=X', 'USD/JPY', 'currencies'),
  row('usdinr', 'USDINR=X', 'USD/INR', 'currencies'),
  row('brent', 'BZ=F', 'Brent crude', 'commodities'),
  row('gold', 'GC=F', 'Gold', 'commodities'),
  row('copper', 'HG=F', 'Copper', 'commodities'),
]);

const DAY_MS = 86_400_000;
const GAP_TOLERANCE_DAYS = 7; // a reference close further back than this from its date is not that date's close
const BASIS_POINTS = 100;
const MIN_POINTS = 2;

/** The close on or just before `time`, or null when the history starts later or has a gap there. */
function closeAt(points, time) {
  const hit = [...points].reverse().find((p) => p.t <= time);
  return hit && time - hit.t <= GAP_TOLERANCE_DAYS * DAY_MS ? hit.close : null;
}

function monthsBack(time, months) {
  const date = new Date(time);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.getTime();
}

function change(kind, last, before) {
  if (before === null) return null;
  return kind === 'yield' ? (last - before) * BASIS_POINTS : ((last / before) - 1) * 100;
}

function toRow(instrument, points) {
  const last = points[points.length - 1];
  const previous = points[points.length - 2];
  const at = (time) => change(instrument.kind, last.close, closeAt(points, time));
  return {
    id: instrument.id,
    name: instrument.name,
    kind: instrument.kind,
    level: last.close,
    day: change(instrument.kind, last.close, previous.close),
    month: at(monthsBack(last.t, 1)),
    year: at(monthsBack(last.t, 12)),
  };
}

/**
 * The roundup groups from histories ([{ symbol, points: [{ t, close }] }]); `quotes` (symbol → live quote) brings
 * each series up to the latest session. Returns [{ id, title, rows }] for the groups that have rows.
 */
export function buildRoundup(histories, quotes = new Map()) {
  const bySymbol = new Map((histories || []).map((h) => [h.symbol, withLatestClose(h.points, quotes.get(h.symbol))]));
  return ROUNDUP_GROUPS.map((group) => ({
    id: group.id,
    title: group.title,
    rows: ROUNDUP_INSTRUMENTS
      .filter((i) => i.group === group.id && (bySymbol.get(i.symbol)?.length ?? 0) >= MIN_POINTS)
      .map((i) => toRow(i, bySymbol.get(i.symbol))),
  })).filter((group) => group.rows.length > 0);
}
