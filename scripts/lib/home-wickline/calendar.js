/**
 * The homepage economic calendar, shaped from Wickline's /api/calendar: { econ: [{ t (Unix SECONDS), c (ISO2
 * country), name, period, actual, forecast, prior, tier (1-3, 3 = market-moving), tbc }] } covering about
 * yesterday to nine days ahead. Unlike Forex Factory it fills in actual prints after release. The homepage
 * keeps every Indian release plus the market-moving ones from the economies that drive Indian markets.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_MS = DAY_MS;
const LOOKAHEAD_MS = 7 * DAY_MS;
const DEFAULT_LIMIT = 40;
const TEXT_MAX = 80;
const PERIOD_MAX = 16;
const HOME_COUNTRY = 'IN';
const KEY_TIER = 3;
/** Economies whose tier-3 releases move Indian markets: US, euro area, UK, Japan, China. */
export const KEY_ECONOMIES = Object.freeze(['US', 'EU', 'GB', 'JP', 'CN']);

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const shortText = (value, max) => (typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null);
const numberOrNull = (value) => (isNumber(value) ? value : null);

function isWanted(country, tier) {
  return country === HOME_COUNTRY || (tier === KEY_TIER && KEY_ECONOMIES.includes(country));
}

function toEvent(raw, from, to) {
  if (!raw || typeof raw !== 'object' || !isNumber(raw.t)) return null;
  const time = raw.t * 1000;
  const name = shortText(raw.name, TEXT_MAX);
  const tier = [1, 2, 3].includes(raw.tier) ? raw.tier : 1;
  if (!name || time < from || time > to || !isWanted(raw.c, tier)) return null;
  return {
    time,
    country: raw.c,
    name,
    period: shortText(raw.period, PERIOD_MAX) ?? '',
    tier,
    actual: numberOrNull(raw.actual),
    forecast: numberOrNull(raw.forecast),
    prior: numberOrNull(raw.prior),
    isTimeConfirmed: raw.tbc !== true,
  };
}

/** Wanted releases as [{ time (ms), country, name, period, tier, actual, forecast, prior, isTimeConfirmed }], oldest first. */
export function shapeCalendar(json, { now, limit = DEFAULT_LIMIT }) {
  if (!json || !Array.isArray(json.econ)) return [];
  const from = now - LOOKBACK_MS;
  const to = now + LOOKAHEAD_MS;
  return json.econ
    .map((raw) => toEvent(raw, from, to))
    .filter(Boolean)
    .sort((a, b) => a.time - b.time)
    .slice(0, limit);
}
