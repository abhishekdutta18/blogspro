/**
 * Why the Nifty moved: the points each of its ten largest members added or took away, and when in the session the
 * index turned. Weights are NSE's own for the previous close (top10nifty50_DDMMYY.csv), so weight x move x previous
 * close is the member's contribution. Everything is worked out here; the writer only quotes it.
 */
import { ARCHIVE_REQUEST } from './nse-internals.js';
import { INTRADAY, fixed, parseBars } from './market-data.js';

const TIMEOUT_MS = 10_000;
const NIFTY = '^NSEI';
const NAMED_EACH_WAY = 3;
const MIN_WEIGHTED = 8; // with fewer members priced, "the largest drags" could be missing one
const MIN_BARS = 12; // an hour of 5-minute bars
const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const weightsUrl = (iso) => `https://nsearchives.nseindia.com/content/indices/top10nifty50_${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(2, 4)}.csv`;

/** [{ symbol: 'HDFCBANK.NS', weight: 11.16 }] from the archive file, or [] when it is not that file. */
export function parseWeights(text) {
  const [header = '', ...rows] = String(text || '').split(/\r?\n/);
  if (!/^SYMBOL,SECURITY,WEIGHTAGE/i.test(header.trim())) return [];
  return rows.map((row) => row.split(',')).filter((cells) => cells.length >= 3)
    .map((cells) => ({ symbol: `${cells[0].trim()}.NS`, weight: Number(cells.at(-1)) }))
    .filter((w) => w.weight > 0 && w.weight < 100);
}

async function get(fetchImpl, url, headers, read) {
  try {
    const res = await fetchImpl(url, { ...headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? await read(res) : null;
  } catch (error) {
    console.warn(`⚠️ [Edition] Index drivers: ${error.message}`);
    return null;
  }
}

/** `{ weights, bars }` for the notes below. `weightDays`: sessions to try, newest first. Never rejects. */
export async function fetchIndexDrivers({ fetchImpl = fetch, weightDays = [] } = {}) {
  const intraday = get(fetchImpl, `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(NIFTY)}?${INTRADAY}`,
    { headers: { 'User-Agent': 'Mozilla/5.0' } }, async (res) => parseBars(await res.json()));
  let weights = [];
  for (const day of weightDays) {
    weights = (await get(fetchImpl, weightsUrl(day), ARCHIVE_REQUEST, async (res) => parseWeights(await res.text()))) || [];
    if (weights.length > 0) break;
  }
  return { weights, bars: (await intraday) || [] };
}

const signedPoints = (points) => `${points > 0 ? '+' : ''}${fixed(points, 0)}`;

/** Each weighted member's index points, largest drag first; [] without the index or enough members. */
export function contributions(weights, quotes) {
  const nifty = quotes.find((q) => q.ok && q.symbol === NIFTY);
  if (!(nifty?.prevClose > 0)) return [];
  const priced = weights.flatMap(({ symbol, weight }) => {
    const quote = quotes.find((q) => q.ok && q.symbol === symbol && Number.isFinite(q.changePct));
    return quote ? [{ name: quote.name, weight, points: nifty.prevClose * (weight / 100) * (quote.changePct / 100) }] : [];
  });
  return priced.length >= MIN_WEIGHTED ? priced.sort((a, b) => a.points - b.points) : [];
}

/** "Nifty 50 points from its ten largest members (54% of the index): HDFC Bank -54, ... took away; ... added." or null. */
export function contributionNote(weights, quotes) {
  const all = contributions(weights, quotes);
  const list = (items) => items.map((c) => `${c.name} ${signedPoints(c.points)}`).join(', ');
  const visible = all.filter((c) => Math.abs(c.points) >= 0.5);
  const drags = visible.filter((c) => c.points < 0).slice(0, NAMED_EACH_WAY);
  const lifts = visible.filter((c) => c.points > 0).reverse().slice(0, NAMED_EACH_WAY);
  if (drags.length + lifts.length === 0) return null;
  const share = fixed(all.reduce((sum, c) => sum + c.weight, 0), 0);
  const net = signedPoints(all.reduce((sum, c) => sum + c.points, 0));
  return [`Nifty 50 points from its ${all.length} largest members (${share}% of the index, ${net} together):`,
    drags.length > 0 && `biggest drags ${list(drags)}`, drags.length > 0 && lifts.length > 0 && ';', lifts.length > 0 && `biggest lifts ${list(lifts)}`]
    .filter(Boolean).join(' ').replace(' ;', ';').concat('.');
}

/** When the session's high, low and last crossing of the previous close came, or null without enough bars. */
export function sessionPathNote(bars, nifty) {
  if (!nifty?.ok || !(nifty.prevClose > 0) || bars.length < MIN_BARS) return null;
  const at = (bar) => CLOCK.format(new Date(bar.t));
  const high = bars.reduce((best, bar) => (bar.high > best.high ? bar : best));
  const low = bars.reduce((best, bar) => (bar.low < best.low ? bar : best));
  const isAbove = (bar) => bar.close > nifty.prevClose;
  const lastSide = isAbove(bars.at(-1));
  const turn = bars.findLastIndex((bar) => isAbove(bar) !== lastSide) + 1;
  const crossed = turn > 0 ? `; ${lastSide ? 'above' : 'below'} the previous close since ${at(bars[turn])}` : `; ${lastSide ? 'above' : 'below'} the previous close all session`;
  return `Nifty 50 session clock (IST): high at ${at(high)}, low at ${at(low)}${crossed}.`;
}
