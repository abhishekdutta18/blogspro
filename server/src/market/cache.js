/**
 * cache.js — one shared value with a TTL. A failed refresh keeps serving the last good value
 * (marked stale), and failures hold off retries so an outage cannot cause a request stampede.
 */

/**
 * @param {{ttlMs: number, retryMs?: number, now?: () => number}} options `retryMs` is the wait
 *   after a failed load
 */
export function createCache({ ttlMs, retryMs = ttlMs, now = () => Date.now() }) {
  let entry = null; // {value, asOf} of the last successful load
  let failure = null; // error of the last load, when it failed
  let nextLoadAt = 0;
  let inFlight = null;

  const snapshot = () => {
    if (!entry) throw failure;
    return { ...entry, stale: Boolean(failure) };
  };

  async function refresh(loader) {
    try {
      const value = await loader();
      entry = { value, asOf: new Date(now()).toISOString() };
      failure = null;
      nextLoadAt = now() + ttlMs;
    } catch (error) {
      failure = error;
      nextLoadAt = now() + Math.max(retryMs, error?.retryAfterMs ?? 0);
    } finally {
      inFlight = null;
    }
  }

  return {
    /**
     * @template T
     * @param {() => Promise<T>} loader
     * @returns {Promise<{value: T, asOf: string, stale: boolean}>} rejects when there is no good value
     */
    async get(loader) {
      if (now() >= nextLoadAt) {
        inFlight ??= refresh(loader);
        await inFlight;
      }
      return snapshot();
    }
  };
}
