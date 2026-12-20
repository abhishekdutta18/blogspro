import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildVersionInfo, writeVersionFile } from '../scripts/deploy/write-version.mjs';
import { EXIT_CHALLENGED, exitCodeFor, fetchLiveCommit, waitForCommit } from '../scripts/deploy/verify-live.mjs';

const SHA = 'e04b63629e04b63629e04b63629e04b63629abcd';
const OLD_SHA = '8b5f2df9a8b5f2df9a8b5f2df9a8b5f2df9a1234';

const jsonResponse = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
// Cloudflare's bot challenge: a 403 whose cf-mitigated header says "challenge".
const challengeResponse = () => ({
  ok: false, status: 403, headers: { get: (name) => (name === 'cf-mitigated' ? 'challenge' : null) },
  json: async () => { throw new Error('html'); },
});

test('buildVersionInfo rejects anything that is not a full commit SHA', () => {
  assert.throws(() => buildVersionInfo('main'), /40-character/);
  assert.throws(() => buildVersionInfo(undefined), /40-character/);
  assert.deepEqual(buildVersionInfo(SHA, new Date('2026-12-17T01:00:00Z')), { commit: SHA, builtAt: '2026-12-17T01:00:00.000Z' });
});

test('writeVersionFile writes version.json into the build directory', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'version-'));
  const { file } = await writeVersionFile(path.join(dir, 'dist'), SHA);
  const written = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(written.commit, SHA);
  assert.equal(path.basename(file), 'version.json');
});

test('fetchLiveCommit sends a cache-busting query and accepts the matching commit', async () => {
  let requested;
  const fetchImpl = async (url) => { requested = url; return jsonResponse({ commit: SHA, builtAt: 'x' }); };
  const result = await fetchLiveCommit('https://blogspro.in/', SHA, { fetchImpl, now: () => 1234 });
  assert.equal(result.ok, true);
  assert.equal(requested, `https://blogspro.in/version.json?v=${SHA.slice(0, 12)}.1234`);
});

test('fetchLiveCommit reports a stale commit, a missing file and a network error', async () => {
  const stale = await fetchLiveCommit('https://x', SHA, { fetchImpl: async () => jsonResponse({ commit: OLD_SHA }) });
  assert.equal(stale.ok, false);
  assert.match(stale.reason, new RegExp(`serving ${OLD_SHA}`));

  const missing = await fetchLiveCommit('https://x', SHA, { fetchImpl: async () => jsonResponse({}, 404) });
  assert.deepEqual(missing, { ok: false, reason: 'HTTP 404' });

  const html = await fetchLiveCommit('https://x', SHA, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad'); } }) });
  assert.equal(html.reason, 'response is not JSON');

  const down = await fetchLiveCommit('https://x', SHA, { fetchImpl: async () => { throw new Error('ECONNRESET'); } });
  assert.match(down.reason, /ECONNRESET/);
});

test('waitForCommit keeps polling until the new commit appears', async () => {
  const answers = [jsonResponse({}, 404), jsonResponse({ commit: OLD_SHA }), jsonResponse({ commit: SHA })];
  const sleeps = [];
  const result = await waitForCommit({
    baseUrl: 'https://x', commit: SHA, attempts: 5, intervalMs: 7,
    fetchImpl: async () => answers.shift(), sleep: async (ms) => sleeps.push(ms), log: () => {},
  });
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 3);
  assert.deepEqual(sleeps, [7, 7]);
});

test('waitForCommit fails after the last attempt when the site never serves the commit', async () => {
  const result = await waitForCommit({
    baseUrl: 'https://x', commit: SHA, attempts: 3, intervalMs: 0,
    fetchImpl: async () => jsonResponse({ commit: OLD_SHA }), sleep: async () => {}, log: () => {},
  });
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 3);
  assert.match(result.reason, /expected e04b63629/);
});

test('fetchLiveCommit marks a Cloudflare challenge apart from other refusals', async () => {
  const challenged = await fetchLiveCommit('https://x', SHA, { fetchImpl: async () => challengeResponse() });
  assert.deepEqual(challenged, { ok: false, challenged: true, reason: 'HTTP 403 (Cloudflare challenge)' });

  const plain403 = await fetchLiveCommit('https://x', SHA, {
    fetchImpl: async () => ({ ok: false, status: 403, headers: { get: () => null }, json: async () => ({}) }),
  });
  assert.deepEqual(plain403, { ok: false, reason: 'HTTP 403' });
});

test('waitForCommit gives up early when Cloudflare keeps challenging the runner', async () => {
  const result = await waitForCommit({
    baseUrl: 'https://x', commit: SHA, attempts: 30, intervalMs: 0,
    fetchImpl: async () => challengeResponse(), sleep: async () => {}, log: () => {},
  });
  assert.equal(result.ok, false);
  assert.equal(result.challenged, true);
  assert.equal(result.attempts, 3);
});

test('waitForCommit keeps polling when a challenge clears', async () => {
  const answers = [challengeResponse(), challengeResponse(), jsonResponse({ commit: OLD_SHA }), challengeResponse(), jsonResponse({ commit: SHA })];
  const result = await waitForCommit({
    baseUrl: 'https://x', commit: SHA, attempts: 10, intervalMs: 0,
    fetchImpl: async () => answers.shift(), sleep: async () => {}, log: () => {},
  });
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 5);
});

test('exitCodeFor tells the workflow a challenge apart from a real failure', () => {
  assert.equal(exitCodeFor({ ok: true }), 0);
  assert.equal(exitCodeFor({ ok: false, challenged: true }), EXIT_CHALLENGED);
  assert.equal(exitCodeFor({ ok: false, reason: 'HTTP 502' }), 1);
  assert.notEqual(EXIT_CHALLENGED, 1);
});
