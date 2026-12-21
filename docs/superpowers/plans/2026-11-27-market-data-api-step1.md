# Market Data API, Step 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve Indian quotes and market status from the VPS service, move the matching UI to it, and remove invented calendar figures.

**Architecture:** A market service in `server/src/market/` fetches the whole allowlist in one Upstox call, keeps it in a shared stale-if-error cache, and serves filtered views through `/api/market/*`. The browser calls same-origin routes.

**Tech Stack:** Node >= 22.13, `node:test`, no new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-11-27-market-data-api-design.md`

## Global Constraints

- GET only. No order, portfolio, holdings or funds calls.
- Upstox token is server-only, from `UPSTOX_ANALYTICS_TOKEN`. Without it market routes answer 503 and other routes keep working.
- Envelope: `{ success, data, error, meta: { source, asOf, stale } }`. `stale` means the last refresh failed.
- Cache TTL: quotes 15 s, status 60 s. Visitor limit: 120 requests a minute.
- Never show generated or hardcoded figures as market or economic data.
- Upstox limits: 50/s, 500/min, 2000 per 30 min. Max 500 instrument keys per quote call.
- Work in a separate worktree from `HEAD`. Do not touch the uncommitted kundli work in the main checkout.
- Commits: `<type>: <description>`.

## Scope deviation to approve

The homepage segment board (bonds, currencies, commodities), the global panels and `js/health.js` stay on the old Worker until step 3. Moving them now would blank them. Worker traffic therefore drops only partly after step 1.

## Review Focus

- Expired or revoked token: last good data marked stale, error logged, token never in a response or log.
- Upstox returns only some symbols: the rest are listed as missing, not shown as 0.
- Many visitors during an outage: no retry stampede.
- Junk or duplicate `symbols`: 400 for unknown, duplicates collapsed.
- Behind Cloudflare, `X-Real-IP` may be an edge address, so visitors share one limit.

---

### Task 1: Instrument allowlist

**Files:**
- Create: `server/scripts/build-instruments.mjs`, `server/src/market/select-instruments.js`, `server/src/market/instruments.json` (generated), `server/src/market/instruments.js`
- Test: `server/test/market-instruments.test.mjs`

**Interfaces:**
- Produces: `selectInstruments(master, wanted) -> Instrument[]`, where `Instrument = { symbol, key, name, kind: 'equity'|'index' }`
- Produces: `INSTRUMENTS: readonly Instrument[]` and `resolveSymbols(csv: string|null) -> Instrument[]` (null or empty means all; throws `HttpError(400)` on unknown)

- [ ] **Step 1: Write failing tests**

```js
const master = [
  { segment: 'NSE_EQ', instrument_type: 'EQ', trading_symbol: 'RELIANCE', name: 'RELIANCE INDUSTRIES LTD', instrument_key: 'NSE_EQ|TESTISIN' },
  { segment: 'NSE_INDEX', instrument_type: 'INDEX', instrument_key: 'NSE_INDEX|Nifty 50', trading_symbol: 'NIFTY', name: 'Nifty 50' }
];
const wanted = { equities: ['RELIANCE'], indices: { NIFTY50: 'NSE_INDEX|Nifty 50' } };

