# Stock Chart Vela Workspace (Stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/stock.html` runs Vela's workspace shell on the site's own market data and remembers the reader's work.

**Architecture:** A Vela `DataProvider` over `/api/market/history` and a static symbol list; a storage module
that gives each symbol its own drawings; the page swaps its single chart for `VelaWorkspace` and keeps its
heading, price and day figures.

**Tech Stack:** Astro, `@luxalgo/vela` 0.10.19 (`/workspace`), `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-30-stock-chart-toolbars-design.md`

## Global Constraints

- Branch `claude/general-session-chart-toolbars` (already created from the PR 563 head). No new dependency. No change under `server/`.
- No order placement, no Pine engine, no bundled crypto providers.
- Vela's attribution mark stays on.
- Library modules import nothing from `@luxalgo/vela` (root tests run without frontend dependencies): classes and `fetch`, storage and timers are passed in.
- Browser storage only; every read and write is guarded; one console warning on failure.
- Files under `frontend/src/lib/` have no DOM access.
- Tests: `node --test 'tests/*.test.mjs'`. Build: `npm run build --prefix frontend`.

## Departure from the spec as approved

Vela's `DataProvider` has no search method: it indexes `listSymbols()` and searches that. So the symbol list
is a static `/symbols.json` generated at site build from `server/src/market/instruments.json`
(`{symbol, name, kind}` only). Cost: a newly allowlisted symbol appears after the next site build.

## Review Focus

- Symbol changed while the previous load is still running: no drawing is saved under the other symbol (Task 2).
- Two charts on one symbol: editing one must not erase the other's drawings (Task 2).
- History reply 429 or 503 during a poll: bars stay, stale is reported, polling continues (Task 1).
- `?symbol=` not in the list: the page says "Symbol not found" and does not leave a blank chart (Task 4).
- Saved workspace names a symbol, URL names another: URL wins (Task 4).

---

### Task 1: Symbol list and data provider

**Files:**
- Create: `frontend/src/pages/symbols.json.js`, `frontend/src/lib/chart-provider.js`
- Modify: `frontend/src/lib/stock.js` (`TIMEFRAMES` unchanged, reused)
- Test: `tests/chart-provider.test.mjs`

**Interfaces:**
- Consumes: `fetchHistory(symbol, range, fetchImpl)`, `toBars(candles, range)` from `stock.js`.
- Produces: `createProvider({ fetchImpl, UnavailableError, onStatus, isHidden, schedule })` returns a Vela provider that also has `refresh(): void` and `find(symbol)`, a promise of the list entry or undefined.
  `onStatus({ symbol, timeframe, meta } | { symbol, timeframe, failed: true, status })`.
  `schedule(fn, ms) → cancel()`. `GET /symbols.json → [{symbol, name, kind}]`.

- [ ] **Step 1: Write the failing tests** (fake `fetch` by URL, fake `schedule` that records `fn`)
  - `listSymbols maps the site list`: entry `{symbol:'RELIANCE', name:'RELIANCE INDUSTRIES LTD', kind:'equity'}` becomes `[{ ticker: 'RELIANCE', description: 'RELIANCE INDUSTRIES LTD', type: 'equity' }]`; one fetch of `/symbols.json` across two calls.
  - `a failed symbol list is asked again`: first fetch rejects → second `listSymbols()` fetches again.
  - `each timeframe asks its range`: `'5'→1D`, `'30'→1M`, `'D'` and `'1D'→1Y`, `'W'` and `'1W'→5Y`.
  - `other timeframes are refused without a request`: `getBars('RELIANCE','60',{})` rejects with `UnavailableError` built from `{ reason: 'timeframe', finest: '5', default: 'D' }`; zero fetches.
  - `older than the range is empty`: `getBars(…, { to: firstTime - 1 })` → `[]`.
  - `from and limit are honoured`: `{ from: t2 }` drops earlier bars; `{ limit: 1 }` returns the newest.
  - `daily bars are stamped on their IST date` (output equals `toBars`).
  - `a refused request reports and rejects`: 429 → rejects, `onStatus` got `{ failed: true, status: 429 }`.
  - `two subscribers share one poll`: two `subscribe` calls on one key, one scheduled tick → one fetch, both get the newest bar.
  - `a poll sends only bars from the last one delivered on`.
  - `hidden tab does not poll; refresh() polls once visible`.
  - `a failed poll keeps polling`: tick 1 → 503, tick 2 → 200 delivers.
  - `unsubscribing the last listener cancels the timer`.
  - `indices have no volume`: `getSymbolInfo('NIFTY50')` for a `kind: 'index'` entry → `volume: false`.
- [ ] **Step 2: Run** `node --test tests/chart-provider.test.mjs` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** `getSymbolInfo` returns `{ ticker, timezone: 'Asia/Kolkata', timeframes: { finest: '5', default: 'D', list: ['5','30','D','W'] }, volume: kind !== 'index' }`. Poll interval constant `POLL_MS = 60_000`. `symbols.json.js` exports `GET()` mapping the imported allowlist and dropping `key`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat: feed Vela from the site market routes`

### Task 2: Saved work

**Files:**
- Create: `frontend/src/lib/chart-memory.js`
- Test: `tests/chart-memory.test.mjs`

**Interfaces:**
- Produces: `plainSymbol('NSE:TCS') → 'TCS'`;
  `createStorage(backing, warn) → { get(key), set(key, value), remove(key) }` (`backing` is `localStorage`-like or a getter that may throw);
  `createDrawingStore(storage) → { load(symbol): DrawingsDocument|null, save(symbol, doc): void }` under the key `blogspro-drawings:` followed by the plain symbol;
  `followDrawings(chart, store, peers: () => chart[]) → detach()`.

- [ ] **Step 1: Write the failing tests** (fake chart: `market.symbol`, `on`, `emit`, `drawings.toJSON/fromJSON`)
  - `blocked, full and absent storage never throw, and warn once`.
  - `damaged saved text loads as null`: `'{'`, `'[]'`, `{"version":2}`.
  - `attaching restores the symbol on screen`.
  - `created, edited, removed and history events save under that symbol`.
  - `nothing is saved between a symbol drop and the new market`: set `market.symbol` to the new symbol, emit `drawing:replaced {cause:'symbol'}`, emit `drawing:created` → both saved documents unchanged.
  - `the new market restores saved drawings and keeps ones made while loading`: union by `id`, then saved.
  - `a timeframe change does not reload drawings`.
  - `a save is copied to other charts showing the same symbol, and to no others`.
  - `after detach nothing is saved`.
- [ ] **Step 2: Run** `node --test tests/chart-memory.test.mjs` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** The "symbol on screen" is a closure value updated only by `market:changed`, never read from `chart.market` inside a save.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat: keep chart drawings per symbol`

