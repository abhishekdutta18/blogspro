/**
 * The factual sentences of the pre-open note, written by code from the fetched data: levels, moves, breadth, flows
 * and dates. The model never writes these.
 */
import { marketStatus } from './market-data.js';
import { dayLabel } from './exchange-calendar.js';
import { eventWhen } from './event-calendar.js';
import { readingFor } from './preopen-readings.js';

const LEVEL = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const COUNT = new Intl.NumberFormat('en-IN');
const DAY_IN_STATUS = /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]{2}\b/;
// A change that prints as zero is called unchanged.
const ZERO_PCT = 0.005;
const ZERO_BP = 0.05;
const NAMED_AS = Object.freeze({ 'Nifty 50': 'the Nifty 50', Sensex: 'the Sensex', 'Nifty Bank': 'the Nifty Bank', Nasdaq: 'the Nasdaq', 'Dow Jones': 'the Dow Jones', 'S&P 500': 'the S&P 500', 'FTSE 100': 'the FTSE 100', 'Nikkei 225': 'the Nikkei 225', 'Hang Seng': 'the Hang Seng', Gold: 'gold', 'US 10Y': 'the US 10-year yield', 'India 10Y': "India's 10-year yield" });
const UNITS = Object.freeze({ 'Brent crude': (v) => `$${v} a barrel`, Gold: (v) => `$${v} an ounce` });

const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** "live" for a quote trading now, else the session it belongs to ('' when the data does not say). */
function when(quote, now) {
  const status = quote.status || marketStatus(quote, now);
  if (status === 'live') return 'live';
  return DAY_IN_STATUS.exec(status)?.[0] ?? '';
}

/** "fell 0.65% to 25,562.55" (closed) or "is down 0.65% at …" (live); no direction when the change is unknown. */
function movePhrase(quote, live, { level = true } = {}) {
  const isYield = quote.kind === 'yield';
  const change = isYield ? quote.changeBp : quote.changePct;
  const value = isYield ? `${quote.price.toFixed(2)}%` : (UNITS[quote.name] ?? ((v) => v))(LEVEL.format(quote.price));
  if (change === null || change === undefined) return `${live ? 'is' : 'stood'} at ${value}`;
  if (Math.abs(change) < (isYield ? ZERO_BP : ZERO_PCT)) return `${live ? 'is' : 'was'} unchanged${level ? ` at ${value}` : ''}`;
  const size = isYield ? `${Math.abs(change).toFixed(1)} basis points` : `${Math.abs(change).toFixed(2)}%`;
  const up = change > 0;
  if (live) return `is ${up ? 'up' : 'down'} ${size}${level ? ` at ${value}` : ''}`;
  return `${up ? 'rose' : 'fell'} ${size}${level ? ` to ${value}` : ''}`;
}

/** One sentence per session among `quotes`, so a figure is never dated to another market's day. */
export function quoteSentences(quotes, now, options) {
  const bySession = new Map();
  for (const quote of quotes) {
    const key = when(quote, now);
    bySession.set(key, [...(bySession.get(key) ?? []), quote]);
  }
  return [...bySession].map(([session, group]) => {
    const moves = list(group.map((q) => `${NAMED_AS[q.name] ?? q.name} ${movePhrase(q, session === 'live', options)}`));
    if (session === 'live') return `In live trading, ${moves}.`;
    return session ? `On ${session}, ${moves}.` : `${capital(moves)}.`;
  }).join(' ');
}

const quotesOf = (markets, id) => markets.find((g) => g.id === id)?.quotes.filter((q) => q.ok) ?? [];
const named = (markets, names) => names.flatMap((name) => markets.flatMap((g) => g.quotes).filter((q) => q.ok && q.name === name));

function sectorSentences(quotes, now) {
  if (!quotes.length) return '';
  const read = quotes.filter((q) => Number.isFinite(q.changePct));
  if (!read.length) return 'The data feed has no NSE sector moves for the last session yet.';
  const up = read.filter((q) => q.changePct >= ZERO_PCT).length;
  const down = read.filter((q) => q.changePct <= -ZERO_PCT).length;
  const tally = `Of the ${read.length} NSE sector indices with a reading, ${up} rose and ${down} fell. `;
  return `${tally}${quoteSentences(read, now, { level: false })}`;
}

