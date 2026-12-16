/**
 * GET helpers for the macro feed: a fixed, honest User-Agent (these are documented public APIs; nothing
 * pretends to be a browser), a request timeout and one retry, since the World Bank API occasionally times out.
 */
const USER_AGENT = 'BlogsProMacros/1.0 (+https://blogspro.in/)';
const REQUEST_TIMEOUT_MS = 30_000;
const ATTEMPTS = 2;
const RETRY_DELAY_MS = 1_500;

const pause = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

async function requestOnce(url, fetchImpl, read) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return read(res);
}

async function request(url, { fetchImpl, retryDelayMs }, read) {
  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      return await requestOnce(url, fetchImpl, read);
    } catch (error) {
      lastError = error;
      if (attempt < ATTEMPTS) await pause(retryDelayMs);
    }
  }
  throw lastError;
}

/** @returns {{ fetchJson: (url: string) => Promise<unknown>, fetchText: (url: string) => Promise<string> }} */
export function makeFetchers({ fetchImpl = fetch, retryDelayMs = RETRY_DELAY_MS } = {}) {
  const options = { fetchImpl, retryDelayMs };
  return {
    fetchJson: (url) => request(url, options, (res) => res.json().catch(() => { throw new Error('response is not valid JSON'); })),
    fetchText: (url) => request(url, options, (res) => res.text()),
  };
}
