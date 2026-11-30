# Stock Chart Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/stock.html?symbol=` shows a read-only price and Vela candle chart in the live site's theme.

**Architecture:** The VPS API gains a candle history route (per-entry cache plus an upstream call budget) and an
in-memory symbol search. A new Astro page reads both and draws with Vela, imported only there.

**Tech Stack:** Node ≥22.13 (`server/`, no npm deps), `node:test`, Astro 7, `@luxalgo/vela` 0.10.19.

**Spec:** `docs/superpowers/specs/2026-11-29-stock-chart-page-design.md`

## Global Constraints

- Read-only: no order, portfolio or funds call.
- Envelope `{success, data, error, meta: {source, asOf, stale}}`; upstream errors answer 503 `Market data is unavailable.`
- Untrusted input is never echoed back; model and upstream text reaches the page through `textContent` only.
- Candle `time` is epoch milliseconds, oldest first.
- `@luxalgo/vela` pinned exactly `0.10.19`; its attribution mark stays on.
- No new dependency in `server/`.
- Commits `<type>: <description>` ending `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; `/verify` before code commits.
- No push, merge or deploy.

## Review Focus

- Cold cache and one upstream failure: the next request after 60 s retries; it is not locked out for the 1 h TTL. (Task 2)
- Upstox 429 on one symbol: every history call pauses 60 s; cached entries keep serving. (Task 2)
- `1D` on a holiday, weekend or before the open: the latest session only, never two days joined. (Task 1)
- Quick symbol or range changes: a slow earlier reply never overwrites the newer chart. (Task 5)
- Hostile `?symbol=` in the page URL: shown as "Symbol not found", never inserted as markup. (Task 5)

---

### Task 0: Branch from the live base

**Needs the owner's OK** (changes the main repository's `.git`): move the stray ref file
`.git/refs/remotes/origin/main 3` into the session scratchpad (moved, not deleted).

- [ ] **Step 1:** Move the file, then `git fetch origin claude/hourly-briefings-on-site`. Expected: no `bad object` error.
- [ ] **Step 2:** `git switch -c claude/general-session-stock-chart origin/claude/hourly-briefings-on-site`
- [ ] **Step 3:** `git cherry-pick d430d101 ec08369d 79c91bb4 23c2efff a7a7b213`. Expected: no conflict.
- [ ] **Step 4:** `npm --prefix server test` → 78 pass. `node --test 'tests/*.test.mjs'` and `npm run build --prefix frontend` → record the baseline (install `frontend` with `npm ci` first).
- [ ] **Step 5:** Commit both spec and plan files: `docs: design and plan the stock chart page`.

### Task 1: Candles from Upstox

**Files:**
- Create: `server/src/market/history.js`
- Modify: `server/src/market/upstox.js`
- Test: `server/test/market-history.test.mjs`

**Interfaces — Produces:**
- Client: `candles(key, unit, interval, to, from)`, `intraday(key, unit, interval)`; both resolve `{candles: row[]}` from `https://api.upstox.com/v3/historical-candle/...` (`/intraday/{key}/{unit}/{interval}`, `/{key}/{unit}/{interval}/{to}/{from}`), key URL-encoded.
- `RANGES = ['1D','1M','6M','1Y','5Y']`
- `toCandles(rows): {time, open, high, low, close, volume}[]` — row order `[timestamp, open, high, low, close, volume, oi]`.
- `loadCandles({client, take, key, range, today}): Promise<candle[]>` — `today` is the IST date `YYYY-MM-DD`; `take()` is called before each upstream call and throws when refused.

Range table: `1D` intraday `minutes/5`, fallback `minutes/5` over the last 10 days keeping the newest IST date;
`1M` `minutes/30`, 30 days; `6M` `days/1`, 183; `1Y` `days/1`, 365; `5Y` `weeks/1`, 1826.

