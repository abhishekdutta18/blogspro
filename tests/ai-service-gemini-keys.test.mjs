/**
 * A second Google project's key (GEMINI_API_KEY_2) adds "-2" copies of the Gemini nodes that call with that key.
 * The retired flash-lite preview id must not be requested any more.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ResourceManager, secondGeminiNode } from '../scripts/lib/ai-service.js';

const KEY_ONE = 'AIzaSyTestFirstProjectKey0000000000000';
const KEY_TWO = 'AIzaSyTestSecondProjectKey000000000000';
const PROVIDER_ENV = /API_KEY|_KEY$|TOKEN|GH_PAT|CLOUDFLARE|SAMBANOVA|CEREBRAS|GROQ|GEMINI|VAULT|BRIDGE|OPENROUTER|HF_|SARVAM|GOOGLE_CLOUD_PROJECT|FIREBASE_PROJECT_ID|AI_DISABLED/;

const savedEnv = { ...process.env };
afterEach(() => {
  process.env = { ...savedEnv };
  ResourceManager.pool = [];
});

/** Pool node names after init with only the given provider settings. */
async function poolWith(env) {
  for (const k of Object.keys(process.env)) if (PROVIDER_ENV.test(k)) delete process.env[k];
  ResourceManager.pool = [];
  await ResourceManager.init(env, true);
  return ResourceManager.pool;
}

const geminiNames = (pool) => pool.map((n) => n.name).filter((n) => /Gemini/.test(n)).sort();

test('secondGeminiNode calls with the second key even when the caller passes the first', async () => {
  let seen;
  const node = { name: 'Gemini-3.1-Flash', tier: 1, fn: async (p, m, c) => { seen = c; return 'ok'; } };
  const copy = secondGeminiNode(node, KEY_TWO);

  assert.equal(copy.name, 'Gemini-3.1-Flash-2');
  assert.equal(copy.tier, 1);
  assert.equal(await copy.fn('hi', 'auto', { GEMINI_API_KEY: KEY_ONE, jobId: 'x' }), 'ok');
  assert.equal(seen.GEMINI_API_KEY, KEY_TWO);
  assert.equal(seen.jobId, 'x');
});

test('a second Gemini key adds -2 copies of every Gemini node', async () => {
  const pool = await poolWith({ GEMINI_API_KEY: KEY_ONE, GEMINI_API_KEY_2: KEY_TWO });
  assert.deepEqual(geminiNames(pool), [
    'Gemini-3.1-Flash', 'Gemini-3.1-Flash-2', 'Gemini-3.1-Pro', 'Gemini-3.1-Pro-2',
    'Vertex-Gemini-Flash-Fallback', 'Vertex-Gemini-Flash-Fallback-2',
    'Vertex-Gemini-Pro-Fallback', 'Vertex-Gemini-Pro-Fallback-2',
  ]);
});

test('no second Gemini key, or the same key twice, adds no -2 nodes', async () => {
  for (const env of [{ GEMINI_API_KEY: KEY_ONE }, { GEMINI_API_KEY: KEY_ONE, GEMINI_API_KEY_2: KEY_ONE }]) {
    const names = geminiNames(await poolWith(env));
    assert.equal(names.length, 4);
    assert.ok(names.every((n) => !n.endsWith('-2')));
  }
});

test('a second key alone adds nothing, since the first project is the base', async () => {
  const names = geminiNames(await poolWith({ GEMINI_API_KEY_2: KEY_TWO }));
  assert.deepEqual(names, []);
});

test('the second key is read from the environment file too, with stray whitespace', async () => {
  for (const k of Object.keys(process.env)) if (PROVIDER_ENV.test(k)) delete process.env[k];
  process.env.GEMINI_API_KEY = KEY_ONE;
  process.env.GEMINI_API_KEY_2 = `  ${KEY_TWO}  `;
  ResourceManager.pool = [];
  await ResourceManager.init({}, true);
  assert.ok(geminiNames(ResourceManager.pool).includes('Gemini-3.1-Flash-2'));
});

test('the retired flash-lite preview id is no longer requested', () => {
  const source = fs.readFileSync(new URL('../scripts/lib/ai-service.js', import.meta.url), 'utf8');
  assert.equal(source.includes('gemini-3.1-flash-lite-preview'), false);
  assert.ok(source.includes('"gemini-3.1-flash-lite"'));
  assert.ok(source.includes('gemma-4-31b-it'));
});
