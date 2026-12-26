/**
 * Readings for the pre-open note: what the figures say when read against each other (banks against the index,
 * volatility against direction, foreign cash flows against futures). Code computes them, so each is specific to the
 * day and follows from the data. No reading when the figures are missing
 * or the relationship is too small to mention.
 */
const COUNT = new Intl.NumberFormat('en-IN');
const DAY_MS = 86_400_000;
const GAP_PCT = 0.3; // percentage points between two groups before the difference is worth a sentence
const WIDE_PCT = 1; // between the best and worst sector
const SPLIT_PCT = 0.75; // Nasdaq against Dow Jones
const SMALL_COMMODITY_PCT = 1;
const YIELD_GAP_BP = 1;
const DELIVERY_POINTS = 1;
const LOPSIDED = 2; // advances to declines, either way
const DEFENSIVES = ['Pharma', 'FMCG'];
const CYCLICALS = ['Auto', 'Metal', 'Realty'];
const SECTORS = [...DEFENSIVES, ...CYCLICALS, 'Energy'];
const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const ORDINALS = ['', 'first', 'second', 'third'];

export const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
export const signed = (value) => `${value < 0 ? '\u2212' : '+'}${Math.abs(value).toFixed(2)}%`;
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
export const findQuote = (markets, name) => markets.flatMap((g) => g.quotes).find((q) => q.ok && q.name === name);
/** The move of `name` in percent (basis points for a yield), or null when it is unknown. */
export function moveOf(markets, name, field = 'changePct') {
  const value = findQuote(markets, name)?.[field];
  return Number.isFinite(value) ? value : null;
}

function closeReading({ markets }) {
  const nifty = moveOf(markets, 'Nifty 50');
  if (nifty === null) return [];
  const out = [];
  const bank = moveOf(markets, 'Nifty Bank');
  if (bank !== null && Math.abs(bank - nifty) >= GAP_PCT) {
    const gap = `Banks did ${bank < nifty ? 'worse' : 'better'} than the index by ${Math.abs(bank - nifty).toFixed(2)} percentage points`;
    // A fall the banks did not share came from somewhere: name the sectors that fell most.
    const falls = [...SECTORS, 'Nifty IT'].map((name) => ({ name, move: moveOf(markets, name) })).filter((s) => s.move !== null && s.move < nifty).sort((a, b) => a.move - b.move).slice(0, 2);
    out.push(bank > nifty && nifty < 0 && falls.length ? `${gap}, with larger falls in ${list(falls.map((s) => `${s.name} (${signed(s.move)})`))}.` : `${gap}, and they are its heaviest weight.`);
  }
  const vix = moveOf(markets, 'India VIX');
  if (vix && nifty) {
    if (nifty < 0) out.push(vix < 0 ? 'Volatility eased as the index fell, so option buyers did not pay up for protection.' : 'Volatility rose as the index fell, so demand for protection grew.');
    else out.push(vix < 0 ? 'Volatility eased as the index rose, so protection became cheaper.' : 'Volatility rose along with the index, so protection became dearer even with the gain.');
  }
  return out;
}

function sectorReading({ markets }) {
  const group = (names) => names.map((name) => ({ name, move: moveOf(markets, name) })).filter((s) => s.move !== null);
  const [safe, cyclical] = [group(DEFENSIVES), group(CYCLICALS)];
  if (!safe.length || cyclical.length < 2) return [];
  const [a, b] = [mean(safe.map((s) => s.move)), mean(cyclical.map((s) => s.move))];
  const names = [`Defensives (${list(safe.map((s) => s.name))})`, `cyclicals (${list(cyclical.map((s) => s.name))})`];
  const ranked = [...safe, ...cyclical].sort((x, z) => z.move - x.move);
  const [top, bottom] = [ranked[0], ranked.at(-1)];
  if (Math.abs(a - b) < GAP_PCT && top.move - bottom.move >= WIDE_PCT) {
    return [`Defensive and cyclical sectors averaged about the same, so this was not a rotation between them; the differences were sector by sector, from ${top.name} (${signed(top.move)}) to ${bottom.name} (${signed(bottom.move)}).`];
  }
  if (Math.abs(a - b) < GAP_PCT) return [`${names[0]} and ${names[1]} moved by similar amounts, so this was a market-wide move rather than a rotation between sectors.`];
  return [`${names[0]} ${a > b ? 'held up better than' : 'lagged'} ${names[1]}: an average of ${signed(a)} against ${signed(b)}.`];
}

