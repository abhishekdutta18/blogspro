/**
 * config.js — reads the service configuration from the environment (/etc/blogspro-api.env
 * in production). OAuth providers are enabled only when both their id and secret are set.
 */

const DEFAULT_PORT = 8787;

function parseList(value) {
  return (value || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
}

/**
 * A provider is usable with its own secret (direct flow) or, when the relay is configured,
 * with just its client id: the auth worker then holds the secret and does the code exchange.
 */
function providerConfig(id, secret, hasBridge) {
  if (!id) return null;
  if (secret) return Object.freeze({ clientId: id, clientSecret: secret, viaBridge: false });
  return hasBridge ? Object.freeze({ clientId: id, clientSecret: null, viaBridge: true }) : null;
}

/** Minimum length for SERVICE_TOKEN; a shorter value leaves the service API switched off. */
const MIN_SERVICE_TOKEN_LENGTH = 32;

function serviceToken(env) {
  const token = (env.SERVICE_TOKEN || '').trim();
  return token.length >= MIN_SERVICE_TOKEN_LENGTH ? token : null;
}

const DEFAULT_AUTHENTIK_ADMIN_GROUP = 'authentik Admins';

/**
 * Authentik sign-in is on when a proxy secret is set; null switches it off. A set but short secret
 * is refused outright rather than quietly switching it off.
 */
function authentikConfig(env) {
  const secret = (env.AUTHENTIK_PROXY_SECRET || '').trim();
  if (!secret) return null;
  if (secret.length < MIN_SERVICE_TOKEN_LENGTH) {
    throw new Error(`AUTHENTIK_PROXY_SECRET must be at least ${MIN_SERVICE_TOKEN_LENGTH} characters.`);
  }
  const adminGroup = (env.AUTHENTIK_ADMIN_GROUP || '').trim() || DEFAULT_AUTHENTIK_ADMIN_GROUP;
  return Object.freeze({ proxySecret: secret, adminGroup });
}

/** user@host with no leading dash, so the value can never be read by ssh as an option. */
const PULSE_HOST_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*$/;

/** Pulse dispatch is on only when the host, key and pinned host key file are all set; null = off. */
function pulseConfig(env) {
  const host = (env.PULSE_SSH_HOST || '').trim();
  const keyPath = (env.PULSE_SSH_KEY || '').trim();
  const knownHostsPath = (env.PULSE_SSH_KNOWN_HOSTS || '').trim();
  if (!host || !keyPath || !knownHostsPath) return null;
  if (!PULSE_HOST_PATTERN.test(host)) throw new Error('PULSE_SSH_HOST must look like user@host.');
  return Object.freeze({ host, keyPath, knownHostsPath });
}

function bridgeConfig(env) {
  const origin = env.OAUTH_BRIDGE_ORIGIN;
  const secret = env.OAUTH_BRIDGE_SECRET;
  return origin && secret ? Object.freeze({ origin: origin.replace(/\/+$/, ''), secret }) : null;
}

/**
 * @param {Record<string, string|undefined>} env
 * @returns {Readonly<{host: string, port: number, dbPath: string, siteOrigin: string,
 *   allowedOrigins: string[], adminEmails: string[], secureCookies: boolean,
 *   providers: {google: object|null, github: object|null},
 *   authentik: {proxySecret: string, adminGroup: string}|null,
 *   pulse: {host: string, keyPath: string, knownHostsPath: string}|null,
 *   market: {token: string|null, tokenExpires: string|null}}>}
 */
export function loadConfig(env = process.env) {
  const siteOrigin = env.SITE_ORIGIN || 'https://blogspro.in';
  const oauthBridge = bridgeConfig(env);
  return Object.freeze({
    oauthBridge,
    // Bearer token for /api/service/* (pipeline and Cloudflare workers); null = off.
    serviceToken: serviceToken(env),
    // Authentik forward-auth sign-in for the admin group; null = off.
    authentik: authentikConfig(env),
    // SSH access that starts a pulse run on the content VPS; null = Dispatch answers 503.
    pulse: pulseConfig(env),
    // Upstox Analytics Token (read-only, valid one year); null = market routes off.
    market: Object.freeze({
      token: (env.UPSTOX_ANALYTICS_TOKEN || '').trim() || null,
      tokenExpires: (env.UPSTOX_ANALYTICS_TOKEN_EXPIRES || '').trim() || null
    }),
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || DEFAULT_PORT),
    dbPath: env.DB_PATH || '/var/lib/blogspro-api/blogspro.db',
    siteOrigin,
    allowedOrigins: [siteOrigin, ...parseList(env.EXTRA_ORIGINS)],
    adminEmails: parseList(env.ADMIN_EMAILS),
    // Only local tests over plain http turn this off.
    secureCookies: env.INSECURE_COOKIES !== '1',
    providers: Object.freeze({
      google: providerConfig(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, Boolean(oauthBridge)),
      github: providerConfig(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET, Boolean(oauthBridge))
    })
  });
}
