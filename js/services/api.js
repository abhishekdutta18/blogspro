// ═══════════════════════════════════════════════
// api.js — Centralized API Service for BlogsPro (Proxy-based)
// Handles Auth, Data, and Swarm operations via the server-side worker.
// ═══════════════════════════════════════════════

import { ENDPOINTS } from '../endpoints.js?v=vps1';
const API_BASE = ENDPOINTS.auth;
// Sessions moved to an HttpOnly cookie; forget tokens issued by the old auth worker.
try { localStorage.removeItem("fb_token"); } catch (_) {}
const NEWSLETTER_BASE = ENDPOINTS.newsletter;
/** The API answers errors as { error: "readable message" }. */
function apiErrorMessage(raw) {
  return raw?.error?.message || raw?.error || "Request failed";
}

/** Only these are safe to send twice: a POST that failed with a 5xx may already have run. */
const RETRY_METHODS = new Set(['GET', 'HEAD']);
/** 501 means "not implemented", which sending the request again cannot change. */
const isTransient = status => status === 429 || (status >= 500 && status < 600 && status !== 501);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Sends the request, retrying a safe method on a transient failure. The last response is always
 * returned, so the caller can show the server's own error message.
 */
async function fetchWithRetry(url, options = {}, retries = 3, backoff = 1000) {
  const attempts = RETRY_METHODS.has(String(options.method || 'GET').toUpperCase()) ? retries : 1;
  for (let attempt = 1; ; attempt++) {
    const isLast = attempt >= attempts;
    try {
      const res = await fetch(url, options);
      if (res.ok || isLast || !isTransient(res.status)) return res;
      console.warn(`⏳ [API-Retry] Transient failure (${res.status}). Retrying...`);
    } catch (e) {
      if (isLast) throw e;
      console.warn('⏳ [API-Retry] Connection error. Retrying...');
    }
    await sleep(backoff * 2 ** (attempt - 1));
  }
}

/**
 * Robust JSON fetch wrapper with automatic auth header injection.
 * Supports both absolute and relative worker paths.
 */
