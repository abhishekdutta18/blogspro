/**
 * What changed since the last 08:00 brief: the house stance and a few drivers, read from that brief's saved snapshot
 * (snapshot.js). Without one, or when it is too old to be "the last brief", there is nothing to compare and no line.
 */
import { fixed } from './market-data.js';

const DRIVERS = Object.freeze([
  { symbol: '^NSEI', name: 'Nifty 50' },
  { symbol: 'USDINR=X', name: 'USD/INR' },
  { symbol: 'BZ=F', name: 'Brent' },
  { symbol: '^TNX', name: 'US 10Y', suffix: '%' },
]);
const COUNT = new Intl.NumberFormat('en-IN');
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });

const priceOf = (snapshot, symbol) => (snapshot.markets || []).flatMap((g) => g.quotes || []).find((q) => q.ok && q.symbol === symbol)?.price ?? null;
const sideOf = (net) => `net ${net < 0 ? 'short' : 'long'} ${COUNT.format(Math.abs(net))}`;

/** `{ since, lines }`, or null when there is no earlier brief or nothing comparable in it. */
export function changesSince(previous, current) {
  if (!previous?.at) return null;
  const lines = [];
  const [before, after] = [previous.board?.consensus?.stance, current.board?.consensus?.stance];
  if (before && after) lines.push(before === after ? `Stance unchanged: ${after}` : `Stance moved from ${before} to ${after}`);
  const [fiiBefore, fiiAfter] = [previous, current].map((s) => s.internals?.futures?.FII?.net);
  if (Number.isFinite(fiiBefore) && Number.isFinite(fiiAfter) && previous.internals.session !== current.internals.session) {
    lines.push(`FII index futures ${sideOf(fiiBefore)} to ${sideOf(fiiAfter)} contracts`);
  }
  for (const { symbol, name, suffix = '' } of DRIVERS) {
    const [from, to] = [priceOf(previous, symbol), priceOf(current, symbol)];
    if (from !== null && to !== null && fixed(from) !== fixed(to)) lines.push(`${name} ${fixed(from)}${suffix} to ${fixed(to)}${suffix}`);
  }
  return lines.length ? { since: DAY.format(new Date(previous.at)).replace(',', ''), lines } : null;
}

/** The changes as prompt text, or ''. */
export const changesToText = (changes) => (changes ? `Last brief: ${changes.since}.\n${changes.lines.map((l) => `- ${l}`).join('\n')}` : '');
