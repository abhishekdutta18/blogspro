#!/usr/bin/env node
// Fails unless the public site serves version.json for the commit that was just deployed.
// The request carries a unique query string so neither Cloudflare nor a browser cache can answer for the origin.
// Usage: node scripts/deploy/verify-live.mjs --base https://blogspro.in --commit <sha> [--attempts 30] [--interval 10]
import { fileURLToPath } from 'node:url';

const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_ATTEMPTS = 30;
const DEFAULT_INTERVAL_SECONDS = 10;

export async function fetchLiveCommit(baseUrl, expected, { fetchImpl = fetch, now = Date.now } = {}) {
  const url = `${baseUrl.replace(/\/+$/, '')}/version.json?v=${expected.slice(0, 12)}.${now()}`;
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { 'cache-control': 'no-cache' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return { ok: false, reason: `request failed: ${error.message}` };
  }
  if (!response.ok) return { ok: false, reason: `HTTP ${response.status}` };
  let body;
  try {
    body = await response.json();
  } catch {
    return { ok: false, reason: 'response is not JSON' };
  }
  if (body?.commit !== expected) {
    return { ok: false, reason: `serving ${body?.commit ?? 'no commit'}, expected ${expected}`, seen: body?.commit };
  }
  return { ok: true, seen: body.commit, builtAt: body.builtAt };
}

export async function waitForCommit({
  baseUrl,
  commit,
  attempts = DEFAULT_ATTEMPTS,
  intervalMs = DEFAULT_INTERVAL_SECONDS * 1000,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = console.log,
}) {
  let last = { ok: false, reason: 'no attempt made' };
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    last = await fetchLiveCommit(baseUrl, commit, { fetchImpl });
    log(`attempt ${attempt}/${attempts}: ${last.ok ? `serving ${last.seen}` : last.reason}`);
    if (last.ok) return { ...last, attempts: attempt };
    if (attempt < attempts) await sleep(intervalMs);
  }
  return { ...last, attempts };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
  return args;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.base || !args.commit) {
    console.error('usage: verify-live.mjs --base <url> --commit <sha> [--attempts N] [--interval seconds]');
    process.exit(64);
  }
  const result = await waitForCommit({
    baseUrl: args.base,
    commit: args.commit,
    attempts: Number(args.attempts ?? DEFAULT_ATTEMPTS),
    intervalMs: Number(args.interval ?? DEFAULT_INTERVAL_SECONDS) * 1000,
  });
  if (!result.ok) {
    console.error(`::error::${args.base} is not serving commit ${args.commit} after ${result.attempts} attempts (${result.reason}). The deploy reached the pulse VPS but not the public site.`);
    process.exit(1);
  }
}
