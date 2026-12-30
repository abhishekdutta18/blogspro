/**
 * Publishes the extended homepage markets (indices of the ten largest economies and Asia, sectors, large companies,
 * more currencies, commodities, the rest of the top-10 crypto) to one file per group under data/markets/
 * (https://blogspro.in/data/markets/indices.json, sectors.json, stocks.json, fx.json, rates.json, commodities.json, crypto.json), same row shape as
 * data/markets.json plus `fetchedAt`.
 * Usage: node scripts/publish-home-markets-extended.js [--out <directory>]   (default: data/markets)
 * Runs every 15 minutes. Only instruments whose market trades are requested (plus a catch-up for rows not
 * fetched for 20 hours), in batches; a group with nothing due is re-stamped so its file never looks dead.
 * Every six hours it also writes trends.json: each instrument's week, month, year to date and 52-week position from a
 * year of daily closes (currencies and yields left out). A failed one keeps its last entry.
 * A group whose requests all failed keeps its previous file. Exits 1 when nothing could be published.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTRADAY, fetchHistories, sessionChange } from './lib/market-edition/market-data.js';
import { computeTrend } from './lib/market-edition/market-trends.js';
import { DAILY_BARS, FIVE_DAY_BARS, HOME_INSTRUMENTS, isCurrency, sessionQuote } from './lib/market-edition/home-markets.js';
import { GROUPS, WIDER_INSTRUMENTS } from './lib/market-edition/home-universe.js';
import { selectDue } from './lib/market-edition/home-markets-schedule.js';
import { buildExtendedFile, fetchQuotesInBatches, DEFAULT_CONCURRENCY, DEFAULT_PAUSE_MS } from './lib/market-edition/home-markets-extended.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

/**
 * The session's quote, its change taken from the daily bars where Yahoo's previous close is wrong (`changeFromBars`).
 * If that request fails the quote counts as failed, so the previous row stays rather than a wrong move going out; if
 * Yahoo has no earlier session (it happens for some NSE sector indices) the price shows with its change unknown.
 */
function measuredQuote(instrument, intraday, daily, recent) {
  if (!intraday.ok) return intraday;
  const quote = sessionQuote(intraday, daily, recent);
  if (!instrument.changeFromBars) return quote;
  if (!daily?.ok) return { ok: false };
  const { prevClose, change, changePct } = sessionChange(quote, daily.bars, 1);
  return { ...quote, prevClose, change, changePct };
}

/** Fresh session quotes (Map of homepage symbol to quote) for `due`, with earlier bars for any between sessions. */
async function fetchDue(due, { fetchImpl, concurrency, pauseMs }) {
  const targets = due.map((i) => ({ symbol: i.yahoo, name: i.symbol }));
  const batch = { fetchImpl, concurrency, pauseMs, withBars: true };
  const intraday = await fetchQuotesInBatches(targets, { ...batch, query: INTRADAY });
  const idle = intraday.flatMap((q, i) => (q.ok && q.bars.length === 0 ? [i] : []));
  const fetchFor = async (indexes, query) => {
    const fetched = await fetchQuotesInBatches(indexes.map((i) => targets[i]), { ...batch, query });
    return new Map(indexes.map((i, k) => [i, fetched[k]]));
  };
  const needsDaily = due.flatMap((instrument, i) => (intraday[i].ok && (instrument.changeFromBars || (idle.includes(i) && !isCurrency(instrument.yahoo))) ? [i] : []));
  // Currencies measure from five-day intraday bars (their daily closes are wrong), the rest from daily bars.
  const dailyAt = await fetchFor(needsDaily, DAILY_BARS);
  const recentAt = await fetchFor(idle.filter((i) => isCurrency(targets[i].symbol)), FIVE_DAY_BARS);
  return new Map(due.map((instrument, i) => [instrument.symbol, measuredQuote(instrument, intraday[i], dailyAt.get(i), recentAt.get(i))]));
}

export const TRENDS_FILE = 'trends.json';
const TRENDS_EVERY_MS = 6 * 60 * 60 * 1000;
const TREND_INSTRUMENTS = [...HOME_INSTRUMENTS, ...WIDER_INSTRUMENTS].filter((i) => !isCurrency(i.yahoo) && i.style !== 'yield');

