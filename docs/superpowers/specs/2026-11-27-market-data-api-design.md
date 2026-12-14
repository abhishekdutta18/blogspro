# Read-only market data API (design)

Status: approved 2026-11-27. Date: 2026-11-27.

## Intent

Show read-only market data in the BlogsPro UI without spending Cloudflare Workers requests (100k a day limit). Personal trading lives on a separate site.

## Goals

- Per-stock quote, day range, volume and historical candles.
- Indices, commodities, currencies, global markets, market status.
- Live ticks.
- Every figure carries its source and timestamp.

## Non-goals and anti-goals

- No order placement, modification or cancellation.
- No portfolio, holdings or funds (private account data on a public page; my call).
- Never show generated or hardcoded figures as market or economic data.
- Never send the Upstox token to a browser.
- BlogsPro traffic must not degrade the trading site.

## Constraints

- Runs in the existing VPS Node service (`server/`, Node >= 22.13, nginx in front, Cloudflare DNS proxy).
- The service has no npm dependencies today.
- `server/src/app.js` and `server/src/config.js` have uncommitted kundli work. Build in a separate worktree and reconcile after that work lands.
- **Launch blocker:** written confirmation from Upstox that public display is allowed, including exchange redistribution terms. None found yet.

## Approaches

| Approach | Trade-off | Verdict |
|---|---|---|
| Cloudflare Worker (today) | No server work; counts against 100k a day | Rejected by owner |
| Static JSON from GitHub Actions | No server; minutes stale, no live ticks | Rejected |
| Browser calls Upstox | No server; exposes the token | Rejected |
| Routes in the VPS service | Shared cache, secrets stay server-side; VPS carries the load | **Chosen** |

## Design

Code lives in `server/src/market/` with one route file, `server/src/routes/market.js`, following the kundli route pattern.

| Route (GET only) | Returns | Shared cache |
|---|---|---|
| `/api/market/quotes?symbols=` | Price, change, day range, volume | 15 s |
| `/api/market/history?symbol=&range=` | Candles | 1 h; today's candles 60 s |
| `/api/market/status` | Exchange open or closed | 60 s |
| `/api/market/global` | Global indices | 60 s |
| `/api/market/stream?symbols=` | Server-sent events with live ticks | none |

Response envelope: `{ success, data, error, meta: { source, asOf, stale } }`.

- `range` is one of `1d`, `1m`, `6m`, `1y` (my call).
- `stale` means the last refresh failed. A closed market with a successful refresh is not stale.
- Per-visitor limit: 120 requests a minute (my call).

- **Auth:** Upstox Analytics Token in `/etc/blogspro-api.env` (`UPSTOX_ANALYTICS_TOKEN`). Without it the routes answer 503 and the rest of the service keeps working. Warn 30 days before the 1-year expiry.
- **Symbols:** an allowlist file mapping ticker to Upstox instrument key (equities use ISIN), generated from Upstox's instrument file. Unknown symbols get 400.
- **Upstream calls:** batched, one in flight per cache entry. On HTTP 429 back off and serve the last good data.
- **Failure:** serve the last good data with `stale: true`; with none, answer 503. No invented fallback.
- **Cache headers:** `sendJson` forces `no-store`, so market routes need their own helper.
- **Visitor limits:** `clientIp` reads `X-Real-IP`. Behind Cloudflare that is an edge address unless nginx restores it from `CF-Connecting-IP`, trusted only from Cloudflare ranges. Verify on the VPS first.
- **Global markets (my call):** Upstox where it covers them, otherwise Yahoo from the server, labelled as the source. Yahoo's terms are unverified.
- **Live ticks:** one Upstox websocket per service, relayed as server-sent events. The feed is protobuf, so this adds the first npm dependency. nginx needs buffering off for the stream, plus a heartbeat under 30 s. Cap open streams; browsers fall back to polling.
- **UI:** `market.html`, `js/market-data.js`, the market sections of `js/init.js`, and `js/health.js` move to same-origin routes. Poll only while the tab is visible. Show the timestamp and a stale label.
- **Calendar:** no verified source. The UI shows "unavailable" and the generated India series and hardcoded events are removed.
- **Unchanged:** crypto from CoinGecko; `scripts/lib/data-fetchers.js` keeps using the stable Worker until a later change.

## Delivery order

1. Quotes, status, allowlist, UI switch, calendar fallback removal.
2. History.
3. Global markets, commodities, currencies.
4. Live stream.

Each step ships with tests in `server/test/` against a fake `fetch`. Retire a Worker only after nothing calls it.

## Verify during planning

- Exact Upstox paths and response fields for quotes, history, status and the v3 feed.
- Upstox rate limits, and whether the trading site's app shares them on one account.
- Which MCX, currency and global instruments the token can read.
- Cloudflare behaviour for long-lived streams on this zone.

## Left to the builder

Module split, the starting allowlist (at least every symbol the UI shows today), and stream caps.
