/**
 * FII and DII net purchases in the Indian cash market (₹ crore, provisional) for the last session. NSE publishes them
 * only through its live API, which refuses the VPS (nse-internals.js), so they are read from the headlines publishers
 * run each evening: "FIIs buy ₹4,731 crore worth of equities, DIIs sell ₹2,094 crore on December 29 - CNBC TV18".
 * The headline must state both amounts and the session's date; headlines that disagree give nothing.
 */
import { parseRss } from './news-feed.js';

const TIMEOUT_MS = 8000;
const SEARCH = 'intitle:FIIs intitle:DIIs intitle:crore when:7d';
const FEED = `https://news.google.com/rss/search?q=${encodeURIComponent(SEARCH)}&hl=en-IN&gl=IN&ceid=IN:en`;
const MONTHS = Object.freeze(['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']);
const AMOUNT = '(?:₹|Rs\\.?|INR)\\s*([\\d,]+(?:\\.\\d+)?)\\s*(?:crore|cr)\\b';
const sideOf = (who) => new RegExp(`\\b${who}s?\\b[^₹\\d]{0,40}?\\b(buy|bought|sell|sold|offload|offloaded)\\b[^₹\\d]{0,40}?${AMOUNT}`, 'i');
const SIDES = Object.freeze({ fii: sideOf('FII'), dii: sideOf('DII') });
const CRORE = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const SOCIAL = /linkedin|facebook|instagram|youtube|telegram/i; // reposts: the figure is right, the credit is not
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });

function netFrom(title, pattern) {
  const [, verb, amount] = title.match(pattern) || [];
  if (!amount) return null;
  return Number(amount.replace(/,/g, '')) * (/^b/i.test(verb) ? 1 : -1);
}

/** "December 29" or "29 December" names the session `iso` ('2026-12-29'). */
function namesDay(title, iso) {
  const [, month, day] = iso.split('-').map(Number);
  const name = MONTHS[month - 1];
  const short = name.slice(0, 3);
  return new RegExp(`\\b(?:${name}|${short})\\.?\\s+0?${day}\\b|\\b0?${day}(?:st|nd|rd|th)?\\s+(?:${name}|${short})\\b`, 'i').test(title);
}

/** `{ session, fii, dii, source }` (net ₹ crore, negative for selling) from headlines naming `session`, or null. */
export function parseCashFlows(items, session) {
  const found = items
    .filter((i) => namesDay(i.title, session) && !SOCIAL.test(i.source))
    .map((i) => ({ session, fii: netFrom(i.title, SIDES.fii), dii: netFrom(i.title, SIDES.dii), source: i.source }))
    .filter((f) => f.fii !== null && f.dii !== null);
  const agreed = found.every((f) => Math.round(f.fii) === Math.round(found[0].fii) && Math.round(f.dii) === Math.round(found[0].dii));
  return found.length > 0 && agreed ? found[0] : null;
}

/** The flows for `session` ('YYYY-MM-DD'), or null. Never rejects. */
export async function fetchCashFlows({ fetchImpl = fetch, session } = {}) {
  if (!session) return null;
  try {
    const res = await fetchImpl(FEED, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const flows = parseCashFlows(parseRss(await res.text(), 'Google News', { aggregated: true }), session);
    if (!flows) console.warn(`⚠️ [Edition] No agreed FII/DII cash figures for ${session}`);
    return flows;
  } catch (error) {
    console.warn(`⚠️ [Edition] FII/DII cash figures unavailable: ${error.message}`);
    return null;
  }
}

const amount = (net) => `net ${net < 0 ? 'sold' : 'bought'} ₹${CRORE.format(Math.abs(net))} crore`;

/** "FIIs net bought ₹4,731 crore and DIIs net sold ₹2,094 crore in cash shares on Tue 29 Dec (provisional, via CNBC TV18)." or null. */
export function cashFlowsNote(flows) {
  if (!flows) return null;
  const day = DAY.format(new Date(`${flows.session}T00:00:00Z`)).replace(',', '');
  return `FIIs ${amount(flows.fii)} and DIIs ${amount(flows.dii)} in cash shares on ${day} (provisional, via ${flows.source}).`;
}