- [ ] **Step 1: Write the failing tests** — assertions:
  - descending rows come back ascending with `time === Date.parse(timestamp)`;
  - a row with a non-finite open, high, low or close, or a bad timestamp, is dropped; non-finite volume becomes `null`;
  - each range requests exactly the path above (`6M`, today `2026-11-27` → `.../days/1/2026-11-27/2026-05-28`);
  - `1D` with rows: one `take`, one call;
  - `1D` with empty intraday and fallback rows on two dates: two `take`s, only the newer date returned;
  - both empty → `[]`.
- [ ] **Step 2:** `npm --prefix server test` → new tests FAIL (module not found).
- [ ] **Step 3:** Implement. `read()` in `upstox.js` takes the base URL so v2 and v3 share it.
- [ ] **Step 4:** `npm --prefix server test` → PASS.
- [ ] **Step 5:** Commit `feat: read candle history from Upstox`.

### Task 2: Budget, cache and history service

**Files:**
- Create: `server/src/market/budget.js`, `server/src/market/history-service.js`
- Modify: `server/src/market/cache.js`
- Test: `server/test/market-budget.test.mjs`, `server/test/market-history-service.test.mjs`, `server/test/market-cache.test.mjs`

**Interfaces — Produces:**
- `createCache({ttlMs, retryMs = ttlMs, now})` — after a failure the next load waits `max(retryMs, error.retryAfterMs)`.
- `createBudget({now, perMinute = 300, perWindow = 1500, windowMs = 1_800_000, reserved = 300}): {take(isPriority): boolean, pause(ms): void}` — sliding windows; non-priority calls stop at `perWindow - reserved` non-priority calls in the window.
- `createHistoryService({client, budget, now, maxEntries = 500}): {history(instrument, range, isPriority): Promise<{data: {symbol, name, kind, range, candles}, asOf, stale}>}` — cache per `symbol|range`, TTL 60 s for `1D` else 1 h, `retryMs` 60 s, least recently used entry dropped beyond `maxEntries`.

Offer the owner `take()` to write (5–10 lines): it decides who gets Upstox calls when they run short.

- [ ] **Step 1: Write the failing tests:**
  - cache: failure with `ttlMs` 1 h, `retryMs` 60 s → loader runs again after 60 s, not before;
  - budget: 300th call in a minute passes, 301st refused, passes 60 s later; 1,200 non-priority calls spread over the window pass, the next is refused while a priority call passes; total never exceeds 1,500; `pause(60000)` refuses both kinds until it elapses;
  - service: two requests inside the TTL → one upstream call; refused budget with a cached entry → same candles, `stale: true`; refused with none → rejects; client error with `retryAfterMs` → `pause` called and other symbols make no call; `maxEntries: 2` and three symbols → the least recently used reloads.
- [ ] **Step 2:** `npm --prefix server test` → new tests FAIL.
- [ ] **Step 3:** Implement. A `Map` in re-insert order is the LRU.
- [ ] **Step 4:** `npm --prefix server test` → PASS.
- [ ] **Step 5:** Commit `feat: cache candle history within an upstream budget`.

### Task 3: History and search routes

**Files:**
- Create: `server/src/market/search.js`
- Modify: `server/src/routes/market.js`, `server/src/app.js`
- Test: `server/test/market-history-api.test.mjs`

**Interfaces:**
- Consumes: `createHistoryService`, `createBudget`, `RANGES`, `resolveSymbols`, `DEFAULT_SYMBOLS`.
- Produces: `searchInstruments(q, instruments, limit = 10): {symbol, name, kind}[]` — `q` trimmed, 1–40 characters else `[]`; case-insensitive symbol prefix first, then name substring; shorter symbol, then alphabetical.
- `GET /api/market/history?symbol=&range=` — exactly one symbol, `range` in `RANGES` (empty → `6M`); `Cache-Control: public, max-age=30`.
- `GET /api/market/search?q=` → `data: {results}`, `meta {source: 'allowlist', asOf: null, stale: false}`, `public, max-age=300`; works without a token.
- `limits.history`: 30 per minute per address, in addition to `limits.market`.

