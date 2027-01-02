/**
 * Publishes central-bank balance sheets, broad money and India's foreign portfolio flows to data/money.json
 * (https://blogspro.in/data/money.json):
 *   { generatedAt,
 *     series: { <FRED id>: { id, country, label, unit, frequency, kind, latest, yearOnYear, points: [[date, value]] } },
 *     india:  { m3, reserves, source, note },        m3 / reserves are null when RBI could not be read
 *     flows:  { india: { source, latest, history: [{ date, equityNetUsdMn, debtNetUsdMn, totalNetUsdMn }] } } }
 * Sources: FRED keyless CSV (US, euro area, Japan), NSDL's daily FPI monitor, and an RBI Weekly Statistical Supplement
 * extract when `rbiUrl` is given. Each part keeps its last good copy when its source fails.
 * Usage: node scripts/publish-home-money.js [--out <path>]   (default: data/money.json; RBI_WSS_URL names the extract)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FRED_CSV, FRED_SERIES, parseFredCsv, yearOnYear } from './lib/home-money/fred.js';
import { parseRbiWss } from './lib/home-money/rbi-wss.js';
import { fetchFpiFlows } from './lib/market-edition/fpi-flows.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

export const USER_AGENT = 'BlogsProData/1.0 (+https://blogspro.in/)';
export const FLOW_HISTORY_DAYS = 800;
const SERIES_YEARS = 12;
const TIMEOUT_MS = 20_000;
const INDIA_NOTE = 'India M3 needs an RBI Weekly Statistical Supplement extract; none could be read, so no figure is shown.';

async function getText(fetchImpl, url) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res?.ok) throw new Error(`HTTP ${res?.status ?? 'no response'}`);
  return res.text();
}

async function loadSeries(spec, fetchImpl, now) {
  try {
    const all = parseFredCsv(await getText(fetchImpl, FRED_CSV(spec.id)));
    const since = new Date(now).toISOString().slice(0, 10).replace(/^\d{4}/, (y) => String(Number(y) - SERIES_YEARS));
    const points = all.filter((p) => p.date >= since);
    if (points.length === 0) throw new Error('no usable observations');
    const { id, country, label, unit, frequency, kind } = spec;
    return { id, country, label, unit, frequency, kind, latest: points.at(-1), yearOnYear: yearOnYear(all), points: points.map((p) => [p.date, p.value]) };
  } catch (error) {
    console.warn(`⚠️ [Money] FRED ${spec.id}: ${error.message}`);
    return null;
  }
}

async function loadIndia(rbiUrl, fetchImpl) {
  if (!rbiUrl) return null;
  try {
    const wss = parseRbiWss(await getText(fetchImpl, rbiUrl));
    if (!wss) throw new Error('page held no money-stock table');
    const { m3 } = wss.moneyStock;
    return {
      m3: { asOn: wss.moneyStock.asOn, publishedOn: wss.publishedOn, outstandingCr: m3.outstandingCr, yearOnYearPct: m3.yearOnYear.pct, yearOnYearAmountCr: m3.yearOnYear.amountCr },
      reserves: wss.reserves ? { asOn: wss.reserves.asOn, totalCr: wss.reserves.total.cr, totalUsdMn: wss.reserves.total.usdMn, goldUsdMn: wss.reserves.gold?.usdMn ?? null } : null,
    };
  } catch (error) {
    console.warn(`⚠️ [Money] RBI extract: ${error.message}`);
    return null;
  }
}

const flowDay = (fpi) => ({ date: fpi.reportingDate, equityNetUsdMn: fpi.equity.netUsd, debtNetUsdMn: fpi.debt.netUsd, totalNetUsdMn: fpi.total.netUsd });

/** Previous days plus the new one, one per date (newest copy wins), oldest first, capped. */
export function mergeFlowHistory(previous = [], day = null) {
  const byDate = new Map(previous.map((d) => [d.date, d]));
  if (day) byDate.set(day.date, day);
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-FLOW_HISTORY_DAYS);
}

/** Reads every source and merges with the previous file. Returns { written, fresh, out }. Sources are read one at a time. */
export async function publishHomeMoney({ out, fetchImpl = fetch, now = Date.now(), rbiUrl = null }) {
  const previous = readJsonFile(out);
  const fresh = [];
  const series = { ...(previous?.series ?? {}) };
  for (const spec of FRED_SERIES) {
    const loaded = await loadSeries(spec, fetchImpl, now);
    if (loaded) {
      series[spec.id] = loaded;
      fresh.push(spec.id);
    }
  }
  const fpi = await fetchFpiFlows({ fetchImpl });
  if (fpi) fresh.push('nsdl');
  const rbi = await loadIndia(rbiUrl, fetchImpl);
  if (rbi) fresh.push('rbi');
  if (fresh.length === 0) return { written: false, fresh, out };

  const india = rbi ?? previous?.india ?? { m3: null, reserves: null };
  writeJsonAtomically(out, {
    generatedAt: now,
    series,
    india: { m3: india.m3 ?? null, reserves: india.reserves ?? null, source: india.m3 ? 'rbi-wss' : null, note: india.m3 ? null : INDIA_NOTE },
    flows: {
      india: {
        source: 'nsdl',
        latest: fpi ? flowDay(fpi) : previous?.flows?.india?.latest ?? null,
        history: mergeFlowHistory(previous?.flows?.india?.history, fpi ? flowDay(fpi) : null),
      },
    },
  });
  return { written: true, fresh, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeMoney({ out: outPath(process.argv, 'data/money.json'), rbiUrl: process.env.RBI_WSS_URL || null });
  if (!result.written) {
    console.error(`❌ [Money] no source answered; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Money] refreshed ${result.fresh.join(' + ')} -> ${result.out}`);
}