const round2 = (value) => (Number.isFinite(value) ? Math.round(value * 100) / 100 : null);

/** Writes trends.json when the last one is six hours old. Returns the fresh entry count, or null when not due. */
export async function publishTrends({ outDir, fetchImpl = fetch, now = Date.now(), concurrency = DEFAULT_CONCURRENCY }) {
  const file = path.join(outDir, TRENDS_FILE);
  const previous = readJsonFile(file);
  if (Number.isFinite(previous?.generatedAt) && now - previous.generatedAt < TRENDS_EVERY_MS) return null;
  const histories = await fetchHistories({ fetchImpl, range: '1y', concurrency, instruments: TREND_INSTRUMENTS.map((i) => ({ symbol: i.yahoo, id: i.symbol })) });
  const kept = new Map((Array.isArray(previous?.items) ? previous.items : []).map((item) => [item.symbol, item]));
  const fresh = histories.flatMap(({ id, points }) => {
    const trend = computeTrend(points);
    if (!trend) return [];
    const { range, average50, average200, ...shown } = trend; // the 52-week range and the averages' levels are only shown in the morning brief
    return [{ ...shown, symbol: id, week: round2(trend.week), month: round2(trend.month), ytd: round2(trend.ytd), fromHigh: round2(trend.fromHigh) }];
  });
  if (fresh.length === 0) return 0;
  fresh.forEach((item) => kept.set(item.symbol, item));
  writeJsonAtomically(file, { generatedAt: now, items: [...kept.values()] });
  return fresh.length;
}

/**
 * Fetches what is due and writes each group's file under `outDir`.
 * @returns {Promise<{ ok: boolean, attempted: number, fresh: number, groups: Array<{ id: string, file: string, attempted: number, fresh: number, written: boolean }> }>}
 */
export async function publishExtendedMarkets({ outDir, fetchImpl = fetch, now = Date.now(), concurrency = DEFAULT_CONCURRENCY, pauseMs = DEFAULT_PAUSE_MS }) {
  const members = GROUPS.map((group) => ({ group, instruments: WIDER_INSTRUMENTS.filter((i) => i.group === group.id) }));
  const previous = new Map(members.map(({ group }) => [group.id, readJsonFile(path.join(outDir, group.file))]));
  const due = members.flatMap(({ group, instruments }) => selectDue(instruments, previous.get(group.id), now));
  const quotes = await fetchDue(due, { fetchImpl, concurrency, pauseMs });

  const groups = members.map(({ group, instruments }) => {
    const attempted = instruments.filter((i) => quotes.has(i.symbol)).length;
    const data = buildExtendedFile(instruments, instruments.map((i) => quotes.get(i.symbol) ?? null), { previous: previous.get(group.id), now });
    const written = attempted === 0 || data.fresh > 0;
    if (written) writeJsonAtomically(path.join(outDir, group.file), data);
    return { id: group.id, file: group.file, attempted, fresh: data.fresh, written };
  });
  const attempted = groups.reduce((sum, g) => sum + g.attempted, 0);
  const fresh = groups.reduce((sum, g) => sum + g.fresh, 0);
  return { ok: attempted === 0 || fresh > 0, attempted, fresh, groups };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const outDir = outPath(process.argv, 'data/markets');
  const result = await publishExtendedMarkets({ outDir });
  const trends = await publishTrends({ outDir }).catch((error) => {
    process.stderr.write(`⚠️ [Markets+] Trends failed: ${error.message}\n`);
    return 0;
  });
  const summary = result.groups.map((g) => `${g.id} ${g.fresh}/${g.attempted}${g.written ? '' : ' kept'}`).join(', ');
  if (!result.ok) {
    process.stderr.write(`❌ [Markets+] No quotes fetched (${summary}); ${outDir} left as it was.\n`);
    process.exit(1);
  }
  process.stdout.write(`✅ [Markets+] ${result.fresh}/${result.attempted} fresh quotes (${summary}${trends === null ? '' : `, ${trends} trends`}) -> ${outDir}\n`);
}
