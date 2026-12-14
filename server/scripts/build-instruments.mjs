/**
 * build-instruments.mjs — regenerates src/market/instruments.json from Upstox's NSE file.
 * Usage: node scripts/build-instruments.mjs [path/to/NSE.json.gz]   (downloads when no path)
 */
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { selectInstruments } from '../src/market/select-instruments.js';

const SOURCE = 'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz';
const OUTPUT = new URL('../src/market/instruments.json', import.meta.url);
const ALIASES = {
  'NSE_INDEX|Nifty 50': 'NIFTY50',
  'NSE_INDEX|Nifty Bank': 'BANKNIFTY',
  'NSE_INDEX|Nifty Midcap 50': 'NIFTYMIDCAP50',
  'NSE_INDEX|Nifty IT': 'NIFTYIT'
};

async function compressed(path) {
  if (path) return readFile(path);
  const response = await fetch(SOURCE, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Instrument download failed: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const master = JSON.parse(gunzipSync(await compressed(process.argv[2])).toString('utf8'));
const instruments = selectInstruments(master, ALIASES);
// One entry per line keeps regeneration diffs readable.
await writeFile(OUTPUT, `[\n${instruments.map(i => JSON.stringify(i)).join(',\n')}\n]\n`);
console.log(`Wrote ${instruments.length} instruments.`);
