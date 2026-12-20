/**
 * app.js — builds the request handler: resolves the session, enforces the CSRF origin
 * check, dispatches to the auth and data routes, and turns errors into JSON.
 */
import { openDatabase } from './db.js';
import { createSessionStore, readCookie, SESSION_COOKIE } from './sessions.js';
import { createUserRepository } from './users.js';
import { createDocumentRepository } from './documents.js';
import { HttpError, sendJson, isTrustedOrigin, createRateLimiter, log } from './http.js';
import { handleAuth } from './routes/auth.js';
import { handleData } from './routes/data.js';
import { handleService } from './routes/service.js';
import { handleMarket } from './routes/market.js';
import { createAuthentikGate } from './authentik.js';
import { createPulseStarter } from './pulse.js';
import { isAdmin } from './permissions.js';
import { readRevision } from './revision.js';
import { createUpstoxClient } from './market/upstox.js';
import { createMarketService } from './market/service.js';
import { createHistoryService } from './market/history-service.js';
import { createBudget } from './market/budget.js';
import { INSTRUMENTS, DEFAULT_SYMBOLS } from './market/instruments.js';

const MINUTE = 60_000;

/**
 * @param {ReturnType<import('./config.js').loadConfig>} config
 * @param {{fetchImpl?: typeof fetch, now?: () => number, startPulse?: (frequency: string) => Promise<void>}} [deps] injectable for tests
 */
export function createApp(config, { fetchImpl = (...args) => fetch(...args), now, startPulse } = {}) {
  const db = openDatabase(config.dbPath);
  const sessions = createSessionStore(db);
  const users = createUserRepository(db, { adminEmails: config.adminEmails });
  const documents = createDocumentRepository(db);
  const limits = {
    login: createRateLimiter({ max: 10, windowMs: 15 * MINUTE }),
    register: createRateLimiter({ max: 10, windowMs: 60 * MINUTE }),
    subscribe: createRateLimiter({ max: 20, windowMs: 60 * MINUTE }),
    // Counts only failed service-token attempts.
    service: createRateLimiter({ max: 20, windowMs: 15 * MINUTE }),
    market: createRateLimiter({ max: 120, windowMs: MINUTE }, now),
    // History costs an upstream call per symbol and range, so it has its own tighter limit.
    history: createRateLimiter({ max: 30, windowMs: MINUTE }, now),
    // One address may cost at most 400 of the 1200 upstream calls open to uncached symbols.
    historyWindow: createRateLimiter({ max: 200, windowMs: 30 * MINUTE }, now),
    // Each dispatch starts a multi-hour AI run, so a double click or a loop must not queue several.
    dispatch: createRateLimiter({ max: 6, windowMs: 60 * MINUTE }, now)
  };
  // No pulse host configured: Dispatch answers 503 and everything else works as before.
  const pulse = startPulse ?? (config.pulse ? createPulseStarter(config.pulse) : null);
  // No token: the market routes answer 503 and everything else works as before.
  const upstox = config.market.token ? createUpstoxClient({ token: config.market.token, fetchImpl }) : null;
  const market = upstox
    ? createMarketService({ client: upstox, instruments: INSTRUMENTS, prioritySymbols: DEFAULT_SYMBOLS, now })
    : null;
  const history = upstox ? createHistoryService({ client: upstox, budget: createBudget({ now }), now }) : null;

  /** The signed-in user behind a request's session cookie, or null. */
  const sessionUser = req => {
    const userId = sessions.userIdFor(readCookie(req.headers.cookie, SESSION_COOKIE));
    return userId ? users.findById(userId) : null;
  };

  const authentik = config.authentik ? createAuthentikGate(config.authentik) : null;
  /** @returns {'admin'|'forbidden'|'anonymous'} what the signed-in user may do with charts */
  const chartAccess = req => {
    const user = sessionUser(req);
    if (!user) return 'anonymous';
    return isAdmin(user) ? 'admin' : 'forbidden';
  };

  // Read once at start: the deploy replaces the whole release and restarts the service.
  const revision = readRevision();

  async function handle(req, res) {
    const url = new URL(req.url, config.siteOrigin);
    try {
      if (url.pathname === '/api/health') return sendJson(res, 200, { ok: true, commit: revision });
      // Bearer-token routes for the pipeline and workers: no cookies, so no CSRF origin check.
      if (await handleService({ req, res, url, config, documents, limits })) return;
      // GET-only market data, so no CSRF origin check. Only chart access reads the caller's identity.
      if (await handleMarket({ req, res, url, market, history, limits, chartAccess: () => chartAccess(req) })) return;
      if (!isTrustedOrigin(req, config.allowedOrigins)) throw new HttpError(403, 'Cross-site request refused.');

      const user = sessionUser(req);
      const ctx = { req, res, url, config, user, users, sessions, documents, limits, fetchImpl, authentik, pulse, now };

      const handled = (await handleAuth(ctx)) || (await handleData(ctx));
      if (!handled) throw new HttpError(404, 'Not found');
    } catch (error) {
      if (res.headersSent) return res.end();
      if (error instanceof HttpError) return sendJson(res, error.status, { error: error.message });
      log('error', 'Unhandled request error', { path: url.pathname, method: req.method, detail: error.stack });
      sendJson(res, 500, { error: 'Something went wrong.' });
    }
  }

  return { handle, db, users, sessions, documents };
}
