/**
 * Checks that a downloaded ledger (https://blogspro.in/data/forecast-ledger.jsonl) has not been edited,
 * reordered or had records removed from the middle, and prints its fingerprint to compare with the one on
 * the scorecard page. Usage: node scripts/verify-forecast-ledger.js <file>. Exits 1 when the check fails.
 */
import fs from 'node:fs';
import { readChain } from './lib/home-forecasts/ledger.js';

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('Usage: node scripts/verify-forecast-ledger.js <ledger.jsonl>');
  process.exit(1);
}
try {
  const { records, head } = readChain(file);
  console.log(`OK: ${records.length} records, fingerprint ${head}`);
} catch (error) {
  console.error(`FAILED: ${error.message}`);
  process.exit(1);
}
