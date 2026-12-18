/**
 * Publishes the base closes behind the Markets table's 1M and 1Y columns to data/markets/changes.json
 * (https://blogspro.in/data/markets/changes.json); see lib/market-edition/home-changes.js. Two years of daily closes
 * per instrument from the Yahoo chart API, fetched a few at a time. Runs once a day. An instrument whose history
 * failed keeps its previous row; exits 1 when nothing could be read.
 * Usage: node scripts/publish-home-changes.js [--out <path>]   (default: data/markets/changes.json)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchHistories } from './lib/market-edition/market-data.js';
import { HOME_INSTRUMENTS } from './lib/market-edition/home-markets.js';
import { EXTENDED_INSTRUMENTS } from './lib/market-edition/home-universe.js';
import { buildChangesFile } from './lib/market-edition/home-changes.js';
import { readJsonFile, writeJsonAtomically } from './lib/json-file.js';
import { outPath } from './publish-home-markets.js';

const HISTORY_RANGE = '2y';
const BATCH_SIZE = 6;
const PAUSE_MS = 400;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Histories for `instruments` in order, `BATCH_SIZE` requests at a time so Yahoo is not hit with sixty at once. */
async function fetchInBatches(instruments, fetchImpl, pauseMs) {
  const histories = [];
  for (let i = 0; i < instruments.length; i += BATCH_SIZE) {
    if (i > 0) await sleep(pauseMs);
    const batch = instruments.slice(i, i + BATCH_SIZE).map((inst) => ({ symbol: inst.yahoo, name: inst.symbol }));
    histories.push(...await fetchHistories({ fetchImpl, instruments: batch, range: HISTORY_RANGE }));
  }
  return histories;
}

/** Fetches, merges with the previous file and writes it. Returns { written, fresh, total, out }. */
export async function publishHomeChanges({ out, fetchImpl = fetch, now = Date.now(), pauseMs = PAUSE_MS }) {
  const instruments = [...HOME_INSTRUMENTS, ...EXTENDED_INSTRUMENTS];
  const histories = await fetchInBatches(instruments, fetchImpl, pauseMs);
  const data = buildChangesFile(instruments, histories, { previous: readJsonFile(out), now });
  if (data.fresh === 0) return { written: false, fresh: 0, total: data.items.length, out };
  writeJsonAtomically(out, data);
  return { written: true, fresh: data.fresh, total: data.items.length, out };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = await publishHomeChanges({ out: outPath(process.argv, 'data/markets/changes.json') });
  if (!result.written) {
    console.error(`❌ [Changes] No history read; ${result.out} left as it was.`);
    process.exit(1);
  }
  console.log(`✅ [Changes] ${result.fresh} fresh, ${result.total} rows -> ${result.out}`);
}
