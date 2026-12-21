/**
 * authentik.js — reads who Authentik says a request is. nginx authenticates the request with the
 * Authentik outpost (auth_request) and forwards the outcome as headers; this file trusts those
 * headers only when they arrive with the shared proxy secret, which nginx adds on the gated
 * location alone. A client cannot send the secret, so it cannot pass itself off as an admin.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export const PROXY_SECRET_HEADER = 'x-authentik-proxy-secret';
export const GROUPS_HEADER = 'x-authentik-groups';
/** Authentik joins a user's group names with this character in forward-auth headers. */
const GROUP_SEPARATOR = '|';

const digest = value => createHash('sha256').update(String(value)).digest();

/** Equal-time comparison that does not leak the secret's length. */
const sameSecret = (given, expected) => timingSafeEqual(digest(given), digest(expected));

/**
 * @param {{proxySecret: string, adminGroup: string}} settings
 * @returns {{check(req: import('node:http').IncomingMessage): 'admin'|'forbidden'|'anonymous',
 *   identity(req: import('node:http').IncomingMessage): {email: string, name: string}}}
 */
export function createAuthentikGate({ proxySecret, adminGroup }) {
  return Object.freeze({
    /** anonymous: not vouched for by Authentik. forbidden: signed in, but not in the admin group. */
    check(req) {
      const given = req.headers[PROXY_SECRET_HEADER];
      if (typeof given !== 'string' || !sameSecret(given, proxySecret)) return 'anonymous';
      const groups = String(req.headers[GROUPS_HEADER] ?? '').split(GROUP_SEPARATOR);
      return groups.includes(adminGroup) ? 'admin' : 'forbidden';
    },
    /** Who Authentik says this is. Only meaningful after check() answered 'admin'. */
    identity(req) {
      return {
        email: String(req.headers['x-authentik-email'] ?? '').trim().toLowerCase(),
        name: String(req.headers['x-authentik-name'] ?? '').trim()
      };
    }
  });
}
