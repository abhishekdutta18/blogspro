import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGemini, checkGroq, checkAllKeys, collectKeys, fingerprint, formatReport } from '../scripts/lib/ai-key-check.js';

const reply = (status, headers = {}, body = {}) => ({ status, headers: new Headers(headers), json: async () => body });
const MODELS = { data: [{ id: 'whisper-large-v3' }, { id: 'llama-3.3-70b-versatile' }] };
/** Groq's two endpoints: the model list, then the chat call (answered by `chat`). */
const groq = (chat, models = reply(200, {}, MODELS)) => async (url) => (url.endsWith('/models') ? models : chat);

test('Groq: the remaining tokens and requests are read from the reply headers', async () => {
  const r = await checkGroq('k', { fetchImpl: groq(reply(200, { 'x-ratelimit-remaining-tokens': '5800', 'x-ratelimit-limit-tokens': '6000', 'x-ratelimit-remaining-requests': '29', 'x-ratelimit-limit-requests': '30' })) });
  assert.deepEqual(r.usable, ['llama-3.3-70b-versatile']);
  assert.equal(r.remaining.tokens, 5800);
  assert.equal(r.remaining.requestsLimit, 30);
});

test('Groq: a rejected key is reported as rejected with no usable model', async () => {
  const r = await checkGroq('k', { fetchImpl: groq(null, reply(401)) });
  assert.deepEqual(r.usable, []);
  assert.equal(r.rows[0].verdict, 'key rejected');
});

test('Gemini: each model is probed on its own and only models that answer are usable', async () => {
  const status = { a: 200, b: 429, c: 503 };
  const r = await checkGemini('k', { models: ['a', 'b', 'c'], fetchImpl: async (url) => reply(status[url.match(/models\/(\w+):/)[1]]) });
  assert.deepEqual(r.usable, ['a']);
  assert.deepEqual(r.rows.map((x) => x.verdict), ['ok', 'out of quota', 'busy']);
  assert.equal(r.remaining, null);
});

test('a network failure is reported as unreachable, not thrown', async () => {
  const r = await checkGroq('k', { fetchImpl: async () => { throw new Error('offline'); } });
  assert.match(r.rows[0].verdict, /unreachable/);
});

test('both keys of each provider are checked separately, a missing key is reported, and a shared key is flagged', async () => {
  const env = { GEMINI_API_KEY: 'same', GEMINI_API_KEY_2: 'same', GROQ_API_KEY: 'g1' };
  const report = await checkAllKeys(env, { models: ['m'], fetchImpl: async () => reply(200) });
  assert.equal(report.results.length, 4);
  assert.equal(report.results.find((r) => r.name === 'GROQ_API_KEY_2').set, false);
  assert.deepEqual(report.duplicates, [['GEMINI_API_KEY', 'GEMINI_API_KEY_2']]);
  assert.match(formatReport(report), /share one quota/);
});

test('the report never contains a key value', async () => {
  const secret = 'AIza-super-secret-value';
  const report = await checkAllKeys({ GEMINI_API_KEY: secret, GROQ_API_KEY: 'gsk_secret_value' }, { models: ['m'], fetchImpl: async () => reply(200) });
  const text = formatReport(report) + JSON.stringify(report);
  assert.doesNotMatch(text, /super-secret|gsk_secret/);
  assert.equal(fingerprint(secret).length, 8);
  assert.equal(collectKeys({}).every((k) => k.key === null), true);
});
