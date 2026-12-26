/**
 * The view half of the pre-open note, worked out from the figures: the evidence for and against the market, what
 * would change it, what to check in the first hour with the level to check it against, and why each due event
 * matters. Written by code so that every line is specific to the day and none states a cause the data lacks.
 */
import { findQuote, moveOf, signed, list } from './preopen-readings.js';
import { dayLabel } from './exchange-calendar.js';

const LEVEL = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const COUNT = new Intl.NumberFormat('en-IN');
const INDEX_PCT = 0.3; // an index move worth counting as evidence
const OIL_PCT = 1;
const BREADTH_RATIO = 1.3;
const RELATIVE_PCT = 0.3; // a sector's gap to the index before it leads or lags
const EXPIRY_DAYS = 5;
const DAY_MS = 86_400_000;
const NEGATIVE = new Set(['bearish', 'cautious']);
const POSITIVE = new Set(['bullish', 'constructive']);

/** Each item: `side` (+1 supports the market, -1 weighs on it), `text`, and `flip`, what would reverse it. */
function evidence({ markets, internals, fpi }) {
  const items = [];
  const add = (side, text, flip) => items.push({ side, text, flip });
  const { advances, declines } = internals?.breadth ?? {};
  if (advances > 0 && declines / advances >= BREADTH_RATIO) add(-1, `${(declines / advances).toFixed(1)} stocks fell for each one that rose`, 'more stocks rise than fall');
  else if (declines > 0 && advances / declines >= BREADTH_RATIO) add(1, `${(advances / declines).toFixed(1)} stocks rose for each one that fell`, 'more stocks fall than rise');
  const equity = fpi?.equity?.net;
  if (equity) add(Math.sign(equity), `foreign investors were net ${equity < 0 ? 'sellers' : 'buyers'} of shares`, `foreign investors turn net ${equity < 0 ? 'buyers' : 'sellers'} of shares`);
  const fii = internals?.futures?.FII?.net;
  if (fii) add(Math.sign(fii), `foreign investors are net ${fii < 0 ? 'short' : 'long'} index futures`, `foreign investors cut their index futures ${fii < 0 ? 'short' : 'long'} position`);
  const us = moveOf(markets, 'S&P 500');
  if (us !== null && Math.abs(us) >= INDEX_PCT) add(Math.sign(us), `the S&P 500 closed ${us > 0 ? 'higher' : 'lower'}`, `US index futures turn ${us > 0 ? 'lower' : 'higher'}`);
  const asia = ['Nikkei 225', 'Hang Seng'].map((name) => moveOf(markets, name));
  if (asia.every((v) => v !== null && v > 0) || asia.every((v) => v !== null && v < 0)) add(Math.sign(asia[0]), `Tokyo and Hong Kong are both ${asia[0] > 0 ? 'up' : 'down'}`, `Tokyo and Hong Kong turn ${asia[0] > 0 ? 'lower' : 'higher'}`);
  const oil = moveOf(markets, 'Brent crude');
  if (oil !== null && Math.abs(oil) >= OIL_PCT) add(-Math.sign(oil), `crude is ${oil > 0 ? 'dearer' : 'cheaper'}`, `crude gives back its ${oil > 0 ? 'rise' : 'fall'}`);
  return items;
}

const side = (items, sign) => items.filter((i) => i.side === sign);

function thesisFrom(items) {
  const [against, support] = [side(items, -1), side(items, 1)];
  return [
    against.length ? `Against the market: ${list(against.map((i) => i.text))}.` : 'None of the measures tracked here is against the market.',
    support.length ? `In its favour: ${list(support.map((i) => i.text))}.` : 'None of the measures tracked here is in its favour.',
  ];
}

function risksFrom(items, stance) {
  const better = side(items, -1).slice(0, 2).map((i) => i.flip);
  const worse = side(items, 1).slice(0, 2).map((i) => i.flip);
  const up = NEGATIVE.has(stance) ? 'A less cautious view' : 'A more positive view';
  const down = POSITIVE.has(stance) ? 'A less positive view' : 'A more cautious view';
  return [
    better.length ? `${up} would need to see ${list(better)}.` : '',
    worse.length ? `${down} would follow if ${list(worse)}.` : '',
  ].filter(Boolean);
}