function flowReading({ markets, internals, fpi }) {
  const out = [];
  const equity = fpi?.equity?.net;
  const fii = internals?.futures?.FII;
  if (equity && fii?.net) {
    const side = fii.net < 0 ? 'short' : 'long';
    const grew = fii.change ? Math.sign(fii.change) === Math.sign(fii.net) : null;
    const change = grew === null ? '' : `, a ${side} they ${grew ? 'added to' : 'cut'} by ${COUNT.format(Math.abs(fii.change))} contracts`;
    const agree = Math.sign(equity) === Math.sign(fii.net);
    const did = equity < 0 ? 'sold' : 'bought';
    out.push(agree ? `Foreign investors ${did} shares and are also net ${side} index futures${change}.`
      : `Foreign investors ${did} shares while net ${side} index futures, so the two positions partly offset each other${change}.`);
  }
  if (!equity && fii?.net && fii.change) {
    out.push(`Foreign investors ${Math.sign(fii.change) === Math.sign(fii.net) ? 'added to' : 'cut'} their net ${fii.net < 0 ? 'short' : 'long'} in index futures by ${COUNT.format(Math.abs(fii.change))} contracts.`);
  }
  const { advances, declines } = internals?.breadth ?? {};
  const nifty = moveOf(markets, 'Nifty 50');
  if (advances > 0 && declines / advances >= LOPSIDED && nifty !== null && nifty > -1) {
    out.push(`With ${(declines / advances).toFixed(1)} stocks falling for each one that rose, the damage was wider than the index shows.`);
  } else if (declines > 0 && advances / declines >= LOPSIDED && nifty !== null && nifty < 1) {
    out.push(`With ${(advances / declines).toFixed(1)} stocks rising for each one that fell, the gain was wider than the index shows.`);
  }
  const { pct, previousPct } = internals?.delivery ?? {};
  if (Number.isFinite(pct) && Number.isFinite(previousPct) && Math.abs(pct - previousPct) >= DELIVERY_POINTS) {
    out.push(pct < previousPct ? 'A smaller share of trades ended in delivery, so more of the turnover was intraday trading.'
      : 'A larger share of trades ended in delivery, so more of the turnover was investors changing their holdings.');
  }
  return out;
}

function usReading({ markets }) {
  const [nasdaq, dow] = [moveOf(markets, 'Nasdaq'), moveOf(markets, 'Dow Jones')];
  if (nasdaq === null || dow === null) return [];
  if (Math.abs(nasdaq - dow) >= SPLIT_PCT) {
    return [`The gap between the Nasdaq and the Dow Jones makes this a technology ${nasdaq < dow ? 'sell-off rather than a market-wide one' : 'rally rather than a market-wide one'}; its direct link to India is Nifty IT.`];
  }
  if (nasdaq && Math.sign(nasdaq) === Math.sign(dow)) {
    const it = moveOf(markets, 'Nifty IT');
    if (it && Math.sign(it) !== Math.sign(nasdaq)) return [`Nifty IT had moved the other way (${signed(it)}) in its last session, so IT is where the US lead gets its first test in India.`];
    return [`Technology and the older industrial names both ${nasdaq > 0 ? 'gained' : 'lost'}, so the lead applies to the whole market rather than to IT alone.`];
  }
  return [];
}

function overseasReading({ markets }) {
  const asia = ['Nikkei 225', 'Hang Seng'].map((name) => ({ name, move: moveOf(markets, name) })).filter((s) => s.move);
  if (asia.length < 2) return [];
  const [up, down] = [asia.filter((s) => s.move > 0), asia.filter((s) => s.move < 0)];
  if (up.length && down.length) return [`Tokyo and Hong Kong disagree: the ${up[0].name} gained while the ${down[0].name} lost, so Asia gives India no single lead.`];
  const nifty = moveOf(markets, 'Nifty 50');
  const sameDay = [findQuote(markets, 'Nifty 50'), ...asia.map((s) => findQuote(markets, s.name))]
    .every((quote, _, all) => quote?.asOf && Math.floor(quote.asOf / DAY_MS) === Math.floor(all[0].asOf / DAY_MS));
  const contrast = sameDay && nifty && (nifty < 0) === Boolean(up.length) ? `, the opposite of the Nifty 50 on the same day${up.length ? ', so the weakness was particular to India' : ', so the strength was particular to India'}` : '';
  return [`Tokyo and Hong Kong are both ${up.length ? 'up' : 'down'}${contrast}.`];
}

