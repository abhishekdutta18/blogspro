/**
 * Publishes the homepage market figures to data/markets.json (no AI; one intraday request per instrument, plus
 * a daily-bars or five-day request for any instrument between sessions).
 * Usage: node scripts/publish-home-markets.js [--out <path>]   (default: data/markets.json under the cwd)
 * Runs on a timer on the AI VPS, which then copies the file to the web server.
 * The write is atomic, so the web server never serves half a file, and a fetch where every quote failed
 * leaves the previous file untouched. Exits 1 when nothing could be published.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchQuotes, INTRADAY } from './lib/market-edition/market-data.js';
import { HOME_INSTRUMENTS, DAILY_BARS, FIVE_DAY_BARS, latestSessionBars, buildHomeMarkets, sessionQuote, isCurrency } from './lib/market-edition/home-markets.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';

/** Fetches, merges with the previous file and writes it. Returns { written, fresh, total, out }. */
export async function publishHomeMarkets({ out, fetchImpl = fetch, now = Date.now() }) {
  const yahooInstruments = HOME_INSTRUMENTS.map((i) => ({ symbol: i.yahoo, name: i.symbol }));
  const intraday = await fetchQuotes(yahooInstruments, { fetchImpl, query: INTRADAY, withBars: true });
  // Daily bars only for instruments between sessions (no intraday bars), e.g. futures at the weekend.
  // Currencies are left out: their sessions come from the five-day bars fetched below.
  const idle = intraday.flatMap((q, i) => (q.ok && q.bars.length === 0 && !isCurrency(q.symbol) ? [i] : []));
  const daily = await fetchQuotes(idle.map((i) => yahooInstruments[i]), { fetchImpl, query: DAILY_BARS, withBars: true });
  const dailyAt = new Map(idle.map((i, k) => [i, daily[k]]));
  // Too few bars to draw (FX just after the day rolls): chart the latest session of the past five days instead,
  // and give currencies with none their previous close from the same bars.
  const thin = intraday.flatMap((q, i) => (q.ok && q.bars.length < 2 ? [i] : []));
  const recent = await fetchQuotes(thin.map((i) => yahooInstruments[i]), { fetchImpl, query: FIVE_DAY_BARS, withBars: true });
  const recentAt = new Map(thin.map((i, k) => [i, recent[k]]));
  const quotes = intraday.map((q, i) => {
    if (!q.ok) return q;
    const fiveDay = recentAt.get(i);
    const points = latestSessionBars(fiveDay?.ok ? fiveDay.bars : []);
    const session = sessionQuote(q, dailyAt.get(i), fiveDay);
    return points.length ? { ...session, points } : session;
  });
  const data = buildHomeMarkets(HOME_INSTRUMENTS, quotes, { previous: readJsonFile(out), now });
  if (data.fresh === 0) return { written: false, fresh: 0, total: data.items.length, out };
  writeJsonAtomically(out, data);
  return { written: true, fresh: data.fresh, total: data.items.length, out };
}

/** The --out argument resolved against the cwd, or `fallback`. */
export function outPath(argv, fallback) {
  const at = argv.indexOf('--out');
  return path.resolve(process.cwd(), at > -1 && argv[at + 1] ? argv[at + 1] : fallback);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeMarkets({ out: outPath(process.argv, 'data/markets.json') });
  if (!result.written) {
    console.error(`❌ [Markets] No quotes fetched; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Markets] ${result.fresh}/${HOME_INSTRUMENTS.length} fresh quotes, ${result.total} rows -> ${result.out}`);
}
