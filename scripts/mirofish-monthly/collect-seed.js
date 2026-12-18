#!/usr/bin/env node
// collect-seed.js — Gathers one month of input for the Mirofish swarm from every data source
// BlogsPro calls, and builds the report's charts from real market data.
//
// Writes to $MIROFISH_OUT_DIR (default ./mirofish-out):
//   seed.md       — the document uploaded to Mirofish (one section per source)
//   charts.json   — chart payloads in the BlogsPro chart engine schema
//   sources.json  — which sources answered, failed, or were skipped
//
// Usage: node scripts/mirofish-monthly/collect-seed.js
// No secrets are needed: every source here is public. A failing source is recorded and skipped,
// never retried forever; the run only fails when no source at all answers.
import fs from 'node:fs';
import path from 'node:path';
import * as fetchers from '../lib/data-fetchers.js';
import { buildMonthlyCharts } from './charts.js';

const ROOT = process.cwd();
const OUT_DIR = path.resolve(ROOT, process.env.MIROFISH_OUT_DIR || 'mirofish-out');
const HISTORY_FILE = path.join(ROOT, 'knowledge', 'market_history.json');
const API_BASE = String(process.env.BLOGSPRO_API_URL || 'https://blogspro.in').replace(/\/+$/, '');
const SOURCE_TIMEOUT_MS = 45_000;
const MAX_SECTION_CHARS = 6_000;

/** Every external data source the BlogsPro pipeline calls, by fetcher name. */
const FETCHERS = Object.freeze([
  ['Economic calendar', 'fetchEconomicCalendar'],
  ['Multi-asset prices (TradingView)', 'fetchMultiAssetData'],
  ['Market sentiment (Fear & Greed)', 'fetchSentimentData'],
  ['Global and Indian news', 'fetchUniversalNews'],
  ['Policy pulse', 'fetchPolicyPulse'],
  ['RBI releases', 'fetchRBIData'],
  ['SEBI releases', 'fetchSEBIData'],
  ['CCIL money markets', 'fetchCCILData'],
  ['World Bank macro indicators', 'fetchMacroPulse'],
  ['Central banks (Fed, ECB, BoE)', 'fetchCentralBankPulse'],
  ['Mutual funds', 'fetchMFData'],
  ['Private equity and venture capital', 'fetchPEVCData'],
  ['Insurance', 'fetchInsuranceData'],
  ['GIFT City', 'fetchGIFTCityData'],
  ['Global markets (Yahoo Finance)', 'fetchAllFinancialMarkets'],
  ['Indian equities engine', 'fetchStockEngine'],
  ['Currencies engine', 'fetchCurrencyEngine'],
  ['Derivatives and India VIX', 'fetchDerivativesData'],
  ['FII and DII flows (NSE)', 'fetchFIIDIIFlows'],
]);

/** BlogsPro's own public API endpoints (no token needed). */
const OWN_API = Object.freeze([
  ['BlogsPro market quotes', '/api/market/quotes'],
  ['BlogsPro market status', '/api/market/status'],
  ['BlogsPro published articles', '/api/public/data/articles?limit=30'],
  ['BlogsPro pulse briefings', '/api/public/data/pulse_briefings?limit=30'],
]);

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Plain text for the seed document; long payloads are cut so one source cannot crowd the rest. */
function toText(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 1);
  if (!text) return '';
  return text.length > MAX_SECTION_CHARS ? `${text.slice(0, MAX_SECTION_CHARS)}\n…(truncated)` : text;
}

function isEmpty(value) {
  if (value == null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

async function runFetcher([name, fn]) {
  if (typeof fetchers[fn] !== 'function') return { name, status: 'skipped', reason: `${fn} not exported` };
  try {
    const value = await withTimeout(Promise.resolve(fetchers[fn]()), SOURCE_TIMEOUT_MS, name);
    if (isEmpty(value)) return { name, status: 'empty' };
    return { name, status: 'ok', value };
  } catch (err) {
    return { name, status: 'failed', reason: err instanceof Error ? err.message : String(err) };
  }
}

async function runOwnApi([name, route]) {
  try {
    const res = await withTimeout(fetch(`${API_BASE}${route}`, { headers: { Accept: 'application/json' } }), SOURCE_TIMEOUT_MS, name);
    if (!res.ok) return { name, status: 'failed', reason: `HTTP ${res.status}` };
    const body = await res.json();
    const value = body?.data ?? body;
    if (isEmpty(value)) return { name, status: 'empty' };
    return { name, status: 'ok', value };
  } catch (err) {
    return { name, status: 'failed', reason: err instanceof Error ? err.message : String(err) };
  }
}

function readHistory() {
  try {
    return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
  } catch (err) {
    console.warn(`⚠️ [MirofishSeed] market history unreadable: ${err.message}`);
    return {};
  }
}

function buildSeed({ month, results, charts }) {
  const lines = [
    `# Monthly market input, ${month}`,
    '',
    'This document collects one month of data from public market, policy and news sources.',
    'Each section below is the raw output of one source. Sections marked unavailable could not be read this run.',
    '',
  ];
  for (const r of results) {
    lines.push(`## ${r.name}`, '');
    lines.push(r.status === 'ok' ? toText(r.value) : `Unavailable this run (${r.reason || r.status}).`, '');
  }
  if (charts.length > 0) {
    lines.push('## Month-over-month market moves (computed from daily closes)', '');
    for (const c of charts) lines.push(`### ${c.title}`, '', toText(c.data ?? c.datasets ?? { value: c.value }), '');
  }
  return lines.join('\n');
}

async function main() {
  const month = process.env.REPORT_MONTH || new Date().toISOString().slice(0, 7);
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const results = await Promise.all([...FETCHERS.map(runFetcher), ...OWN_API.map(runOwnApi)]);
  const sentiment = results.find(r => r.name.startsWith('Market sentiment'))?.value ?? null;
  const charts = buildMonthlyCharts({ history: readHistory(), sentiment });

  const ok = results.filter(r => r.status === 'ok').length;
  fs.writeFileSync(path.join(OUT_DIR, 'seed.md'), buildSeed({ month, results, charts }));
  fs.writeFileSync(path.join(OUT_DIR, 'charts.json'), JSON.stringify({ month, charts }, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'sources.json'), JSON.stringify(
    results.map(({ name, status, reason }) => ({ name, status, ...(reason ? { reason } : {}) })), null, 2));

  console.log(`📥 [MirofishSeed] ${ok}/${results.length} sources answered; ${charts.length} charts built → ${OUT_DIR}`);
  for (const r of results.filter(x => x.status !== 'ok')) console.log(`   ↳ ${r.name}: ${r.status}${r.reason ? ` (${r.reason})` : ''}`);
  if (ok === 0) {
    console.error('❌ [MirofishSeed] No source answered; stopping before the swarm runs.');
    process.exitCode = 1;
  }
}

main().then(() => {
  // Some fetchers keep sockets or timers alive; the seed is written, so exit explicitly.
  process.exit(process.exitCode ?? 0);
}).catch(err => {
  console.error('❌ [MirofishSeed]', err);
  process.exit(1);
});