test('selects equities by trading symbol and indices by key', () => {
  assert.deepEqual(selectInstruments(master, wanted).map(i => [i.symbol, i.key]),
    [['RELIANCE', 'NSE_EQ|TESTISIN'], ['NIFTY50', 'NSE_INDEX|Nifty 50']]);
});
test('a wanted instrument missing from the master fails loudly', () => {
  assert.throws(() => selectInstruments(master, { equities: ['NOPE'], indices: {} }), /NOPE/);
});
test('resolveSymbols collapses duplicates, ignores case, rejects unknown', () => {
  assert.equal(resolveSymbols('reliance,RELIANCE').length, 1);
  assert.throws(() => resolveSymbols('RELIANCE,<x>'), { status: 400 });
  assert.equal(resolveSymbols(null).length, INSTRUMENTS.length);
});
test('allowlist fits one quote call', () => assert.ok(INSTRUMENTS.length > 0 && INSTRUMENTS.length <= 500));
```

- [ ] **Step 2:** Run `cd server && npm test`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** The script downloads `https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz`, gunzips with `node:zlib`, selects, and writes the JSON. Equities: `RELIANCE, HDFCBANK, ICICIBANK, INFY, TCS, AXISBANK, KOTAKBANK, WIPRO`. Indices: `NIFTY50: NSE_INDEX|Nifty 50`, `BANKNIFTY: NSE_INDEX|Nifty Bank`, `NIFTYMIDCAP50: NSE_INDEX|Nifty Midcap 50`, `NIFTYIT: NSE_INDEX|Nifty IT`.
- [ ] **Step 4:** Run `node server/scripts/build-instruments.mjs` (downloads a file: ask the user first). Never type ISINs by hand. Then `npm test`. Expected: PASS, 12 instruments.
- [ ] **Step 5:** Commit `feat: add market instrument allowlist`.

### Task 2: Stale-if-error cache

**Files:** Create `server/src/market/cache.js`; Test `server/test/market-cache.test.mjs`

**Interfaces:** Produces `createCache({ ttlMs, now }) -> { get(loader: () => Promise<T>): Promise<{ value: T, asOf: string, stale: boolean }> }`. With no good value, a failed load rejects.

- [ ] **Step 1: Write failing tests** with a fake clock and counting loader, one test each:
  - two concurrent `get` calls: loader runs once.
  - within TTL: not called again; after TTL: called again.
  - refresh failure: returns old value, `stale === true`, old `asOf`.
  - after a failure, calls within TTL do not invoke the loader, both with and without an old value (without one they reject).
  - a loader error with `retryAfterMs: 60000` blocks retries for 60 s.
  - next successful load: `stale === false`.
- [ ] **Step 2:** Run `cd server && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement with one in-flight promise and a `retryAt` timestamp.
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: add shared market cache`.

### Task 3: Upstox client, service and routes

**Files:**
- Create: `server/src/market/upstox.js`, `server/src/market/service.js`, `server/src/routes/market.js`
- Modify: `server/src/config.js`, `server/src/app.js`, `server/index.js`, `server/deploy/blogspro-api.env.example`
- Test: `server/test/market-api.test.mjs`

**Interfaces:**
- `createUpstoxClient({ token, fetchImpl }) -> { quotes(keys: string[]): Promise<object>, status(exchange: string): Promise<{status, last_updated}> }`
  - `GET https://api.upstox.com/v2/market-quote/quotes?instrument_key=<comma list>`; `GET https://api.upstox.com/v2/market/status/{NSE|BSE|MCX}`
  - Headers `Accept: application/json`, `Authorization: Bearer <token>`; `AbortSignal.timeout(8000)`. HTTP 429 error carries `retryAfterMs: 60000`.
- `createMarketService({ client, instruments, now }) -> { quotes(selected), status() }`
  - Quote item: `{ symbol, name, kind, price, change, changePct, open, high, low, volume }`. Match records by `instrument_token`. `change = net_change`; `changePct = net_change / (last_price - net_change) * 100`, `null` if the divisor is 0 or a field is absent.
  - `quotes` data: `{ quotes: Item[], missing: string[] }`. A response with no matching record is a failed load.
  - `status` data: `{ NSE, BSE, MCX }`, each `{ open: status === 'NORMAL_OPEN', status }` or `null`; all three failing is a failed load.
- Config: `market: { token, tokenExpires }` from `UPSTOX_ANALYTICS_TOKEN`, `UPSTOX_ANALYTICS_TOKEN_EXPIRES` (YYYY-MM-DD).
- `handleMarket(ctx) -> Promise<boolean>`; `createApp(config, { fetchImpl, now })`.

- [ ] **Step 1: Write failing tests** against `createApp` with a fake `fetchImpl`:
  - `GET /api/market/quotes?symbols=RELIANCE` with record `{ instrument_token, last_price: 110, net_change: 10, ohlc: {open:101,high:111,low:99,close:110}, volume: 5 }`: status 200, `changePct === 10`, `meta.source === 'upstox'`, `meta.stale === false`.
  - requesting two symbols with one record returned: the other is in `missing`, absent from `quotes`.
  - two requests within 15 s: one upstream call, URL contains every allowlist key.
  - upstream 401 after a good load and past TTL: 200, `stale === true`; body and captured logs do not contain the token.
  - upstream failure with no data: 503, `success === false`, `data === null`.
  - no token: 503 and zero upstream calls; `/api/health` still 200.
  - unknown symbol: 400 in the envelope. `POST`: 405.
  - 121st request in a minute from one `X-Real-IP`: 429; another IP: 200.
  - status with `NORMAL_OPEN` for NSE, `NORMAL_CLOSE` for BSE, MCX failing: `NSE.open === true`, `BSE.open === false`, `MCX === null`.
