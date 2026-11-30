# Stock chart: full Vela workspace — design

Date: 2026-11-30 · Status: approved · Builds on `2026-11-29-stock-chart-page-design.md` (PR 563)

## Intent

`/stock.html` uses Vela's features as fully as the site's own data allows. Owner's words: "use full of vela
features". This replaces the earlier toolbar-only draft of this file.

**Goals:** Vela's workspace shell on the page, fed only by `/api/market`; every feature that works on that
data; work remembered in the reader's browser.

**Non-goals:** order placement, accounts or server-side saving, share links, third-party data feeds.

**Anti-goals:** a drawing showing on the wrong symbol; the chart breaking the history rate limits; the page
stopping because storage is blocked or damaged.

## Approaches

| Approach | Trade-off | Outcome |
|---|---|---|
| A. Single chart, Vela's drawing bar, our own Indicators menu | Keeps the page as it is; only two features | Chosen first, then replaced |
| B. Vela's workspace shell with a data provider for our API | Nearly all features; page logic reworked, more history calls, size unmeasured | **Chosen by the owner** ("full features") |
| C. Drawing bar only | Smallest | Rejected |

## Features

| Feature | Needs | Stage |
|---|---|---|
| Drawing tools, indicator picker, chart types, settings | browser only | 1 |
| Undo and redo, object tree, data window, right-hand sidebar | browser only | 1 |
| Screenshot, full screen, keyboard shortcuts, context menus, phone layout | browser only | 1 |
| Symbol search, compare symbols, 5m / 30m / 1D / 1W, multi-chart layouts and sync | our data provider | 1 |
| Saved workspace | browser storage | 1 |
| Other timeframes, bottom bar with its range chips and clock | new server routes | 2 |
| Bar replay | a control we build; the docs read so far show it in code only | 2 |
| Live ticks and countdown | live feed (the separate live tick piece) | later |
| Pine Script, script indicators and their alerts | `@luxalgo/vela-pinets`, AGPL-3.0 | owner's decision, out by default |
| Binance, Coinbase, Hyperliquid feeds | readers' browsers calling third parties | out; belongs to the global instruments piece |

This is now a project, delivered stage by stage. Stage 2 gets its own design.

## Stage 1

```
site header
SYMBOL  Name                                        price  change
[1D 1M 6M 1Y 5Y]
[ symbol · compare · timeframe · style · layout · indicators · undo  | shot · full ]
[draw][ one or more charts                                         ][panels]
open · high · low · volume                                  Source · Updated
```

- `new VelaWorkspace(...)` replaces the single `Vela` chart. Starts with one chart.
- The page's search box goes; Vela's symbol search replaces it.
- Range buttons stay until stage 2: each sets the active chart's timeframe and visible window.
- Heading, price, day figures and the URL follow the active chart. `?symbol=&range=` links keep working and
  win over the saved symbol.
- Bottom bar off (its chips use timeframes the server does not serve). Alerts bell off until something can
  raise an alert.
- Theme from the site's tokens, re-applied on light/dark change. Vela's attribution stays on.

### Data provider

| Vela asks | Site call |
|---|---|
| symbol list (Vela searches it itself) | static `/symbols.json`, built from the server's allowlist; changed after approval, see the plan |
| bars at 5m, 30m, 1D, 1W | `/api/market/history` with range 1D, 1M, 1Y, 5Y |
| older bars | answered empty: history ends where the range ends |
| any other timeframe | refused as unavailable; Vela shows its notice |
| live updates | our own 60 s poll, only while the tab is visible; one call per distinct symbol and timeframe |

No server change. The existing limit (30 history requests a minute per address) stays; a refused call keeps
the bars on screen and marks them stale.

### What is remembered

Browser `localStorage` only, through our own storage adapter so failures are caught.

- The workspace state Vela writes: layout, charts, indicators, settings, favourites.
- Drawings per symbol: removed on a symbol change and restored from that symbol's saved copy, filed under
  the symbol they were drawn on.
- Blocked, full or damaged storage: the chart works, nothing is remembered, one console warning.

### Code

- `frontend/src/lib/chart-provider.js`: the data provider, `fetch` passed in.
- `frontend/src/lib/chart-memory.js`: storage adapter and per-symbol drawings, storage passed in.
- `frontend/src/lib/stock.js`: shell options; helpers the shell makes redundant are removed.
- `frontend/src/pages/stock.astro`: the shell, heading and URL sync.

No new dependency.

### Tests

- `tests/`, written first: provider mapping, refusals, polling and rate-limit replies; storage adapter and
  per-symbol drawings with damaged and throwing storage.
- `astro build` passes; added page weight is measured and reported.
- Browser check with fake data: draw, add indicators, change symbol, timeframe and layout, reload; light,
  dark, phone width.

## Unverified, to settle early in the build

- How per-symbol drawings combine with the drawings inside Vela's saved workspace, including symbol sync.
- Whether a colour changed in Vela's settings overrides the site theme after a light/dark switch.
- Whether any built-in indicator can raise alerts.
- How often Vela asks the provider for bars besides our poll.

## Release

Own branch from the PR 563 head, separate pull request. Nothing deploys automatically. Public display still
needs Upstox's written permission.

## Calls made by the builder, open to change

- Pine Script out: AGPL-3.0 puts source-sharing duties on a site that ships it.
- All of Vela's layouts offered, within the existing rate limit.
- History stays short until stage 2: 5m holds one session and daily holds one year, so long averages are
  partly or wholly blank.
