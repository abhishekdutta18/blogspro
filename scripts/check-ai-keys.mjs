#!/usr/bin/env node
/**
 * Checks each Gemini and Groq key on its own and prints what is usable and what is left (see lib/ai-key-check.js).
 *   node scripts/check-ai-keys.mjs [--env-file=/path/to/.env]
 * Keys come from the environment, or from the named variables in --env-file; values are never printed.
 */
import fs from 'node:fs';
import { checkAllKeys, formatReport } from './lib/ai-key-check.js';

const NAMES = ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GROQ_API_KEY', 'GROQ_API_KEY_2'];
const file = process.argv.find((a) => a.startsWith('--env-file='))?.slice('--env-file='.length);
const env = { ...process.env };
if (file) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^(?:export\s+)?([A-Z_0-9]+)=(.*)$/);
    if (m && NAMES.includes(m[1])) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
const report = await checkAllKeys(env);
console.log(formatReport(report));
process.exit(report.results.some((r) => r.set && r.usable.length) ? 0 : 1);