- [ ] **Step 2:** Run `cd server && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. Routes catch `HttpError` and cache failures and answer in the envelope, with a local send helper setting `Cache-Control: public, max-age=5` on success and `no-store` on error. `index.js` logs a warning at start and daily when the expiry is within 30 days.
- [ ] **Step 4:** Run tests. Expected: PASS, existing tests included.
- [ ] **Step 5:** Commit `feat: serve market quotes and status from the VPS`.

### Task 4: Move the UI

**Files:**
- Create: `js/market-api.js`; Test: `server/test/market-ui.test.mjs`
- Modify: `market.html` (script block, subtitle, disclaimer), `js/init.js` (`pollMarkets`, India view only)
- Delete: `js/market-data.js` (no caller of `initMarketData`; recheck with `git grep`)

**Interfaces:** Produces `fetchQuotes(symbols, fetchImpl)` and `fetchStatus(fetchImpl)` (both resolve the envelope, throw on `success: false`), `formatChange(changePct) -> string` (`'—'` for null, else `'▲ 1.20%'` / `'▼ 1.20%'`), `staleLabel(meta) -> string` (`'Updated HH:MM:SS'`, prefixed `'Stale · '` when stale, in `en-IN`, `Asia/Kolkata`).

- [ ] **Step 1: Write failing tests** for those four functions, including `formatChange(null) === '—'`, `formatChange(-1.2) === '▼ 1.20%'`, and `staleLabel({stale:true, asOf:'2026-11-27T04:00:00Z'}) === 'Stale · Updated 09:30:00'`.
- [ ] **Step 2:** Run `cd server && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement the module. Load it in `market.html` as `type="module"` (keep `window.refreshAll`). Show missing symbols as "Unavailable", show `staleLabel`, escape error text, and skip timers while `document.hidden`. `pollMarkets` also returns early while hidden and shows `staleLabel`. Global panel stays on the Worker, refreshed every 60 s. Disclaimer names Upstox for Indian data and Yahoo Finance for global.
- [ ] **Step 4:** Tests PASS. `git grep -n "workers.dev" market.html` shows only the global panel's base URL.
- [ ] **Step 5:** Commit `feat: read Indian market data from the site API`.

### Task 5: Remove invented calendar figures

**Files:** Modify `js/init.js` (`loadForexFactoryData`, `loadIndiaCalendarData`), `js/services/api.js` (drop `calendar`, `indiaCalendar`), `api/upstox-worker.js` (`/calendar`, `/calendar-india`); Test `server/test/worker-calendar.test.mjs`

- [ ] **Step 1: Write failing test:** import the Worker default export, call `fetch(new Request('https://x/calendar'), { UPSTOX_ACCESS_TOKEN: 't' })` and the India path: status 503, body `{ status: 'unavailable', events: [] }`, with `globalThis.fetch` stubbed to fail the test if called.
- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Replace both routes with that response. Replace both loader bodies so they show "Calendar unavailable", hide skeletons, clear analysis, summary and snapshot text, make no request and return `false`. Delete helpers that become unused.
- [ ] **Step 4:** Tests PASS. `git grep -nE "calendar(-india)?\`" js` returns nothing.
- [ ] **Step 5:** Commit `fix: stop showing generated calendar figures`.

## Release order (needs the user)

1. Written Upstox confirmation of public display (launch blocker).
2. On the VPS: add the Analytics Token to `/etc/blogspro-api.env`, deploy `server/`, restart.
3. Check nginx restores the visitor IP: `set_real_ip_from` for Cloudflare ranges with `real_ip_header CF-Connecting-IP`.
4. `curl https://blogspro.in/api/market/quotes` returns `success: true` with current prices.
5. Only then merge to `main` (pushing `main` publishes the UI). Check `/market.html` in a browser.
6. Redeploy the Worker for the calendar change.