### Task 3: Page logic for the shell

**Files:**
- Modify: `frontend/src/lib/stock.js`
- Test: `tests/stock-page.test.mjs`

**Interfaces:**
- Produces: `workspaceOptions({ query, provider, storage, theme }) → object`;
  `rangeFor(timeframe, current) → range`; `visibleWindow(range, lastTime) → {from, to}|null`.
- Removes: `chartOptions`, `sameCandles`, `followView`, `searchSymbols` and their tests.

- [ ] **Step 1: Write the failing tests**
  - `the shell opens the URL symbol on the site provider`: `symbol: 'nse:TCS'`, `timeframe: 'D'`, `providers.nse()` is the provider.
  - `shell options`: `layout: '1'`, `timeframes: ['5','30','D','W']`, `bottombar: false`, `sidebar: true`, `persist: 'blogspro-chart'`, `timezone: 'Asia/Kolkata'`, `drawings: { clearOnSymbolChange: true }`, no `engines`.
  - `no alerts bell`: `'alerts'` is in neither topbar side; `left` is `['symbol','compare','timeframes','style','layout','indicators','undo-redo']`, `right` is `['panels','screenshot','fullscreen']`.
  - `a timeframe keeps a range that uses it`: `rangeFor('D','6M') === '6M'`, `rangeFor('D','5Y') === '1Y'`, `rangeFor('W','1D') === '5Y'`.
  - `range windows`: `1M`/`6M`/`1Y` span 30/183/365 days ending at `lastTime`; `1D` and `5Y` → `null`.
- [ ] **Step 2: Run** `node --test tests/stock-page.test.mjs` — Expected: FAIL on the missing exports.
- [ ] **Step 3: Implement** the three functions.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** (with Task 4, since removing exports breaks the old page).

### Task 4: The page

**Files:**
- Modify: `frontend/src/pages/stock.astro`
- Test: `tests/stock-page.test.mjs`

**Interfaces:**
- Consumes: everything produced by Tasks 1–3.

- [ ] **Step 1: Replace the two source tests** (hidden legend rule, old toolbar) with: `the page runs the workspace shell and leaves legend buttons visible`: source imports `@luxalgo/vela/workspace`, does not match `vela-ind-close`, has no `data-search`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Load `@luxalgo/vela` (`DataUnavailableError`) and `@luxalgo/vela/workspace` dynamically.
  - `await provider.find(symbol)` before constructing; unknown or null symbol → message `Symbol not found`, shell opened on `RELIANCE` is not substituted silently. A symbol list that fails to load → `Chart unavailable`.
  - After construction call `ws.active.setSymbol` with the URL symbol prefixed `nse:` and `setTimeframe`, so the URL wins over saved state.
  - For every cell now and on `cell:created`: `renderer.set({ timezone: 'Asia/Kolkata', countdown: false })`, `followDrawings`, and on `market:changed` sync heading if the cell is active; detach on `cell:destroyed` and before `destroy()`.
  - `cell:active` and the active cell's market change: update heading, price, figures, range buttons, and `history.replaceState` with `toQuery`.
  - Range buttons: set the active cell's timeframe, then `chart.setVisibleRange(visibleWindow(...))` once its market has landed.
  - `popstate`, colour-scheme change (`ws.setTheme`), `visibilitychange` (`provider.refresh()` and the quote).
  - `onStatus` for the active symbol and timeframe drives the existing `data-asof` text.
  - Chart container `h-[520px] sm:h-[640px]`. Remove the search box.
- [ ] **Step 4: Run** `node --test 'tests/*.test.mjs'` — Expected: PASS. Then `npm run build --prefix frontend` — Expected: success and `frontend/dist/symbols.json` exists.
- [ ] **Step 5: Commit** `feat: run the Vela workspace on the stock page`

### Task 5: Browser check and spec follow-up

**Files:**
- Modify: the spec's "Unverified" section

- [ ] **Step 1:** Serve the build with fake market data (reuse the session's `preview-market.mjs` approach; recreate it in the scratchpad if gone).
- [ ] **Step 2:** In the browser: draw, add two indicators, change symbol and back, change timeframe, open a 4-chart layout with one symbol twice, remove all drawings, reload; then light, dark, 390 px width; then block storage and force a 429. Expected: every Review Focus behaviour holds, no console errors beyond the intended warnings.
- [ ] **Step 3:** Answer each "Unverified" item in the spec with what was observed; report added page weight (`du -sh frontend/dist/_astro` against the PR 563 build).
- [ ] **Step 4:** Any failure becomes a failing test, then a fix.
- [ ] **Step 5: Commit** `docs: record stock workspace check results`