async function fetchJson(url, options = {}, timeoutMs = 15000) {
  const token = localStorage.getItem("fb_token");
  const isInternal = url.startsWith("/") && !url.includes("://");
  
  const headers = {
    "Content-Type": "application/json",
    ...options.headers,
  };
  
  if (token && isInternal) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const finalUrl = isInternal ? `${API_BASE}${url}` : url;
  
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchWithRetry(finalUrl, { 
      ...options, 
      headers,
      signal: controller.signal 
    });
    
    if (res.status === 204) return null;
    
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(apiErrorMessage(err));
    }
    
    return res.json();
  } catch (err) {
    if (err.name === "AbortError") throw new Error("Request timed out.");
    console.error(`[api] Request Failed: ${finalUrl}`, err);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function post(url, data, options = {}) {
  return fetchJson(url, {
    method: "POST",
    body: JSON.stringify(data),
    ...options
  });
}

// ── Auth Service ─────────────────────────────────────────────────────────────
const auth = {
  login: async (email, password) => {
    const res = await post("/auth/login", { email, password });
    if (res.token) localStorage.setItem("fb_token", res.token);
    return res;
  },
  register: async (name, email, password, role = 'reader') => {
    const res = await post("/auth/register", { name, email, password, role });
    if (res.token) localStorage.setItem("fb_token", res.token);
    return res;
  },
  logout: async () => {
    localStorage.removeItem("fb_token");
    try {
      await fetchJson("/auth/logout", { method: "POST" });
    } catch (_) {}
  },
  me: async () => {
    // Session lives in an HttpOnly cookie on blogspro.in; there is no client-side token.
    return fetchJson("/auth/me");
  },
  google: (redirect) => {
     window.location.href = `${API_BASE}/auth/login/google?redirect=${encodeURIComponent(redirect || window.location.href)}`;
  },
  github: (redirect) => {
     window.location.href = `${API_BASE}/auth/login/github?redirect=${encodeURIComponent(redirect || window.location.href)}`;
  },
  // Higher-order auth functions (profile updates) route via Proxy
  updateProfile: (data) => patch("/auth/profile", data),
  updatePassword: (password) => post("/auth/password", { password }),
  updateEmail: async () => {
    throw new Error("Email changes aren't available yet. Contact the editor.");
  },
  deleteAccount: async () => {
    const me = await fetchJson("/auth/me");
    if (!me?.authenticated) throw new Error("Sign in again to delete your account.");
    await fetchJson(`/api/data/users/${encodeURIComponent(me.user.uid)}`, { method: "DELETE" });
    await auth.logout();
  }
};

async function patch(url, data) {
  return fetchJson(url, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

/** A record id as exactly one URL segment: ids are stored text and may hold /, ?, # or %. */
function idSegment(id) {
  const text = String(id);
  if (text === '.' || text === '..') throw new Error('Invalid id.');
  return encodeURIComponent(text);
}

// ── Data Service (Proxy for Dynamic Collections) ──────────────────────────────
const dataProxy = (publicMode = false) => {
  const base = publicMode ? "/api/public/data" : "/api/data";
  
  return new Proxy({}, {
    get(target, prop) {
      if (typeof prop !== "string") return target[prop];

      // Pattern A: Direct Calls (e.g., api.data.get('posts', '123'))
      if (['get', 'list', 'getAll', 'update', 'delete', 'save'].includes(prop)) {
        return (coll, idOrData, paramsOrData) => {
          let url = `${base}/${coll}`;
          let options = {};

          if (prop === 'get') {
            if (idOrData) url += `/${idSegment(idOrData)}`;
            if (paramsOrData) url += '?' + new URLSearchParams(paramsOrData).toString();
            return fetchJson(url);
          }
          
          if (prop === 'list' || prop === 'getAll') {
            const qs = idOrData ? '?' + new URLSearchParams(idOrData).toString() : '';
            return fetchJson(`${url}${qs}`);
          }

          if (prop === 'save' || prop === 'update') {
             // Handle save(coll, id, data) or save(coll, data)
             const hasId = typeof idOrData === 'string';
             const finalUrl = hasId ? `${url}/${idSegment(idOrData)}` : url;
             const finalData = hasId ? paramsOrData : idOrData;
             return post(finalUrl, finalData, { method: hasId ? 'PUT' : 'POST' });
          }

          if (prop === 'delete') {
            return fetchJson(`${url}/${idSegment(idOrData)}`, { method: 'DELETE' });
          }
        };
      }

      // Pattern B: Scoped Collection Calls (e.g., api.data.posts.list())
      const collectionMethods = {
        get: (id, params) => {
          let url = `${base}/${prop}`;
          if (id) url += `/${idSegment(id)}`;
          if (params) url += '?' + new URLSearchParams(params).toString();
          return fetchJson(url);
        },
        list: (params) => {
          const qs = params ? '?' + new URLSearchParams(params).toString() : '';
          return fetchJson(`${base}/${prop}${qs}`);
        },
        save: (id, payload) => {
          const hasId = typeof id === 'string';
          const url = hasId ? `${base}/${prop}/${idSegment(id)}` : `${base}/${prop}`;
          const data = hasId ? payload : id;
          return post(url, data, { method: hasId ? 'PUT' : 'POST' });
        },
        getAll: (params) => {
          const qs = params ? '?' + new URLSearchParams(params).toString() : '';
          return fetchJson(`${base}/${prop}${qs}`);
        },
        delete: (id) => fetchJson(`${base}/${prop}/${id}`, { method: 'DELETE' })
      };

      // V12.5: Nested Proxy for collection-specific actions (e.g., api.data.swarm.dispatch())
      return new Proxy(collectionMethods, {
        get(target, method) {
          if (target[method]) return target[method];
          if (typeof method !== 'string') return target[method];
          // Route unknown methods as POST actions: api.data.coll.action() -> POST /api/data/coll/action
          return (payload) => post(`${base}/${prop}/${method}`, payload);
        }
      });
    }
  });
};

// ── Public Interface ──────────────────────────────────────────────────────────
const publicApi = {
  // Shorthand used by index.html: await api.public.data('posts')
  data: (col, id) => {
    const base = `/api/public/data/${col}`;
    return id ? fetchJson(`${base}/${idSegment(id)}`) : fetchJson(base);
  },
  subscribe: (email) => post("/api/subscribe", { 
    email, 
    source: window.location.hostname 
  })
};

// ── Consolidated API Object ──────────────────────────────────────────────────
export const api = {
  auth,
  data: dataProxy(false),
  public: publicApi,
  testbench: {
    audit: (text, model) => post("/api/testbench/audit", { text, model }),
    tracer: () => fetchJson("/api/testbench/tracer")
  }
};

// Also expose public data on api.data.public for internal consistency
api.data.public = dataProxy(true);