function ratesReading({ markets }) {
  const [us, india] = [moveOf(markets, 'US 10Y', 'changeBp'), moveOf(markets, 'India 10Y', 'changeBp')];
  if (us === null || india === null) return [];
  const out = [];
  const gap = india - us;
  if (Math.abs(gap) >= YIELD_GAP_BP) {
    out.push(`India's yield gap over the US ${gap > 0 ? 'widened' : 'narrowed'} by ${Math.abs(gap).toFixed(1)} basis points, which makes Indian bonds ${gap > 0 ? 'more' : 'less'} attractive to foreign buyers before currency costs.`);
  }
  if (Math.abs(india) >= YIELD_GAP_BP) out.push(`${india > 0 ? 'Higher' : 'Lower'} domestic yields ${india > 0 ? 'cut' : 'raise'} the value of the government bonds banks hold.`);
  return out.length ? out : ['Neither yield moved enough to change borrowing costs or the value of the bonds banks hold.'];
}

function commodityReading({ markets }) {
  const [oil, gold] = [moveOf(markets, 'Brent crude'), moveOf(markets, 'Gold')];
  const known = [oil, gold].filter((v) => v !== null);
  if (!known.length) return [];
  if (known.every((v) => Math.abs(v) < SMALL_COMMODITY_PCT)) return [`${known.length === 2 ? 'Both moves are' : 'The move is'} too small to change India's import bill or the earnings of companies that depend on it.`];
  const out = [];
  if (oil !== null && Math.abs(oil) >= SMALL_COMMODITY_PCT) {
    out.push(oil < 0 ? 'Cheaper crude helps fuel retailers and refiners, airlines, paint and tyre makers, and hurts oil producers.'
      : 'Dearer crude helps oil producers, and hurts fuel retailers and refiners, airlines, paint and tyre makers.');
  }
  if (gold !== null && Math.abs(gold) >= SMALL_COMMODITY_PCT) {
    out.push(gold < 0 ? 'Cheaper gold trims the import bill and lowers the value of the collateral gold lenders hold.' : 'Dearer gold adds to the import bill and raises the value of the collateral gold lenders hold.');
  }
  return out;
}

const dayOf = (date) => new Date(`${date}T00:00:00Z`);
const isWeekend = (ms) => [0, 6].includes(new Date(ms).getUTCDay());

/** The unbroken run of days without NSE trading around `holiday`, as [first, last] in ms. */
function breakAround(holiday, holidays) {
  const closed = (ms) => isWeekend(ms) || holidays.includes(new Date(ms).toISOString().slice(0, 10));
  let first = dayOf(holiday).getTime();
  let last = first;
  while (closed(first - DAY_MS)) first -= DAY_MS;
  while (closed(last + DAY_MS)) last += DAY_MS;
  return [first, last];
}

function dueReading({ events }) {
  const holidays = events.filter((e) => e.kind === 'holiday').map((e) => e.date);
  if (!holidays.length) return [];
  const [first, last] = breakAround(holidays[0], holidays);
  const days = Math.round((last - first) / DAY_MS) + 1;
  if (days < 2 || !NUMBER_WORDS[days]) return [];
  const out = [`The holiday makes ${NUMBER_WORDS[days]} days without trading, so positions held into it carry whatever overseas markets do meanwhile.`];
  const expiry = events.find((e) => e.kind === 'expiry' && dayOf(e.date).getTime() > last);
  if (expiry) {
    let session = 0;
    for (let ms = last + DAY_MS; ms <= dayOf(expiry.date).getTime(); ms += DAY_MS) if (!isWeekend(ms) && !holidays.includes(new Date(ms).toISOString().slice(0, 10))) session += 1;
    if (ORDINALS[session]) out.push(`The expiry falls on the ${ORDINALS[session]} session after the break, which leaves little time to roll positions.`);
  }
  return out;
}

const READINGS = Object.freeze({ close: closeReading, sectors: sectorReading, flows: flowReading, due: dueReading, us: usReading, overseas: overseasReading, rates: ratesReading, commodities: commodityReading });

/** The reading for one block, or '' when its figures support none. */
export const readingFor = (key, data) => (READINGS[key]?.(data) ?? []).join(' ');
