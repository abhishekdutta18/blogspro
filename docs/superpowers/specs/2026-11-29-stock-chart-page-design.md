# Stock chart page — design

Date: 2026-11-29 · Status: approved · Builds on `2026-11-27-market-data-api-design.md` (delivery step 2, History)

## Intent

A reader opens `/stock.html?symbol=RELIANCE` and sees that script's price and candle chart, in the theme
blogspro.in serves today. Read-only.

**Not in scope:** order placement, live ticks, pre-built pages per symbol, drawing or indicator toolbars,
changes to the homepage or its navigation, global/commodity/currency instruments.

## Approaches

| Approach | Trade-off | Outcome |
|---|---|---|
| Vela from npm, bundled by Astro, loaded only on this page | Pinned and served from our domain; one new dependency | **Chosen by the owner** |
| Vela's prebuilt script from a public CDN | No build change; third-party code runs on the site | Rejected |
| One pre-built page per symbol | 3,724 pages for data that changes daily | Rejected |

## Page

```
site header
SYMBOL  Name                          price  ▲ change%
[symbol search]                       1D 1M 6M 1Y 5Y
[ Vela candles + volume, with Vela's credit mark ]
open · high · low · volume            Source · Updated hh:mm IST
```

- `frontend/src/pages/stock.astro`, logic in `frontend/src/lib/`, using `BaseLayout`.
- No `symbol` parameter: `RELIANCE`. No `range`: `6M`. Both are kept in the URL.
- `@luxalgo/vela` pinned to an exact version (`0.10.19`), imported only by this page.
- Theme built from the site's CSS tokens (`--paper`, `--ink`, `--rule`, `--up`, `--down`), re-applied when
  the system switches light/dark. Times shown in `Asia/Kolkata`.
- Vela's attribution mark stays on (its NOTICE file requires visible credit).
- Header price comes from `/api/market/quotes`. `1D` and the price refresh every 60 s while the tab is visible.
- Stock cards on `market.html` link to this page.
- States: loading; unknown symbol; no candles for the range; unavailable. A failed refresh keeps the last
  chart and labels it stale.

## API

Both routes use the existing envelope and per-address limit.

`GET /api/market/history?symbol=&range=` →
`data: {symbol, name, kind, range, candles: [{time, open, high, low, close, volume}]}`,
`time` in epoch milliseconds, oldest first.

| Range | Candles | Upstox v3 route | Cache |
|---|---|---|---|
| 1D | 5 minutes | intraday; when empty, the latest session from the last 10 days | 60 s |
| 1M | 30 minutes | historical | 1 h |
| 6M, 1Y | 1 day | historical | 1 h |
| 5Y | 1 week | historical | 1 h |

Longer ranges end at the last candle Upstox's historical route returns; the header price is the current one.
Rows with a missing or non-numeric price are dropped.

`GET /api/market/search?q=` → up to 10 allowlisted `{symbol, name, kind}`, symbol-prefix matches first, then
name matches. Served from memory; no Upstox call.

## Protecting the Upstox quota

History costs one upstream call per symbol and range, and Upstox allows 2,000 standard-API calls per
30 minutes (50/s, 500/min), per API and user.

- Our history calls are capped at 1,500 per 30 minutes and 300 per minute; 300 of the 30-minute allowance is
  reserved for the default UI symbols.
- Each address may make 30 history requests per minute and 200 per 30 minutes.
- Upstox calls are also capped at 25 per second.
- The cache holds at most 500 symbol-and-range entries, dropping the least recently used.
- At the cap: cached candles are served as stale; otherwise 503.

Accepted limit: a client using many addresses can still exhaust the allowance for uncached, non-default
symbols for up to 30 minutes.

## Tests

- `server/test/`: range-to-route mapping, ordering and field conversion, empty intraday fallback, caching,
  budget and reservation, limits, bad input, search ranking. Fake `fetch` throughout.
- `tests/`: URL parameters, theme construction, state messages. `astro build` passes.
- Browser check with fake data: light, dark, phone width.

## Branch and release

- New branch from the live base (`claude/hourly-briefings-on-site`, PR 550), carrying the market API commits.
  `server/`, `js/` and `market.html` have identical tree versions there and on `main`.
- Local `git fetch` fails on a stray ref file; removing it needs the owner's OK before the branch is made.
- Nothing deploys automatically. Public display still needs Upstox's written permission.

## Unverified

- That the Analytics Token reads both candle routes (the docs list Historical Data, not the routes by name).
- Added page weight (Vela's prebuilt script is 1.4 MB minified; the bundled size is unmeasured).
- How closely Vela's theme object can match the site's fonts.

## Left to the builder

File names inside `frontend/src/lib/`, exact wording of states, search debounce.