const rupees = (value) => `₹${LEVEL.format(Math.abs(value))} crore`;
const traded = (value) => `${value < 0 ? 'net sellers' : 'net buyers'} of ${rupees(value)}`;
const position = (net) => `net ${net < 0 ? 'short' : 'long'} ${COUNT.format(Math.abs(net))} contracts`;

function internalsSentences(internals) {
  if (!internals) return '';
  const { breadth, delivery, futures, pcr, previousSession } = internals;
  const out = [];
  if (breadth) out.push(`NSE breadth on ${dayLabel(internals.session)} was ${COUNT.format(breadth.advances)} advances to ${COUNT.format(breadth.declines)} declines.`);
  if (Number.isFinite(delivery?.pct)) {
    const before = Number.isFinite(delivery.previousPct) && previousSession ? `, against ${delivery.previousPct.toFixed(2)}% on ${dayLabel(previousSession)}` : '';
    out.push(`Delivery was ${delivery.pct.toFixed(2)}% of traded value${before}.`);
  }
  const held = ['FII', 'DII'].filter((who) => Number.isFinite(futures?.[who]?.net)).map((who) => `${who}s were ${position(futures[who].net)}`);
  if (held.length) out.push(`In index futures, ${list(held)}.`);
  if (Number.isFinite(pcr?.near)) out.push(`The Nifty put-call ratio for the ${dayLabel(pcr.expiry)} expiry was ${pcr.near.toFixed(2)}.`);
  return out.join(' ');
}

function flowSentences(fpi) {
  if (!fpi) return '';
  const debt = fpi.debt ? ` and ${traded(fpi.debt.net)} of debt` : '';
  return `NSDL's report of ${dayLabel(fpi.reportingDate)} shows foreign portfolio investors as ${traded(fpi.equity.net)} of equity${debt}; across all investment they were ${traded(fpi.total.net)}.`;
}

function dueSentence(events, now) {
  if (!events.length) return '';
  return `On the calendar: ${events.slice(0, 3).map((e) => `${e.event} (${eventWhen(e, now)})`).join('; ')}.`;
}

// Each block is one paragraph: `section` places it on the page.
const BLOCKS = Object.freeze([
  { key: 'close', section: 'india', facts: ({ markets, now }) => quoteSentences(quotesOf(markets, 'india'), now) },
  { key: 'sectors', section: 'india', facts: ({ markets, now }) => sectorSentences(quotesOf(markets, 'sectors'), now) },
  { key: 'flows', section: 'india', facts: ({ internals, fpi }) => [internalsSentences(internals), flowSentences(fpi)].filter(Boolean).join(' ') },
  { key: 'due', section: 'india', facts: ({ events, now }) => dueSentence(events, now) },
  { key: 'us', section: 'global', facts: ({ markets, now }) => quoteSentences(named(markets, ['S&P 500', 'Nasdaq', 'Dow Jones']), now) },
  { key: 'overseas', section: 'global', facts: ({ markets, now }) => quoteSentences(named(markets, ['FTSE 100', 'Nikkei 225', 'Hang Seng']), now) },
  {
    key: 'rates', section: 'macro',
    facts: ({ markets, now }) => {
      const spread = markets.flatMap((g) => g.notes ?? []).find((n) => n.startsWith('India 10Y minus US 10Y'));
      const gap = spread ? `The India-US 10-year spread is ${spread.split(': ')[1].replace(' bp', ' basis points').replace('+', '')}.` : '';
      return [quoteSentences(named(markets, ['USD/INR', 'US 10Y', 'India 10Y']), now), gap].filter(Boolean).join(' ');
    },
  },
  { key: 'commodities', section: 'macro', facts: ({ markets, now }) => quoteSentences(named(markets, ['Brent crude', 'Gold']), now) },
]);

/** The blocks that have something to say: `[{ key, section, facts, reading }]`, `reading` '' when there is none. */
export function factBlocks(data) {
  return BLOCKS.map(({ key, section, facts }) => ({ key, section, facts: facts(data), reading: readingFor(key, data) })).filter((b) => b.facts);
}

/** The lede under the title, or '' without an Indian close. */
export function factSummary({ markets, now }) {
  return quoteSentences(named(markets, ['Nifty 50', 'S&P 500']), now);
}