- [ ] **Step 1: Write the failing tests** (follow `market-api.test.mjs`'s `start()`): envelope and candle fields; missing symbol, two symbols, unknown symbol, unknown range → 400 without echoing input and without an upstream call; 31st history request from one address → 429 while another address passes; no token → history 503, search 200; upstream 500 → 503 and token absent from the body; search ranks `TCS` first for `tc`, finds a company by name, returns at most 10, `[]` for empty or 41 characters.
- [ ] **Step 2:** `npm --prefix server test` → FAIL (404).
- [ ] **Step 3:** Implement; search is answered before the `!ctx.market` check, history needs the token like quotes do.
- [ ] **Step 4:** `npm --prefix server test` → PASS.
- [ ] **Step 5:** Commit `feat: serve candle history and symbol search`.

### Task 4: Page logic

**Files:**
- Create: `frontend/src/lib/stock.js`
- Test: `tests/stock-page.test.mjs`

**Interfaces — Produces:**
- `parseQuery(search): {symbol, range}` — defaults `RELIANCE`, `6M`; symbol upper-cased; a symbol not matching `/^[A-Z0-9&_.-]{1,30}$/` becomes `null`; unknown range → `6M`. Widen the pattern if a test over `instruments.json` finds an allowlisted symbol it rejects.
- `toQuery({symbol, range}): string`
- `TIMEFRAMES: {range: string}` — `5m`, `30m`, `1d`, `1d`, `1w` for the five ranges.
- `themeInput(tokens: {paper, ink, accent, up, down, font}, isDark): {theme: {base, accent, font, colors: {background}}, upColor, downColor}`
- `createLatest(): (promise) => Promise` — resolves only for the newest call; older ones never settle.
- `fetchHistory(symbol, range, fetchImpl)`, `searchSymbols(q, fetchImpl)` — reject on `success: false`, with `status` on the error.
- `stateMessage({status, candles}): string | null` — 400 `Symbol not found`; empty `No candles for this range`; other failure `Chart unavailable`.

- [ ] **Step 1: Write the failing tests** for each line above, including every symbol in `instruments.json` passing `parseQuery`, `<img src=x>` giving `null`, and an older slow promise not overriding a newer one.
- [ ] **Step 2:** `node --test tests/stock-page.test.mjs` → FAIL.
- [ ] **Step 3:** Implement. Reuse `formatChange`, `staleLabel`, `fetchQuotes` from `js/market-api.js`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: add stock page logic`.

### Task 5: The page

**Files:**
- Create: `frontend/src/pages/stock.astro`
- Modify: `frontend/package.json`, `frontend/package-lock.json`, `market.html` (stock cards)
- Test: `tests/stock-page.test.mjs`

**Interfaces — Consumes:** everything from Task 4.

Layout and states are the spec's. Vela: `await import('@luxalgo/vela')`; confirm constructor options,
`createTheme`, timeframe strings, `setMarket`, `setTheme`, `destroy` and the `timezone` renderer option against
the installed `.d.ts` before writing, and ledger any difference. Time zone `Asia/Kolkata`.

- [ ] **Step 1:** Failing test: each `market.html` stock card is `<a class="stock-card" href="/stock.html?symbol=…">`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** `npm install --save-exact @luxalgo/vela@0.10.19 --prefix frontend`; write the page; link the cards (`encodeURIComponent`, keep their look).
- [ ] **Step 4:** Both test commands and `npm run build --prefix frontend` → PASS; record the built size of the Vela chunk, raw and gzipped; confirm no other page loads it.
- [ ] **Step 5:** Browser check against a fake Upstox: light, dark, phone width, search, range switch, unknown symbol, API down, attribution visible, no console errors. Screenshot for the owner.
- [ ] **Step 6:** Commit `feat: add the stock chart page`.
