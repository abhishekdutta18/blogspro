/**
 * history.js — which Upstox candle route serves each chart range, and the conversion of its
 * rows ([timestamp, open, high, low, close, volume, oi]) into chart candles.
 */

const DAY_MS = 86_400_000;
/** How far back 1D looks for the latest session when today has no candles. */
const SESSION_LOOKBACK_DAYS = 10;

const SPECS = Object.freeze({
  '1D': { unit: 'minutes', interval: 5 },
  '1M': { unit: 'minutes', interval: 30, days: 30 },
  '6M': { unit: 'days', interval: 1, days: 183 },
  '1Y': { unit: 'days', interval: 1, days: 365 },
  '5Y': { unit: 'weeks', interval: 1, days: 1826 }
});

export const RANGES = Object.freeze(Object.keys(SPECS));

const finite = value => (Number.isFinite(value) ? value : null);

/** Upstox timestamps carry +05:30, so the first ten characters are the IST date. */
const istDate = row => String(row?.[0]).slice(0, 10);

const daysBefore = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);

/**
 * @param {unknown} rows Upstox candle rows in any order
 * @returns {{time: number, open: number, high: number, low: number, close: number, volume: number|null}[]} oldest first
 */
export function toCandles(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .flatMap(row => {
      if (!Array.isArray(row)) return [];
      const [stamp, open, high, low, close, volume] = row;
      const time = Date.parse(stamp);
      if (![time, open, high, low, close].every(Number.isFinite)) return [];
      return [{ time, open, high, low, close, volume: finite(volume) }];
    })
    .sort((a, b) => a.time - b.time);
}

/**
 * @param {{client: ReturnType<import('./upstox.js').createUpstoxClient>, take: () => void,
 *   key: string, range: string, today: string}} options `today` is the IST date; `take` runs before
 *   every upstream call and throws when the call is refused
 */
export async function loadCandles({ client, take, key, range, today }) {
  const { unit, interval, days } = SPECS[range];
  const historical = async span => {
    take();
    return (await client.candles(key, unit, interval, today, daysBefore(today, span))).candles;
  };
  if (range !== '1D') return toCandles(await historical(days));

  take();
  const live = toCandles((await client.intraday(key, unit, interval)).candles);
  if (live.length) return live;

  const rows = (await historical(SESSION_LOOKBACK_DAYS)) ?? [];
  const latest = rows.map(istDate).sort().at(-1);
  return toCandles(rows.filter(row => istDate(row) === latest));
}
