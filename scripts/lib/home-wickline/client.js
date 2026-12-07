/**
 * Server-side client for Wickline (https://wickline.blogspro.in). Every Wickline path sits behind the
 * Authentik proxy, so a public page can never call it; the VPS job does, with either
 *   WICKLINE_URL=http://<private address>   reaching the app past the proxy, or
 *   WICKLINE_URL=https://wickline.blogspro.in plus WICKLINE_TOKEN, an Authentik service-account token
 *                                              sent as a bearer header.
 * A redirect means the proxy wants a sign-in: it is reported as an error, never followed.
 */

const REQUEST_TIMEOUT_MS = 30_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; BlogsProWickline/1.0; +https://blogspro.in/)';
const PRIVATE_HOST = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

/**
 * { baseUrl, token } from the environment, or null when WICKLINE_URL is unset. Plain http is allowed only
 * to a private address, so a token is never sent over the internet in the clear.
 */
export function wicklineConfig(env = process.env) {
  const raw = env.WICKLINE_URL?.trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('WICKLINE_URL is not a valid URL');
  }
  const isPrivateHttp = url.protocol === 'http:' && PRIVATE_HOST.test(url.hostname);
  if (url.protocol !== 'https:' && !isPrivateHttp) throw new Error('WICKLINE_URL must use https (http only for a private address)');
  return { baseUrl: url.origin + url.pathname.replace(/\/+$/, ''), token: env.WICKLINE_TOKEN?.trim() || null };
}

/** Parsed JSON from `apiPath` (e.g. '/api/calendar'); throws on a redirect, an HTTP error or a non-JSON body. */
export async function wicklineGet(config, apiPath, fetchImpl = fetch) {
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json' };
  if (config.token) headers.Authorization = `Bearer ${config.token}`;
  const res = await fetchImpl(`${config.baseUrl}${apiPath}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (res.status >= 300 && res.status < 400) throw new Error(`redirected to the sign-in page (HTTP ${res.status}); check WICKLINE_TOKEN`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!/json/i.test(res.headers.get('content-type') ?? '')) throw new Error('response is not JSON');
  return res.json();
}