function watchFrom({ markets, internals, events, now }) {
  const out = [];
  const nifty = findQuote(markets, 'Nifty 50');
  const lead = moveOf(markets, 'S&P 500');
  if (nifty) {
    const level = `Nifty 50 against its last close of ${LEVEL.format(nifty.price)}`;
    if (lead === null || Math.abs(lead) < INDEX_PCT) out.push(`${level}: with little lead from the US, which side of it the index holds in the first hour is the market's own verdict.`);
    else if (lead > 0) out.push(`${level}: the US lead points up, so an open that slips back below it would mean domestic selling is stronger than that lead.`);
    else out.push(`${level}: the US lead points down, so holding above it would mean domestic buying is stronger than that lead.`);
  }
  const [it, nasdaq] = [findQuote(markets, 'Nifty IT'), findQuote(markets, 'Nasdaq')];
  if (it && Number.isFinite(nasdaq?.changePct) && nasdaq.changePct && nasdaq.asOf > it.asOf) {
    const up = nasdaq.changePct > 0;
    out.push(`Nifty IT against ${LEVEL.format(it.price)}: the Nasdaq moved ${signed(nasdaq.changePct)} after India closed. If IT does not ${up ? 'rise' : 'fall'} with it, the ${up ? 'weakness' : 'strength'} is particular to Indian IT.`);
  }
  const { advances, declines } = internals?.breadth ?? {};
  if (advances > 0 && declines > 0) {
    const weak = declines > advances;
    out.push(`Rising against falling stocks: ${COUNT.format(advances)} to ${COUNT.format(declines)} last session. ${weak ? 'More rising than falling in the first hour would show the selling has not carried over.' : 'More falling than rising in the first hour would show the buying has not carried over.'}`);
  }
  const fii = internals?.futures?.FII?.net;
  const expiry = (events ?? []).find((e) => e.kind === 'expiry' && /monthly/i.test(e.event) && e.at - now >= 0 && e.at - now <= EXPIRY_DAYS * DAY_MS);
  if (fii && expiry) {
    out.push(`Foreign investors' index futures, net ${fii < 0 ? 'short' : 'long'} ${COUNT.format(Math.abs(fii))} contracts: the part in the expiring month has to be closed or rolled by ${dayLabel(expiry.date)}, and closing it means ${fii < 0 ? 'buying' : 'selling'}.`);
  }
  return out;
}

const WHY = Object.freeze({
  expiry: 'Open contracts must be closed, rolled or settled, so index moves near the close can come from positions rather than news.',
  holiday: 'No trading or closing of positions in India while overseas markets that are open keep moving.',
  rbi: 'The policy rate sets lenders\u2019 funding cost, so banks, property and car makers react first.',
  fomc: 'US rates move the dollar and the yield gap that foreign buyers of Indian bonds are paid.',
});
const BLS_WHY = 'It shifts expectations for US rates, which reach India through the dollar and foreign flows.';

/** `[{ id, why }]` for the events a reason is known for. */
export const calendarReasons = (events) => events
  .map((e) => ({ id: e.id, why: WHY[e.kind] ?? (e.kind === 'bls' ? BLS_WHY : '') })).filter((r) => r.why);

/** How a sector did against the index: `{ gap, text }`, or null when either move is unknown. */
export function sectorAgainstIndex(markets, name) {
  const [sector, nifty] = [moveOf(markets, name), moveOf(markets, 'Nifty 50')];
  if (sector === null || nifty === null) return null;
  const gap = sector - nifty;
  const size = `${Math.abs(gap).toFixed(2)} percentage points`;
  const text = Math.abs(gap) < RELATIVE_PCT ? `Moved ${signed(sector)}, in line with the Nifty 50 (${signed(nifty)}).`
    : `Moved ${signed(sector)}, ${size} ${gap > 0 ? 'better' : 'worse'} than the Nifty 50 (${signed(nifty)}).`;
  return { gap, text };
}

/** Whether a call goes against how the sector did relative to the index. */
export const contradictsMove = (call, gap) => (call === 'overweight' && gap <= -RELATIVE_PCT) || (call === 'underweight' && gap >= RELATIVE_PCT);

const way = (move) => (Math.abs(move) < INDEX_PCT ? 'little changed' : move > 0 ? 'higher' : 'lower');

/** "Nifty 50 down 0.96% at its last close; US higher, Asia mixed", from whichever moves are known. */
export function titleFrom({ markets }) {
  const nifty = moveOf(markets, 'Nifty 50');
  if (nifty === null) return '';
  const us = moveOf(markets, 'S&P 500');
  const asia = ['Nikkei 225', 'Hang Seng'].map((name) => moveOf(markets, name));
  const asiaWay = asia.includes(null) ? null : new Set(asia.map(way)).size === 1 ? way(asia[0]) : 'mixed';
  const abroad = [us === null ? '' : `US ${way(us)}`, asiaWay ? `Asia ${asiaWay}` : ''].filter(Boolean);
  const [a, b] = [us === null ? null : way(us), asiaWay];
  const overseas = a && a === b ? `US and Asia ${a}` : abroad.join(', ');
  const india = Math.abs(nifty) < 0.005 ? 'Nifty 50 unchanged' : `Nifty 50 ${nifty > 0 ? 'up' : 'down'} ${Math.abs(nifty).toFixed(2)}%`;
  return `${india} at its last close${overseas ? `; ${overseas}` : ''}`;
}

/** `{ thesis, risks, watch }`, each a list of finished sentences. */
export function viewFromData(data, stance = null) {
  const items = evidence(data);
  return { thesis: items.length ? thesisFrom(items) : [], risks: risksFrom(items, stance), watch: watchFrom(data) };
}
