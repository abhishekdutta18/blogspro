#!/usr/bin/env node
// run-swarm.js — Drives a locally running Mirofish backend through one full monthly run:
// upload seed → build memory graph → create and prepare the simulation → run the swarm →
// generate the report → save report.md with the deterministic charts appended.
//
// Reads from $MIROFISH_OUT_DIR (written by collect-seed.js): seed.md, charts.json
// Writes to the same directory: report.md, run.json (ids and timings, no secrets)
//
// Env: MIROFISH_URL (default http://127.0.0.1:5001), MIROFISH_ROUNDS (default 5),
//      MIROFISH_PROFILE_PARALLEL (default 2, keeps free-tier rate limits safe), REPORT_MONTH.
import fs from 'node:fs';
import path from 'node:path';
import { chartBlocks } from './charts.js';

const ROOT = process.cwd();
const OUT_DIR = path.resolve(ROOT, process.env.MIROFISH_OUT_DIR || 'mirofish-out');
const BASE = String(process.env.MIROFISH_URL || 'http://127.0.0.1:5001').replace(/\/+$/, '');
const ROUNDS = clampInt(process.env.MIROFISH_ROUNDS, 5, 1, 40);
const PROFILE_PARALLEL = clampInt(process.env.MIROFISH_PROFILE_PARALLEL, 2, 1, 8);
const POLL_MS = 10_000;

