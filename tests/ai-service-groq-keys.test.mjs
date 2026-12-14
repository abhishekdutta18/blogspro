/**
 * A second Groq organization's key (GROQ_API_KEY_2) adds copies of the Groq nodes that call with that key and count
 * against that organization's quota, so the fleet keeps Groq capacity when the first organization is rate-limited.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ResourceManager, secondGroqNode } from '../scripts/lib/ai-service.js';

const KEY_ONE = 'gsk_test_first_org_key';
const KEY_TWO = 'gsk_test_second_org_key';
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

test('secondGroqNode calls with the second key even when the caller passes the first', async () => {
  let seen;
  const node = { name: 'Groq-Qwen', quota: 'groq:qwen/qwen3.8-27b', maxOutputTokens: 1000, tier: 1, fn: async (p, m, c) => { seen = c; return 'ok'; } };
  const copy = secondGroqNode(node, KEY_TWO);

  assert.equal(copy.name, 'Groq-Qwen-2');
  assert.equal(copy.quota, 'groq-2:qwen/qwen3.8-27b');
  assert.equal(copy.maxOutputTokens, 1000);
  assert.equal(copy.tier, 1);
  assert.equal(await copy.fn('hi', 'auto', { GROQ_API_KEY: KEY_ONE, jobId: 'x' }), 'ok');
  assert.equal(seen.GROQ_API_KEY, KEY_TWO);
  assert.equal(seen.jobId, 'x');
});

test('a second Groq key adds -2 copies of the Groq nodes with their own quotas', async () => {
  const pool = await poolWith({ GROQ_API_KEY: KEY_ONE, GROQ_API_KEY_2: KEY_TWO });
  const names = pool.map((n) => n.name);
  assert.deepEqual(names.filter((n) => /^Groq/.test(n)).sort(), ['Groq', 'Groq-2', 'Groq-Qwen', 'Groq-Qwen-2']);
  const quota = (name) => pool.find((n) => n.name === name).quota;
  assert.notEqual(quota('Groq'), quota('Groq-2'));
  assert.notEqual(quota('Groq-Qwen'), quota('Groq-Qwen-2'));
});

test('no second Groq key, or the same key twice, adds no -2 nodes', async () => {
  for (const env of [{ GROQ_API_KEY: KEY_ONE }, { GROQ_API_KEY: KEY_ONE, GROQ_API_KEY_2: KEY_ONE }]) {
    const names = (await poolWith(env)).map((n) => n.name);
    assert.deepEqual(names.filter((n) => /^Groq/.test(n)).sort(), ['Groq', 'Groq-Qwen']);
  }
});

test('the second key is read from the environment file too', async () => {
  for (const k of Object.keys(process.env)) if (PROVIDER_ENV.test(k)) delete process.env[k];
  process.env.GROQ_API_KEY = KEY_ONE;
  process.env.GROQ_API_KEY_2 = `  ${KEY_TWO}  `;
  ResourceManager.pool = [];
  await ResourceManager.init({}, true);
  assert.ok(ResourceManager.pool.some((n) => n.name === 'Groq-2'));
});
