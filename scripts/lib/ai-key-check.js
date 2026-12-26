/**
 * Independent check of each Gemini and Groq key, one by one, so a depleted key is found before a run needs it.
 * - Groq reports its allowance in response headers: the check makes a one-token call per key and reads the
 *   remaining requests and tokens (minute window) from the reply, without going through the AI router.
 * - Gemini has no remaining-quota endpoint, so each model is probed with a one-word prompt: 200 is usable,
 *   429 is out of quota, 503 is busy, 400/401/403 is a bad key.
 * Key values are never returned or printed: a key is identified by its variable name and a short hash, which also
 * shows whether the primary and second key are really different keys.
 */
import { createHash } from 'node:crypto';

const TIMEOUT_MS = 20_000;
export const GEMINI_MODELS = Object.freeze(['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.1-pro-preview']);
export const GROQ_PREFERRED = Object.freeze(['llama-3.1-8b-instant', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
const KEY_NAMES = Object.freeze([
  { provider: 'gemini', label: 'primary', name: 'GEMINI_API_KEY' },
  { provider: 'gemini', label: 'second', name: 'GEMINI_API_KEY_2' },
  { provider: 'groq', label: 'primary', name: 'GROQ_API_KEY' },
  { provider: 'groq', label: 'second', name: 'GROQ_API_KEY_2' },
]);

/** First 8 hex characters of the key's SHA-256: enough to tell keys apart, useless for using one. */
export const fingerprint = (key) => createHash('sha256').update(String(key)).digest('hex').slice(0, 8);

/** The configured keys: `{ provider, label, name, key }`; a missing key is `{ ..., key: null }`. */
export const collectKeys = (env) => KEY_NAMES.map((k) => ({ ...k, key: String(env?.[k.name] ?? '').trim() || null }));

const verdict = (status) => (status === 200 ? 'ok' : status === 429 ? 'out of quota' : status === 503 ? 'busy' : [400, 401, 403].includes(status) ? 'key rejected' : `http ${status}`);

async function call(fetchImpl, url, init) {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    return { status: 0, headers: new Headers(), error: error.message };
  }
}

/** Per-model status for one Gemini key. */
export async function checkGemini(key, { fetchImpl = fetch, models = GEMINI_MODELS } = {}) {
  const rows = [];
  for (const model of models) {
    const r = await call(fetchImpl, `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with: ok' }] }], generationConfig: { maxOutputTokens: 8 } }),
    });
    rows.push({ model, status: r.status, verdict: r.error ? `unreachable (${r.error})` : verdict(r.status) });
  }
  return { usable: rows.filter((r) => r.status === 200).map((r) => r.model), rows, remaining: null };
}

const num = (headers, name) => {
  const value = Number(headers.get(name));
  return headers.get(name) !== null && Number.isFinite(value) ? value : null;
};

/** The model to probe: the first preferred model this key can use, else the first chat model it lists; null when none. */
async function groqModel(fetchImpl, key, preferred) {
  const r = await call(fetchImpl, 'https://api.groq.com/openai/v1/models', { headers: { authorization: `Bearer ${key}` } });
  if (r.status !== 200) return { status: r.status, error: r.error, model: null };
  const ids = ((await r.json().catch(() => ({})))?.data ?? []).map((m) => m.id).filter((id) => !/whisper|tts|guard|orpheus/i.test(id));
  return { status: 200, model: preferred.find((id) => ids.includes(id)) ?? ids[0] ?? null };
}

/** Status and remaining allowance for one Groq key: the models it can use are listed, then a one-token call reads the headers. */
export async function checkGroq(key, { fetchImpl = fetch, preferred = GROQ_PREFERRED } = {}) {
  const found = await groqModel(fetchImpl, key, preferred);
  if (!found.model) {
    const verdictText = found.error ? `unreachable (${found.error})` : found.status === 200 ? 'no chat model available to this key' : verdict(found.status);
    return { usable: [], rows: [{ model: '(model list)', status: found.status, verdict: verdictText }], remaining: null };
  }
  const r = await call(fetchImpl, 'https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: found.model, messages: [{ role: 'user', content: 'ok' }], max_tokens: 1 }),
  });
  const remaining = {
    requests: num(r.headers, 'x-ratelimit-remaining-requests'),
    requestsLimit: num(r.headers, 'x-ratelimit-limit-requests'),
    tokens: num(r.headers, 'x-ratelimit-remaining-tokens'),
    tokensLimit: num(r.headers, 'x-ratelimit-limit-tokens'),
    resetTokens: r.headers.get('x-ratelimit-reset-tokens'),
  };
  return { usable: r.status === 200 ? [found.model] : [], rows: [{ model: found.model, status: r.status, verdict: r.error ? `unreachable (${r.error})` : verdict(r.status) }], remaining };
}

/** Every configured key checked independently, in order. A key that is not set is reported, not skipped. */
export async function checkAllKeys(env, opts = {}) {
  const results = [];
  for (const entry of collectKeys(env)) {
    const base = { provider: entry.provider, label: entry.label, name: entry.name };
    if (!entry.key) { results.push({ ...base, set: false }); continue; }
    const check = entry.provider === 'groq' ? await checkGroq(entry.key, opts) : await checkGemini(entry.key, opts);
    results.push({ ...base, set: true, fingerprint: fingerprint(entry.key), ...check });
  }
  const seen = new Map();
  for (const r of results.filter((x) => x.set)) seen.set(`${r.provider}:${r.fingerprint}`, [...(seen.get(`${r.provider}:${r.fingerprint}`) ?? []), r.name]);
  const duplicates = [...seen.values()].filter((names) => names.length > 1);
  return { results, duplicates };
}

const fmt = (n) => (n === null ? 'n/a' : n.toLocaleString('en-US'));

/** A plain-text report: one block per key, never containing a key value. */
export function formatReport({ results, duplicates }) {
  const lines = results.flatMap((r) => {
    const head = `${r.provider.toUpperCase()} ${r.label} (${r.name})`;
    if (!r.set) return [`${head}: not set here`];
    const rows = r.rows.map((x) => `    ${x.model}: ${x.verdict}`);
    const left = r.provider === 'groq' && !r.remaining ? ['    remaining: unavailable, no model answered'] : r.remaining ? [`    remaining this minute: ${fmt(r.remaining.tokens)} of ${fmt(r.remaining.tokensLimit)} tokens, ${fmt(r.remaining.requests)} of ${fmt(r.remaining.requestsLimit)} requests`] : ['    remaining quota: not reported by Gemini; a model that answers has quota left'];
    return [`${head} [key ${r.fingerprint}]: ${r.usable.length ? `usable on ${r.usable.join(', ')}` : 'NOT usable'}`, ...rows, ...left];
  });
  if (duplicates.length) lines.push(`WARNING: ${duplicates.map((names) => names.join(' and ')).join('; ')} hold the same key, so they share one quota.`);
  return lines.join('\n');
}