/** Stage deadlines; together they stay well inside the workflow's timeout. */
const DEADLINES = Object.freeze({ graph: 45, prepare: 45, simulate: 120, report: 60 }); // minutes

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Calls the Mirofish API and unwraps its {success, data, error} envelope. */
async function api(method, route, body) {
  const init = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${route}`, init);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`${method} ${route}: HTTP ${res.status}, non-JSON reply`); }
  if (!res.ok || json.success === false) {
    throw new Error(`${method} ${route}: ${json.error || `HTTP ${res.status}`}`);
  }
  return json.data ?? {};
}

/**
 * Polls until `check` returns a value, or throws when the stage fails or runs past its deadline.
 * `check` returns undefined to keep waiting.
 */
async function waitFor(stage, minutes, check) {
  const deadline = Date.now() + minutes * 60_000;
  let lastNote = '';
  while (Date.now() < deadline) {
    const { done, failed, note } = await check();
    if (failed) throw new Error(`${stage} failed: ${failed}`);
    if (done !== undefined) return done;
    if (note && note !== lastNote) {
      console.log(`   ⏳ [${stage}] ${note}`);
      lastNote = note;
    }
    await sleep(POLL_MS);
  }
  throw new Error(`${stage} did not finish within ${minutes} minutes`);
}

/** Reads a Mirofish task dict into the shape waitFor expects. */
function taskState(task, pick) {
  const status = String(task?.status || '').toLowerCase();
  if (status === 'completed' || status === 'ready') return { done: pick(task) };
  if (status === 'failed') return { failed: task.error || task.message || 'unknown error' };
  const pct = task?.progress != null ? ` ${task.progress}%` : '';
  return { note: `${status || 'waiting'}${pct}${task?.message ? ` · ${task.message}` : ''}` };
}

function simulationRequirement(month) {
  return [
    `Simulate how Indian and global retail investors, traders, analysts and policy watchers react over ${month}`,
    'to the market, policy, macro and news data in the attached document.',
    'Then write a monthly market report in English for a general investing audience:',
    'what moved and why, the main policy and macro signals, how sentiment shifted during the simulation,',
    'the risks to watch next month, and where participants disagreed.',
    'Use only figures that appear in the document; do not invent numbers.',
  ].join(' ');
}

async function main() {
  const month = process.env.REPORT_MONTH || new Date().toISOString().slice(0, 7);
  const seedPath = path.join(OUT_DIR, 'seed.md');
  const chartsPath = path.join(OUT_DIR, 'charts.json');
  if (!fs.existsSync(seedPath)) throw new Error(`seed.md not found in ${OUT_DIR}; run collect-seed.js first`);
  const charts = fs.existsSync(chartsPath) ? JSON.parse(fs.readFileSync(chartsPath, 'utf8')).charts ?? [] : [];
  const run = { month, rounds: ROUNDS, started: new Date().toISOString(), stages: {} };
  const mark = (stage, extra = {}) => { run.stages[stage] = { at: new Date().toISOString(), ...extra }; };

  console.log(`🐟 [Mirofish] monthly run for ${month}, ${ROUNDS} rounds → ${BASE}`);

  // 1. Ontology from the seed document → project.
  const form = new FormData();
  form.append('files', new Blob([fs.readFileSync(seedPath)], { type: 'text/markdown' }), 'seed.md');
  form.append('simulation_requirement', simulationRequirement(month));
  form.append('project_name', `Monthly market report ${month}`);
  const { project_id: projectId } = await api('POST', '/api/graph/ontology/generate', form);
  mark('ontology', { projectId });
  console.log(`   ✓ ontology ready (project ${projectId})`);

  // 2. Memory graph.
  const { task_id: graphTask } = await api('POST', '/api/graph/build', { project_id: projectId, graph_name: `monthly-${month}` });
  const graphResult = await waitFor('graph', DEADLINES.graph, async () =>
    taskState(await api('GET', `/api/graph/task/${graphTask}`), t => t.result ?? {}));
  const graphId = graphResult.graph_id;
  mark('graph', { graphId });
  console.log(`   ✓ graph built (${graphId ?? 'id not returned'})`);

  // 3. Simulation: create, then prepare agent profiles.
  const sim = await api('POST', '/api/simulation/create', {
    project_id: projectId, ...(graphId ? { graph_id: graphId } : {}), enable_twitter: true, enable_reddit: true,
  });
  const simulationId = sim.simulation_id;
  const prep = await api('POST', '/api/simulation/prepare', {
    simulation_id: simulationId, use_llm_for_profiles: true, parallel_profile_count: PROFILE_PARALLEL,
  });
  if (prep.task_id && prep.status !== 'ready') {
    await waitFor('prepare', DEADLINES.prepare, async () =>
      taskState(await api('POST', '/api/simulation/prepare/status', { task_id: prep.task_id, simulation_id: simulationId }), () => true));
  }
  mark('prepare', { simulationId });
  console.log(`   ✓ agents prepared (simulation ${simulationId})`);

  // 4. Run the swarm.
  await api('POST', '/api/simulation/start', {
    simulation_id: simulationId, platform: 'parallel', max_rounds: ROUNDS, enable_graph_memory_update: false,
  });
  await waitFor('simulate', DEADLINES.simulate, async () => {
    const status = await api('GET', `/api/simulation/${simulationId}/run-status`);
    const state = String(status.runner_status || '').toLowerCase();
    if (state === 'completed' || state === 'stopped') return { done: true };
    if (state === 'failed') return { failed: status.error || 'runner reported failure' };
    const round = status.current_round != null ? ` round ${status.current_round}/${ROUNDS}` : '';
    return { note: `${state || 'starting'}${round}` };
  });
  mark('simulate');
  console.log('   ✓ simulation finished');

  // 5. Report.
  const gen = await api('POST', '/api/report/generate', { simulation_id: simulationId });
  let reportId = gen.report_id;
  if (gen.task_id) {
    const result = await waitFor('report', DEADLINES.report, async () =>
      taskState(await api('POST', '/api/report/generate/status', { task_id: gen.task_id, simulation_id: simulationId }), t => t.result ?? {}));
    reportId = result.report_id || reportId;
  }
  if (!reportId) throw new Error('report finished without a report id');
  const res = await fetch(`${BASE}/api/report/${reportId}/download`);
  if (!res.ok) throw new Error(`report download: HTTP ${res.status}`);
  const body = (await res.text()).trim();
  mark('report', { reportId });

  // 6. Append the deterministic charts so the report page can render them with the chart engine.
  const appendix = charts.length ? `\n\n## Charts\n\n${chartBlocks(charts)}\n` : '\n';
  fs.writeFileSync(path.join(OUT_DIR, 'report.md'), `${body}${appendix}`);
  run.finished = new Date().toISOString();
  fs.writeFileSync(path.join(OUT_DIR, 'run.json'), JSON.stringify(run, null, 2));
  console.log(`✅ [Mirofish] report.md written with ${charts.length} charts → ${OUT_DIR}`);
}

main().catch(err => {
  console.error(`❌ [Mirofish] ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
