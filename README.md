# BlogsPro

BlogsPro ([blogspro.in](https://blogspro.in)) publishes market research on Indian and global markets. An AI
pipeline writes three market editions a day, a daily strategy note on NSE trading days and a weekly review.
The homepage shows live market data that scheduled jobs collect.

This README describes what the code in this repository does today. Where the code and older docs disagree,
the code wins, and the [Known gaps](#known-gaps) section lists what is still unclear.

## How it fits together

```mermaid
flowchart LR
  subgraph GH[GitHub Actions]
    CI[BlogsPro CI · test, build, deploy]
    WK[Worker deploys]
    JOBS[Scheduled jobs · Sentry, Upstox, market sync]
  end
  subgraph VPS[Oracle VPS]
    NGINX[nginx · /var/www/blogspro]
    API[blogspro-api · Node + SQLite]
    TIMERS[systemd timers · pulse + data jobs]
  end
  CF[Cloudflare Workers · auth relay, SEO, newsletter, pulse, KV cache, Upstox, Sentry]
  AI[AI providers · Groq, Gemini, Vertex AI, Cerebras, others]
  SRC[Market data · Yahoo, NSE, RBI, CCIL, MoSPI, Wickline]

  CI -- rsync over SSH --> NGINX
  WK --> CF
  TIMERS -- pages and data files --> NGINX
  TIMERS --> AI
  TIMERS --> SRC
  TIMERS -- /api/service/data --> API
  CF -- /api/service/data --> API
  NGINX --> API
```

- **Website:** a static [Astro](https://astro.build) site in `frontend/`, plus a few older hand-written pages
  (`account.html`, `admin.html`, `dashboard.html` and the `js/` and `css/` folders). nginx serves them from
  the VPS.
- **API:** `server/` is a small Node service backed by SQLite. It handles sign-in, the admin area, market data
  from Upstox, and a document store that the pipeline and the workers use. It replaced Firebase/Firestore.
- **Content pipeline:** `scripts/generate-institutional-tome.js` runs on the VPS from systemd timers. It
  writes the editions, then `run-pulse.sh` rebuilds the static pages and sitemap and copies the web root to
  the web server.
- **Homepage data:** separate VPS timers fetch prices, policy data, bond yields, movers and forecasts into
  `data/*.json` files that the homepage loads in the browser.
- **Edge:** Cloudflare Workers handle the OAuth relay, SEO, the newsletter, KV caching and a few other jobs.

## Repository layout

| Path | What it holds |
|------|---------------|
| `frontend/` | Astro site (Astro 7, Tailwind 3): `src/pages`, `src/components`, `src/lib`. Builds to `frontend/dist`. |
| `server/` | `blogspro-api`: HTTP routes in `src/routes`, market data in `src/market`, SQLite in `src/db`. `deploy/` has the systemd unit, nginx config and an env example. |
| `scripts/` | Pipeline entry points (`generate-institutional-tome.js`, `build-static.js`, `generate-sitemap.js`, data jobs) and shared code in `scripts/lib/`. |
| `scripts/lib/market-edition/` | The edition pipeline: editions, holidays, market events, calendar store, PDF output. |
| `deploy/vps/` | systemd units and timers, `run-pulse.sh` and `run-data.sh`. Its [README](deploy/vps/README.md) is the operations guide. |
| `api/`, `workers/`, `scripts/*-worker.js` | Cloudflare Worker sources. |
| `wrangler*.toml` | Worker configs. `wrangler.toml` holds several environments (`kv-cache`, `pulse`, `newsletter`, `mirofish`). |
| `tests/` | Node test runner tests (`*.test.mjs`) for the pipeline, charts, data jobs and workers. |
| `js/`, `css/`, root `*.html` | Older static pages. CI deploys `account.html`, `admin.html`, `dashboard.html`, `endpoints.js`, `logo-crop.png`, `js/` and `css/`. |
| `briefings/`, `articles/`, `p/` | Generated content. |
| `.github/workflows/` | CI, deploys and scheduled jobs (see [CI and deployment](#ci-and-deployment)). |

## Local development

### Prerequisites

- Node.js 24 (CI uses 24; `server/` needs at least 22.13)
- Python 3.12, only for `scripts/test_recover_articles.py`

### Install

```bash
PUPPETEER_SKIP_DOWNLOAD=true npm ci --ignore-scripts   # root: pipeline and tests
npm ci --prefix frontend                               # Astro site
npm ci --prefix server                                 # API
```

This matches what CI runs. `PUPPETEER_SKIP_DOWNLOAD` stops puppeteer downloading Chrome; PDF output looks for
a browser at run time instead (see [PDF copies](deploy/vps/README.md#pdf-copies)).

### Run the site

```bash
npm run dev --prefix frontend      # Astro dev server
npm run build --prefix frontend    # static build into frontend/dist
```

### Run the API

The API reads its settings from the environment (`/etc/blogspro-api.env` in production). For a local run over
plain http:

```bash
cd server
DB_PATH=./blogspro.db INSECURE_COOKIES=1 npm start   # listens on 127.0.0.1:8787
```

Sign-in providers, the service API and the market routes stay off until their settings are filled in (see
[Configuration](#configuration)).

### Generate content by hand

```bash
node scripts/generate-institutional-tome.js --freq=hourly --type=briefing --force --edition=morning
node scripts/generate-institutional-tome.js --freq=daily --type=article --force
node scripts/generate-institutional-tome.js --freq=weekly --type=tome --force
```

These need AI provider keys, and `BLOGSPRO_SERVICE_TOKEN` if the run should save to the API. Every AI call
goes through a token budget (`scripts/lib/token-budget.js`); `npm run token-report` shows the spend.

## Tests

CI runs these on every push and pull request to `main`:

```bash
node --test 'tests/*.test.mjs'                      # pipeline, charts, data jobs, workers
npm test --prefix server                            # API
python3 -m unittest scripts/test_recover_articles.py
npm run build --prefix frontend                     # the site must build
```

Narrower suites from the root `package.json`:

| Script | Covers |
|--------|--------|
| `npm test` | `scripts/lib/__tests__` |
| `npm run test:market-edition` | editions, NSE holidays, market calendar |
| `npm run test:ai-fleet` | AI provider routing and errors |
| `npm run test:charts` | chart engine |
| `npm run test:reports` | token budget and research reports |
| `npm run test:briefings`, `test:seo`, `test:pdf` | briefings feed, SEO, PDF output |
| `npm run test:smoke` | Playwright smoke tests (needs browsers installed) |

## CI and deployment

**BlogsPro CI** (`deploy.yml`) is the main workflow. On a pull request it installs, tests and builds. On a push
to `main` it also deploys: it copies `frontend/dist` and the older pages to the VPS with rsync over SSH, then
checks that the home page, sign-in page and key scripts answer. It leaves `sitemap.xml` and `robots.txt`
alone, because the VPS pipeline owns them.

The content pipeline and homepage data jobs do not run in GitHub Actions. They run from systemd timers on the
VPS; [deploy/vps/README.md](deploy/vps/README.md) has the schedules, install steps and troubleshooting.

Other workflows:

| Workflow | Trigger | Does |
|----------|---------|------|
| Deploy Auth / KV Cache / Newsletter / SEO / Sentry Webhook / Upstox Worker | push to `main` touching that worker, or by hand | deploys one Cloudflare Worker with wrangler |
| Deploy Swarm 4.0 hierarchy (`deploy-pulse.yml`) | push to `main` touching `scripts/` or a Wrangler file, or by hand | redeploys the legacy swarm Workers, then starts an hourly swarm run |
| PR tests | pull requests | `npm test` and the chart tests |
| Smoke Tests | after BlogsPro CI finishes on `main`, or by hand | Playwright smoke tests |
| Market Data Auto-Sync | daily 23:00 UTC | `scripts/sync-market-data.cjs` |
| Upstox Read-Only Snapshot | weekdays 03:30 and 10:00 UTC | `scripts/fetch-upstox-read-only.js` |
| NSE holiday circular | by hand | loads the NSE holiday list on the VPS from a circular link |
| Manual Terminal Dispatch | daily, weekly and monthly crons, or by hand | dispatches research runs from GitHub Actions |
| Sentry Self-Healing Monitor / Error Auto-Resolver | every 6 hours / hourly | Sentry issue triage |
| Prewarm KV, Institutional Research / Trials, Secret Synchronizer, Dependabot auto-approve | various | supporting jobs |

## Configuration

Never commit real values. The names below come from the code and workflow files; the templates are
`server/deploy/blogspro-api.env.example` and `.dev.vars.example`.

**API (`server/`)**

| Variable | Purpose |
|----------|---------|
| `SITE_ORIGIN`, `EXTRA_ORIGINS` | allowed origins (default `https://blogspro.in`) |
| `HOST`, `PORT`, `DB_PATH` | listen address (default `127.0.0.1:8787`) and SQLite file |
| `ADMIN_EMAILS` | verified addresses that get admin |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | OAuth sign-in |
| `OAUTH_BRIDGE_ORIGIN`, `OAUTH_BRIDGE_SECRET` | relay mode, where the auth worker holds the OAuth secrets |
| `SERVICE_TOKEN` | bearer token for `/api/service/*` (32+ characters; off when unset) |
| `AUTHENTIK_PROXY_SECRET`, `AUTHENTIK_ADMIN_GROUP` | Authentik sign-in for the admin group |
| `UPSTOX_ANALYTICS_TOKEN`, `UPSTOX_ANALYTICS_TOKEN_EXPIRES` | read-only market data for `/api/market/*` |
| `INSECURE_COOKIES` | `1` only for local http testing |

**Pipeline and workers**

| Group | Variables |
|-------|-----------|
| Document store | `BLOGSPRO_API_URL`, `BLOGSPRO_SERVICE_TOKEN` (same value as the API's `SERVICE_TOKEN`) |
| AI providers | `GROQ_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `CEREBRAS_API_KEY`, `SAMBANOVA_API_KEY`, `MISTRAL_API_KEY`, `OPENROUTER_API_KEY`, `HF_TOKEN`, `QWEB_API_KEY`, `TOGETHER_API_KEY`, `DEEPINFRA_API_KEY`, `KIMI_API_KEY` |
| Budget and pacing | `TOKEN_BUDGET_HOURLY_RUN`, `TOKEN_BUDGET_DAILY_RUN`, `TOKEN_BUDGET_WEEKLY_RUN`, `TOKEN_BUDGET_DAY`, `TOKEN_LEDGER_FILE`, `AI_PACE_TPM`, `REPORT_ENGINE`, `EDITION_PDF`, `PDF_CHROME_PATH` |
| Alerts and email | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `SLACK_WEBHOOK_URL`, `RESEND_API_KEY`, `NEWSLETTER_SECRET` |
| Monitoring | `SENTRY_DSN`, `SENTRY_AUTH_TOKEN` |
| Workers | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SWARM_INTERNAL_TOKEN` |
| Deploy | `ORACLE_SSH_KEY` or `VPS_SSH_KEY`, `VPS_KNOWN_HOSTS` |
| Data jobs | `WICKLINE_URL`, `WICKLINE_TOKEN`, `UPSTOX_ACCESS_TOKEN` |

On the VPS the pipeline reads its secrets from `/var/www/blogspro/.env`, which the sync to the web server
excludes. Worker secrets are set with `wrangler secret put` ([PROD_DEPLOYMENT.md](PROD_DEPLOYMENT.md)).

## Other docs

- [deploy/vps/README.md](deploy/vps/README.md): VPS timers, editions, token budget, homepage data jobs
- [CLAUDE.md](CLAUDE.md): notes for coding agents working in this repo
- [PROD_DEPLOYMENT.md](PROD_DEPLOYMENT.md): worker secrets
- [SECURITY.md](SECURITY.md), [SENTRY_TRACKING.md](SENTRY_TRACKING.md), [NEWSLETTER_SETUP.md](NEWSLETTER_SETUP.md)

## Known gaps

These are things the code does not settle. They are listed so nobody relies on them by mistake.

- **Firebase leftovers.** The site and pipeline no longer use Firestore (`scripts/lib/vps-store.js` replaced
  it, and `scripts/build-static.js` reads from it), but some files still mention Firestore: `AGENTS.md`,
  `k8s/k8s-secrets.yaml`, the PR template and a note in `deploy/vps/README.md` about page builds.
- **Kubernetes and GKE.** `k8s/`, `Dockerfile` and a GKE hand-off in `institutional-research.yml` exist, but no
  deploy workflow applies them. They look unused. Whether a cluster still exists was not checked: that needs
  access to the Google Cloud project.
- **mirofish.** The `blogspro-mirofish` Worker is live: `deploy-pulse.yml` redeploys it on most pushes to `main`
  (see "What is deployed today" below). The Python service in `mirofish/` and `deploy/cloud-run-mirofish.yaml`
  are a separate matter, and whether a Cloud Run service still runs them was not checked.
- **GitHub Pages is still switched on.** GitHub's own "pages build and deployment" run starts on every push to
  `main` and fails, because the site now lives on the VPS. It does not affect the live site, but it adds a red
  run to each push. Turning Pages off in the repository settings stops it.
- **AGENTS.md and CLAUDE.md** still mention GitHub Pages hosting, and CLAUDE.md names a `seo-build.yml`
  workflow that does not exist.
- **Old files at the root.** Zip files, `*.txt` history dumps, `pulse.pid`, `test-gemini-*.mjs`, `scratch/` and
  a sample PDF are committed but not used by the build or CI.
- **Licence.** There is no `LICENSE` file. The previous README said MIT; until a licence file is added, the
  code has no stated licence.

## Full reference

The sections above give the overview. The sections below are a detailed reference, written from the code as it stands in December 2026. Each one can be read on its own.

- [API reference (`server/`)](#api-reference-server)
- [Content and data pipeline (`deploy/vps/` and `scripts/`)](#content-and-data-pipeline-deployvps-and-scripts)
- [Website reference (`frontend/` and the legacy pages)](#website-reference-frontend-and-the-legacy-pages)
- [Cloudflare Workers reference (`api/`, `workers/` and `scripts/*-worker.js`)](#cloudflare-workers-reference-api-workers-and-scripts-workerjs)
- [CI and deployment reference (`.github/workflows/`)](#ci-and-deployment-reference-githubworkflows)
- [Repository map, tests and tooling](#repository-map-tests-and-tooling)

## API reference (`server/`)

The VPS API is a small Node service called `blogspro-api`. It replaced Firebase Auth and Firestore for the
site: it holds the user accounts, the sign-in sessions, the content collections the admin pages edit, the
newsletter subscriber list and the read-only market data behind the stock pages. It has no framework. It is
built on `node:http`, `node:sqlite` and `node:crypto`, and it has no runtime dependencies outside Node itself.

### Requirements and how it starts

- **Node:** 22.13 or newer (`engines` in `server/package.json`). It needs `node:sqlite`, which still prints an
  experimental warning, so every start command passes `--disable-warning=ExperimentalWarning`.
- **Start:** `npm start` in `server/` runs `node --disable-warning=ExperimentalWarning index.js`.
- **Tests:** `npm test` in `server/` runs `node --test 'test/**/*.test.mjs'`.

`server/index.js` does the following when it starts:

1. Reads its settings from the environment through `src/config.js` (see the table below).
2. Opens the SQLite database at `DB_PATH` and creates the tables if they are missing.
3. Builds the user, session and document stores, the rate limiters, the Authentik gate (only when
   `AUTHENTIK_PROXY_SECRET` is set) and the market services (only when `UPSTOX_ANALYTICS_TOKEN` is set).
4. Listens on `HOST:PORT`, which defaults to `127.0.0.1:8787`. Each request has a 30-second timeout.
5. Logs a warning when `ADMIN_EMAILS` is empty, when Google or GitHub sign-in is not configured, and when the
   Upstox token is missing or will expire within 30 days. The expiry check repeats once a day.
6. Deletes expired sessions once an hour.
7. On `SIGTERM` or `SIGINT`, stops accepting connections, closes the database and exits.

It only ever listens on loopback. nginx on the same machine forwards `/auth/` and `/api/` to it (see
[Deploying the API](#deploying-the-api)).

### Source files

| File | Lines | What it does |
| --- | ---: | --- |
| `index.js` | | Entry point: config, database, timers, listen, shutdown. |
| `src/app.js` | 90 | Builds the request handler and decides which route group gets a request. |
| `src/config.js` | 87 | Reads and checks environment variables. |
| `src/http.js` | 92 | JSON replies, body parsing, redirects, the CSRF origin check, client IP, rate limiter, logging. |
| `src/db.js` | 46 | Opens SQLite in WAL mode and creates the three tables. |
| `src/users.js` | 113 | Account storage, roles, profile field checks, the admin allow-list rule. |
| `src/sessions.js` | 60 | Session tokens and the `bp_sid` cookie. |
| `src/passwords.js` | 42 | scrypt password hashing and checking. |
| `src/documents.js` | 72 | Firestore-like collections stored as JSON rows. |
| `src/permissions.js` | 31 | Who may read and write which collection. |
| `src/oauth.js` | 195 | Google and GitHub authorization-code flow. |
| `src/bridge.js` | 54 | Signed sign-in assertions passed from the Cloudflare auth worker. |
| `src/authentik.js` | 41 | Trusts Authentik's forward-auth headers when nginx vouches for them. |
| `src/routes/auth.js` | 215 | `/auth/*` routes. |
| `src/routes/data.js` | 133 | `/api/data/*`, `/api/public/data/*` and `/api/subscribe`. |
| `src/routes/service.js` | 90 | `/api/service/data/*` for the pipeline and the workers. |
| `src/routes/market.js` | 107 | `/api/market/*`. |
| `src/market/*` | | Upstox client, caches, call budget, instrument allowlist and search. |
| `scripts/set-role.mjs` | | Sets a user's role from the VPS shell. |
| `scripts/build-instruments.mjs` | | Rebuilds `src/market/instruments.json` from Upstox's instrument file. |
| `deploy/*` | | systemd unit, env file template and nginx snippets. |

### How a request is routed

`src/app.js` tries the route groups in a fixed order. The order matters, because some groups skip checks that
later ones apply.

1. `GET /api/health` answers `{"ok": true}` straight away. It needs no sign-in.
2. **Service routes** (`/api/service/...`) come next. They authenticate with a bearer token, not a cookie, so
   they skip the browser CSRF check on purpose.
3. **Market routes** (`/api/market/...`) are GET-only and change nothing, so they also come before the CSRF
   check.
4. **The CSRF check** runs for everything else. `GET`, `HEAD` and `OPTIONS` always pass. Any other method must
   carry an `Origin` header that is one of the allowed origins: `SITE_ORIGIN` plus any listed in
   `EXTRA_ORIGINS`. A request without a matching `Origin` gets `403`.
5. **Auth routes** (`/auth/...`).
6. **Data routes** (`/api/data/...`, `/api/public/data/...`, `/api/subscribe`).
7. Anything left is a `404`.

Before routing, the handler reads the `bp_sid` cookie, looks up the session and attaches the signed-in user,
if any, to the request context. Errors thrown as `HttpError` become a JSON body of the form
`{"error": "{message}"}` with the error's status. Any other error is logged with its stack and the client gets
`500` with `{"error": "Something went wrong."}`, so internal details never reach the browser.

### HTTP conventions

These come from `src/http.js` and hold for every route except the market group, which has its own reply
shape.

- **JSON replies** carry `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store` and
  `X-Content-Type-Options: nosniff`.
- **Request bodies** must be `application/json`. Anything else gets `415`. Bodies over 2 MiB get `413`. Body
  text that is not valid JSON, or JSON that is not an object, gets `400`.
- **Redirects** use `303 See Other`, so a browser always follows them with a `GET`.
- **Client IP** is read from `X-Real-IP`, which nginx sets. The nginx snippet in turn takes the real visitor
  address from `CF-Connecting-IP`, but only for requests that arrive from Cloudflare's published address
  ranges, so a visitor cannot spoof their own address to dodge a rate limit.
- **Rate limits** use a fixed window per key. Each limiter forgets old keys once it holds 10,000 of them, so a
  flood of distinct addresses cannot grow memory without limit.
- **Logs** are written to standard output as one JSON object per line, with a level, a message and details.
  Under systemd they end up in the journal (`journalctl -u blogspro-api`).

### Rate limits

| Limiter | Key | Allowed | Window | Used by |
| --- | --- | ---: | --- | --- |
| `login` | client IP and email | 10 | 15 minutes | `POST /auth/login` |
| `register` | client IP | 10 | 60 minutes | `POST /auth/register` |
| `subscribe` | client IP | 20 | 60 minutes | `POST /api/subscribe` |
| `service` | client IP | 20 | 15 minutes | failed bearer-token attempts on `/api/service/*` only |
| `market` | client IP | 120 | 1 minute | every `/api/market/*` call |
| `history` | client IP | 30 | 1 minute | `GET /api/market/history` |
| `historyWindow` | client IP | 200 | 30 minutes | `GET /api/market/history` |

The login limiter keys on the address and the email together, so one person mistyping their password does
not lock out everyone behind the same address, and one address cannot try many passwords against one account.
The service limiter counts only failed token attempts, so the pipeline's normal traffic never trips it.

A refused request gets `429`. The login and register routes answer with the message
`TOO_MANY_ATTEMPTS_TRY_LATER`, which the browser code maps to a friendly message.

### Database

`src/db.js` opens the file at `DB_PATH` (default `/var/lib/blogspro-api/blogspro.db`) with write-ahead
logging turned on, so readers do not block the writer. It creates three tables if they do not exist.

**`users`**

| Column | Notes |
| --- | --- |
| `id` | Random UUID, primary key. |
| `email` | Unique, compared without regard to case. |
| `name`, `bio`, `photo_url` | Profile fields. |
| `password_hash` | scrypt hash, or empty for accounts that only sign in with Google, GitHub or Authentik. |
| `role` | `reader` (default), `editor`, `coauthor` or `admin`. |
| `requested_role` | A role the person asked for at sign-up, waiting for an admin. |
| `provider` | `password`, `google`, `github` or `authentik`. |
| `email_verified` | `1` when Google, GitHub or Authentik vouched for the address. |
| `created_at`, `updated_at` | ISO timestamps. |

**`sessions`**

| Column | Notes |
| --- | --- |
| `token_hash` | SHA-256 of the session token, primary key. The token itself is never stored. |
| `user_id` | Foreign key to `users.id`; deleting a user deletes their sessions. |
| `expires_at`, `created_at` | Timestamps. |

There is an index on `sessions(user_id)` so signing someone out everywhere is quick.

**`documents`**

| Column | Notes |
| --- | --- |
| `collection` | Collection name, for example `posts`. |
| `id` | Document id within the collection. |
| `data` | The document as JSON text. |
| `created_at`, `updated_at` | ISO timestamps. |

The primary key is `(collection, id)`. This table is what stands in for Firestore: every collection the
admin pages and the pipeline use lives here as JSON rows, which kept the browser code and a one-time
Firestore import working without a schema change for each collection.

### Documents store

`src/documents.js` gives each collection Firestore-like behaviour.

- **Reading a document** returns its JSON with `id` and `_id` added, both set to the document id.
- **Listing** returns at most 500 documents. `orderBy` takes a field name and an optional `desc`, for example
  `orderBy=createdAt desc`. Documents missing that field sort last. `limit` caps the count below 500.
- **Creating** without an id generates a UUID. The pipeline and the subscribe route pass their own ids.
- **Upserting** (`PUT` or `PATCH` with an id) merges the new fields into the stored document, creating it if
  it is missing. This mirrors Firestore's `set(..., {merge: true})`.
- The fields `id` and `_id` are stripped from incoming data, so a client cannot change a document's id by
  writing to it.

Sorting and filtering happen in memory after the rows are read. That is fine at BlogsPro's scale, but a
collection with tens of thousands of documents would make every list call slower.

### Accounts, roles and permissions

There are four roles, in `src/users.js`:

| Role | What it can do |
| --- | --- |
| `reader` | Default for every new account. Reads public content and edits their own profile. |
| `coauthor` | Staff. Can read and write posts. |
| `editor` | Staff. Can read and write posts. |
| `admin` | Everything, including users and subscribers. |

People can ask for `editor` or `coauthor` when they register; the request is stored in `requested_role` and
an admin decides. Nobody can ask to be an admin.

**Becoming an admin.** An email address listed in `ADMIN_EMAILS` becomes an admin only when an identity
provider has verified that address: Google, GitHub or Authentik. Registering a password account with an
address on the list does not make it an admin, because anyone can type any address into a sign-up form.
Signing in through the Authentik admin group also sets the account to `admin` (see
[Authentik sign-in](#authentik-sign-in)). The first admin can also be set from the server shell with
`scripts/set-role.mjs`.

**Collections and permissions** come from `src/permissions.js`:

- Collection names must match `^[a-z][a-z0-9_]{0,63}$`. Anything else is a `404`.
- **Public collections** anyone can read through `/api/public/data/`: `posts` (published posts only),
  `site`, `settings`, `pulse_briefings` and `articles`.
- **Admin-only collections:** `users` and `subscribers`.
- **Staff** (`admin`, `editor`, `coauthor`) can write `posts`.
- A signed-in user can read and update their own document in `users`.
- Everything else is readable and writable by admins only.

The file points to `docs/vps-api-design.md` for the reasoning behind these rules.

**Profile fields** are checked in `src/users.js` and `src/routes/auth.js`:

| Field | Limit |
| --- | --- |
| `name` | 120 characters, required at registration. |
| `bio` | 1,000 characters. |
| `photoURL` | 500 characters and must start with `https://`. |
| email | 254 characters, must look like an address. |
| password | 8 to 256 characters. |

Name, bio and photo URL may not contain `<` or `>`, because the admin panel renders some of them as HTML.
Email and role can never be changed through the profile routes.

### Passwords and sessions

**Passwords** (`src/passwords.js`) are hashed with scrypt, N=16384, r=8, p=1, a 16-byte random salt and a
64-byte key. The stored format is `scrypt$N$r$p$salt$key` with the salt and key in base64, so the cost
settings travel with each hash and can be raised later without breaking old ones. Checks use a constant-time
comparison. When someone tries to sign in with an email that has no account, the server still runs scrypt
against a dummy hash, so the response time does not reveal which addresses are registered.

**Sessions** (`src/sessions.js`):

- A session token is 32 random bytes in base64url. Only its SHA-256 is stored.
- Sessions last 7 days.
- The cookie is `bp_sid`, with `HttpOnly`, `SameSite=Lax`, `Path=/` and `Secure`. `INSECURE_COOKIES=1` drops
  `Secure` for local work over plain HTTP.
- Changing a password signs the person out of every other session and starts a fresh one.
- When a provider-verified sign-in claims an account that was created with an unverified password, every
  existing session on that account is ended, so a squatter who registered someone else's address loses
  access the moment the real owner signs in with Google or GitHub.

### `/auth` routes

| Method and path | Sign-in | What it does |
| --- | --- | --- |
| `POST /auth/register` | No | Creates a password account and signs in. |
| `POST /auth/login` | No | Signs in with email and password. |
| `GET /auth/me` | Optional | Says whether the browser is signed in, and as whom. |
| `POST /auth/logout` | Optional | Ends the session and clears the cookie. |
| `POST /auth/password` | Yes | Changes the password. |
| `PATCH /auth/profile` | Yes | Updates name, bio or photo URL. |
| `GET /auth/login/google`, `GET /auth/login/github` | No | Starts the provider sign-in. |
| `GET /auth/callback/google`, `GET /auth/callback/github` | No | Finishes the direct provider sign-in. |
| `GET /auth/bridge?a=…` | No | Finishes a provider sign-in relayed by the auth worker. |
| `GET /auth/login/authentik` | Through nginx | Signs in a member of the Authentik admin group. |

**`POST /auth/register`.** Body: `name`, `email`, `password` and optionally `role` (or `requestedRole`). On
success it answers `200` with `{"success": true, "role": "...", "user": {...}}` and sets the session cookie.
Errors: `400` with `Name is required.`, a field problem, `INVALID_EMAIL` or a password problem; `409` with
`EMAIL_EXISTS`; `429` when rate limited.

**`POST /auth/login`.** Body: `email` and `password`. Success looks the same as registration. A wrong
address or password both answer `401` with `INVALID_LOGIN_CREDENTIALS`, so the reply does not say which one
was wrong. Accounts that only use Google, GitHub or Authentik have no password and cannot sign in this way.

**`GET /auth/me`.** Signed out: `{"authenticated": false}`. Signed in:
`{"authenticated": true, "user": {...}, "profile": {...}}`. `profile` repeats `user` because some admin pages
read one and some the other.

**`POST /auth/logout`** answers `204` with a cookie that expires at once.

**`POST /auth/password`.** Body: `password`. Answers `{"success": true}` with a new session cookie.

**`PATCH /auth/profile`.** Body: any of `name`, `bio`, `photoURL`. Sending `email` or `role` is refused with
`400`. Answers `{"success": true, "user": {...}}`.

The public user shape, used everywhere a user is returned, is: `id`, `uid` (same as `id`, for code written
against Firebase), `email`, `name`, `bio`, `photoURL`, `role`, `requestedRole`, `provider`, `emailVerified`,
`createdAt` and `updatedAt`. It never includes the password hash.

**Error codes** such as `INVALID_LOGIN_CREDENTIALS`, `EMAIL_EXISTS` and `TOO_MANY_ATTEMPTS_TRY_LATER` match the
strings the browser's `js/services/api.js` already maps to messages, which is why they look like Firebase's.

### Google and GitHub sign-in

`src/oauth.js` implements the OAuth 2.0 authorization-code flow on the server, so client secrets never reach
the browser. It supports two modes per provider.

**Direct mode** is used when a provider has both a client id and a client secret on the VPS.

1. `GET /auth/login/{provider}` makes a 32-byte random `state`, stores it in a `bp_oauth_state` cookie bound
   to that provider (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/auth`, 10 minutes) and redirects to the
   provider. Google asks for `openid email profile`; GitHub asks for `read:user user:email`.
2. The provider sends the browser back to `/auth/callback/{provider}?code=…&state=…`.
3. The API checks that `state` matches the cookie, exchanges the code with the client secret and reads the
   identity. For Google it decodes the returned ID token and checks it was issued for this client. For
   GitHub it calls the GitHub API (with the user agent `blogspro-auth`) for the profile and the primary
   verified email.
4. Only a verified email is accepted. The account is found or created, a session starts, the state cookie is
   cleared and the browser goes to `/login.html`.

**Relay mode** is used when a provider has a client id on the VPS but its secret lives only on the Cloudflare
auth worker. It is switched on by setting `OAUTH_BRIDGE_ORIGIN` and `OAUTH_BRIDGE_SECRET` and leaving that
provider's `*_CLIENT_SECRET` empty.

1. `GET /auth/login/{provider}` sets the same state cookie but tells the provider to return to the worker's
   callback URL instead of the site's.
2. The worker exchanges the code, reads the identity and signs an assertion containing the provider, email,
   name, whether the email is verified, and the original `state`.
3. The worker redirects the browser to `/auth/bridge?a={assertion}` on the site.
4. The API checks the signature, checks the assertion has not expired, checks that its `state` matches this
   browser's state cookie and that the email is verified, then signs the person in as in direct mode.

The assertion format (`src/bridge.js`) is `base64url(JSON claims) "." base64url(HMAC-SHA256)`. Assertions
last 120 seconds. The shared secret must be at least 32 characters. The file uses only Web Crypto, so the same
code runs in Node and in the Cloudflare worker. Because each assertion is tied to the state cookie of the
browser that started the sign-in, an assertion captured from another browser, or replayed after the cookie
has expired, is useless.

Filling in a provider's `*_CLIENT_SECRET` on the VPS switches that provider back to direct mode. In relay
mode the direct callback route refuses to run.

**Failures** redirect to `/login.html?error=oauth&reason={code}`. The codes are `unavailable` (provider not
configured), `denied` (the person cancelled), `state` (state missing or mismatched), `exchange` (code or
assertion missing or invalid), `unverified` (no verified email), `no_email`, `forbidden` and `provider`
(anything else went wrong talking to the provider).

### Authentik sign-in

The site's `/admin` area and the charts are also guarded by Authentik, a self-hosted identity provider,
through nginx's `auth_request`. `GET /auth/login/authentik` lets a member of the Authentik admin group get a
normal site session without a password.

1. nginx asks the Authentik outpost whether the request is signed in. If not, the person is sent to Authentik
   to sign in.
2. When Authentik approves, nginx passes the person's groups, email and name to the API as
   `X-authentik-groups`, `X-authentik-email` and `X-authentik-name`, and adds the header
   `X-Authentik-Proxy-Secret` from a root-only file on the server.
3. `src/authentik.js` trusts those headers only when the proxy secret matches `AUTHENTIK_PROXY_SECRET`, using a
   constant-time comparison. A browser cannot send that header through nginx on this route, so it cannot
   pretend to be an admin.
4. If the groups include `AUTHENTIK_ADMIN_GROUP` (default `authentik Admins`), the account for that email is
   found or created, set to `admin`, signed in, and sent to `/stock.html`. Someone who is signed in to
   Authentik but not in the group gets `reason=forbidden`.

`AUTHENTIK_PROXY_SECRET` must be at least 32 characters when set. A shorter value stops the service starting,
so a weak secret cannot be deployed by mistake. When it is unset, Authentik sign-in is off.

### Data routes

**`GET /api/public/data/{collection}[/{id}]`** needs no sign-in and works only for the public collections
listed above. For `posts`, only documents with `published: true` are returned, and an unpublished post reads
as `404`. Any method other than `GET` gets `405`. Lists accept `orderBy` and `limit`.

**`/api/data/{collection}[/{id}]`** needs a session.

| Method | With id | Without id |
| --- | --- | --- |
| `GET` | One document, or `404`. | List, with `orderBy` and `limit`. |
| `POST` | `501`: pipeline actions such as `swarm` or `newsletter` have not moved to the VPS. | Creates a document with a generated id; answers `201`. |
| `PUT`, `PATCH` | Merges into the document, creating it if missing. | `405`. |
| `DELETE` | Deletes; `404` if it did not exist. | `405`. |

Permission is checked before anything else; a signed-in user without permission gets `403`. Ids longer than
254 characters, or containing a NUL character, get `400`. A path with more than two parts after the prefix is
a `404`.

**The `users` collection** is served from the `users` table, not from the documents table.

- `GET /api/data/users` lists every account in the public shape. `GET /api/data/users/{id}` returns one.
- `PUT`, `POST` or `PATCH` on `/api/data/users/{id}` updates an account. A person editing their own account,
  or a non-admin, may change only `name`, `bio` and `photoURL`. The account pages resend the current email and
  role with every save, so those are accepted as long as they have not changed; a change is refused. An admin
  editing someone else may also set `role` to any known role, and set `requestedRole` to `editor`,
  `coauthor` or nothing.
- `DELETE /api/data/users/{id}` deletes the account and, through the foreign key, its sessions.
- Accounts are never created through this route; `POST /api/data/users` without an id gets `405` and points
  to `/auth/register`.

**`POST /api/subscribe`** adds a newsletter subscriber and needs no sign-in. Body: `email` and optionally
`source`. The address is trimmed and lower-cased, must look valid and may not contain `"`, `` ` `` or `\`.
`source` has `<`, `>`, quotes, backticks and backslashes removed and is cut to 100 characters; it defaults to
`website`. The subscriber is stored in `subscribers` with the email as the document id and
`status: "active"`. Subscribing twice is harmless. The answer is `{"ok": true, "alreadySubscribed": {bool}}`.

**`/api/testbench`** answers `501`. The old Firebase test bench has not been moved to the VPS.

### Service routes

`/api/service/data/{collection}[/{id}]` is how the VPS pipeline and the Cloudflare workers read and write
collections now that they no longer talk to Firestore. Callers send `Authorization: Bearer {SERVICE_TOKEN}`.

- When `SERVICE_TOKEN` is unset or shorter than 32 characters, the whole service API is off and every path
  under `/api/service/` reads as `404`, the same as an unknown path.
- A wrong or missing token gets `401`. Repeated failures from one address are rate limited.
- The token is compared in constant time after hashing both sides, so neither its content nor its length
  leaks through timing.
- The `users` and `sessions` collections are refused with `404`, so a leaked service token cannot read or
  change accounts.
- Ids may be up to 200 characters.

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/api/service/data/{col}?orderBy=&limit=&where=` | List. |
| `GET` | `/api/service/data/{col}/{id}` | One document. |
| `POST` | `/api/service/data/{col}` | Create with a generated id; `201`. |
| `PUT` or `PATCH` | `/api/service/data/{col}/{id}` | Merge, creating if missing. |
| `DELETE` | `/api/service/data/{col}/{id}` | Delete. |

`where=field:value` filters a list and can be repeated; every condition must hold. Values are compared as
text, so `where=published:true` matches both the boolean `true` and the string `"true"`.

Browsers never add an `Authorization` header by themselves, which is why these routes do not need the
`Origin` check that protects the cookie-based routes.

The pipeline's client for these routes is `scripts/lib/vps-store.js`, configured with `BLOGSPRO_API_URL` and
`BLOGSPRO_SERVICE_TOKEN`.

### Market routes

`/api/market/*` serves read-only Indian market data from Upstox to the stock pages. Every reply has the shape
`{"success": {bool}, "data": ..., "error": {string|null}, "meta": {"source", "asOf", "stale"}}`.

| Path | Who | What it returns | Cache header |
| --- | --- | --- | --- |
| `GET /api/market/quotes?symbols=A,B` | Anyone | Quotes for up to 100 allowlisted symbols; without `symbols`, the set the site shows. | `public, max-age=5` |
| `GET /api/market/status` | Anyone | Whether NSE, BSE and MCX are open. | `public, max-age=5` |
| `GET /api/market/search?q=` | Anyone | Allowlisted symbols matching `q`, from memory. | `public, max-age=300` |
| `GET /api/market/history?symbol=&range=` | Admin only | Candles for one symbol. Default range `6M`. | `private, no-store` |
| `GET /api/market/access` | Admin only | `{"admin": true}`, or `401`/`403`. | `private, no-store` |

**Who counts as admin here.** Chart access is decided by `chartAccess()` in `src/app.js`: a session belonging
to an `admin` account, or a request vouched for by Authentik as described above. Anyone else gets `401`
(`Sign in to see charts.`) or `403` (`Charts are for the site admin.`). The check runs before anything about
the chart request is looked at. `/api/market/access` exists so the page can find out whether charts will
load without spending an Upstox call.

**Limits.** Every market call counts against the `market` limit. History calls also count against `history`
and `historyWindow`; the per-minute limit is checked first so a refused call does not use up the 30-minute
allowance. A busy reply is `429` with `Too many requests. Try again shortly.`

**When Upstox is unavailable** (no token, or the upstream call fails), routes that need it answer `503` with
`Market data is unavailable.` The cause is logged on the server but not sent to the browser.

**How the market modules fit together:**

- `upstox.js` holds the few read-only Upstox calls the routes need. It deliberately has no order, portfolio
  or funds call, so the token cannot be used to trade from this code.
- `instruments.js` loads the allowlist from `instruments.json`, which lists every NSE equity series and index
  (debt and derivatives left out). `select-instruments.js` picks those rows out of Upstox's instrument file,
  and `scripts/build-instruments.mjs` rebuilds the JSON. New listings appear daily, so the file goes stale
  slowly.
- `search.js` ranks matches: an exact symbol first, then symbol prefixes, then company-name matches. Within
  each group, symbols the site already shows come first, then shorter symbols, then alphabetical order.
- `service.js` splits the allowlist into fixed chunks of 500, Upstox's per-call maximum. A request refreshes
  only the chunks it touches, so the number of upstream calls depends on time, not on how many visitors there
  are.
- `cache.js` holds one value with a time to live. If a refresh fails it keeps serving the last good value
  marked `stale: true`, and it waits before retrying, so an Upstox outage cannot cause a flood of retries.
- `history.js` maps each chart range to an Upstox candle route and turns Upstox rows
  (`[timestamp, open, high, low, close, volume, oi]`) into chart candles.
- `history-service.js` caches candles per symbol and range and counts every upstream call against a shared
  budget.
- `budget.js` keeps history calls under Upstox's documented limits of 50 a second, 500 a minute and 2,000 per
  30 minutes, and reserves part of the window for the symbols the site shows, so one visitor browsing obscure
  symbols cannot starve the main charts.
- `expiry.js` works out how many days are left on `UPSTOX_ANALYTICS_TOKEN_EXPIRES`, which drives the daily
  warning.

### Environment variables

All of these are read by `src/config.js`. Only names are listed here; the real values live in
`/etc/blogspro-api.env` on the VPS, which is not in git. `server/deploy/blogspro-api.env.example` is the
template.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SITE_ORIGIN` | `https://blogspro.in` | The site's origin; used for CSRF and OAuth callback URLs. |
| `EXTRA_ORIGINS` | empty | More allowed origins, comma separated. |
| `HOST` | `127.0.0.1` | Listen address. |
| `PORT` | `8787` | Listen port. |
| `DB_PATH` | `/var/lib/blogspro-api/blogspro.db` | SQLite file. |
| `ADMIN_EMAILS` | empty | Comma-separated addresses that become admin once a provider verifies them. |
| `INSECURE_COOKIES` | unset | `1` drops the `Secure` cookie flag for local HTTP. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty | Google sign-in. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | empty | GitHub sign-in. |
| `OAUTH_BRIDGE_ORIGIN`, `OAUTH_BRIDGE_SECRET` | empty | Relay mode through the auth worker. The secret must match the worker's. |
| `SERVICE_TOKEN` | empty | Bearer token for `/api/service/*`; at least 32 characters, or the service API is off. |
| `AUTHENTIK_PROXY_SECRET` | empty | Shared with nginx; at least 32 characters when set. |
| `AUTHENTIK_ADMIN_GROUP` | `authentik Admins` | Authentik group that becomes site admin. |
| `UPSTOX_ANALYTICS_TOKEN` | empty | Read-only Upstox token; unset means market routes answer `503`. |
| `UPSTOX_ANALYTICS_TOKEN_EXPIRES` | empty | `YYYY-MM-DD`; the service warns 30 days before. |

A provider counts as configured when it has a client id and either a client secret (direct mode) or the bridge
settings (relay mode).

### Deploying the API

The files in `server/deploy/` describe how the API runs on the VPS. The service files are put in place by hand when
the server is set up or changed. New builds of `server/` are deployed by `deploy.yml` once the one-time setup below
is done.

**One-time setup for automatic deploys** (on the web VPS, then set the repository variable `DEPLOY_API` to `true`):

```bash
sudo install -o root -g root -m 0755 deploy/vps/deploy-api.sh /usr/local/sbin/blogspro-deploy-api
echo 'ubuntu ALL=(root) NOPASSWD: /usr/local/sbin/blogspro-deploy-api' | sudo tee /etc/sudoers.d/blogspro-deploy-api
sudo chmod 0440 /etc/sudoers.d/blogspro-deploy-api && sudo visudo -c
```

The rule lets the deploy user run only that script as root. Re-run the `install` line when `deploy/vps/deploy-api.sh`
changes. The script keeps the previous release in `/opt/blogspro-api.prev`; the database in `/var/lib/blogspro-api` is
not touched.

- **`blogspro-api.service`** is the systemd unit. It runs as the `blogspro-api` user from `/opt/blogspro-api`,
  reads `/etc/blogspro-api.env`, and restarts on failure after 3 seconds. It is hardened: the file system is
  read-only except `/var/lib/blogspro-api`, home directories are hidden, `/tmp` is private, and it cannot gain
  new privileges or load kernel modules.
- **`blogspro-api.env.example`** is the template for `/etc/blogspro-api.env`, which should be owned by root,
  group `blogspro-api`, mode `0640`.
- **`nginx-api-locations.conf`** goes inside the site's HTTPS server block before `location /`. It forwards
  `/auth/` and `/api/` to the API with `^~`, so those prefixes win over the static-file rules.
- **`blogspro-api-proxy.conf`** is the shared proxy snippet: HTTP/1.1, the `Host`, `X-Real-IP` and
  `X-Forwarded-Proto` headers, a 35-second read timeout, a 3 MB body limit, and the Cloudflare address ranges
  that are trusted to set `CF-Connecting-IP`. The comment in the file records when the ranges were last read
  from Cloudflare; they change from time to time and the file should be checked against Cloudflare's list.
- **`nginx-authentik-charts.conf`** adds the exact-match location for `/auth/login/authentik` that runs
  Authentik's `auth_request`, copies the Authentik headers through and includes the root-only file holding the
  proxy secret. Signed out, that address must answer `302`.

**Setting the first admin.** Before Google or GitHub sign-in is configured, register a password account on the
site, then on the VPS run:

```bash
sudo -u blogspro-api node --disable-warning=ExperimentalWarning \
  /opt/blogspro-api/scripts/set-role.mjs you@example.com admin
```

The script accepts any of the four roles and also clears `requested_role`.

**Rebuilding the instrument list.** Run `node server/scripts/build-instruments.mjs` and commit the new
`src/market/instruments.json`. How often this should be done is not set anywhere in the code.

### API tests

`server/test/` holds the API's tests. They use Node's built-in test runner and create a fresh database for
each test, so they need no network and no running server.

| Test file | What it covers |
| --- | --- |
| `api.test.mjs` | Registration, login, sessions, profile, permissions, data and subscribe routes. |
| `oauth.test.mjs` | State cookies, authorize URLs, Google ID tokens, GitHub identity, callback errors. |
| `bridge.test.mjs`, `bridge-api.test.mjs` | Assertion signing and checking, and the `/auth/bridge` route. |
| `authentik-signin.test.mjs` | The Authentik gate and `/auth/login/authentik`. |
| `service-api.test.mjs` | Bearer token, refused collections, `where` filters, rate limiting. |
| `market-api.test.mjs` | Quotes, status, search and access routes and their reply shape. |
| `market-budget.test.mjs` | The Upstox call budget and its reserved share. |
| `market-cache.test.mjs` | Time to live, stale serving and retry back-off. |
| `market-history.test.mjs`, `market-history-service.test.mjs`, `market-history-api.test.mjs` | Range mapping, candle conversion, caching and the admin-only history route. |
| `market-instruments.test.mjs` | Allowlist selection and symbol resolution. |
| `market-nginx.test.mjs` | Checks the nginx snippets contain the settings the API relies on. |
| `market-ui.test.mjs` | Checks the stock pages call the market routes the way the API expects. |
| `worker-calendar.test.mjs` | The calendar data used by the market pages. |

## Content and data pipeline (`deploy/vps/` and `scripts/`)

Everything a reader sees on the home page, and every research article, comes out of a set of scheduled jobs on the generation host (`blogspro-ai-vps`). The web host (`blogspro-web-vps`) only serves files. It never writes content itself, apart from what the API stores. This section explains those jobs from the schedule down to the individual scripts, so that you can tell what runs when, what each run produces, and what to look at when something goes stale.

There are two families of jobs:

- **The pulse** writes long-form content: market editions, daily and weekly reports, and the page rebuild that turns stored posts into HTML. It is driven by `deploy/vps/run-pulse.sh` and the `blogspro-pulse@.service` template.
- **The data publishers** write the small JSON files that feed the home page widgets: prices, policy rates, bond yields, movers, forecasts, charts, calendars and holidays. They are driven by `deploy/vps/run-data.sh` and the `blogspro-data@.service` template.

Both families run under systemd timers, not cron. The units replaced an older `scripts/oracle-cron-runner.sh`, which you may still find referenced in older notes. Both families finish the same way: they copy their output to the web host over the private network with `rsync`, and the web host's nginx serves it under `https://blogspro.in/`.

### Where the jobs live on the generation host

| Path | What it holds |
|---|---|
| `/var/www/blogspro` | A checkout of this repository. Every job runs from here. |
| `/opt/blogspro-pulse/run-pulse.sh` | The installed copy of `deploy/vps/run-pulse.sh`. The pulse unit calls this path. |
| `/var/lib/blogspro-pulse/` | Pulse state: the run lock and the token ledger. Created by systemd through `StateDirectory=blogspro-pulse`. |
| `/etc/blogspro/` | Optional per-job environment files for the data publishers, such as `data-wickline.env` and `data-stocks.env`. |
| `/opt/blogspro-timesfm/hf` | A local Hugging Face cache used by the forecasts job when it falls back to running TimesFM locally. |

Secrets for these jobs are kept in the environment files and in the service units on the host. None of them are in this repository, and none should be added to it.

### The pulse: `run-pulse.sh`

`run-pulse.sh` takes one argument, the frequency of the run:

```bash
run-pulse.sh hourly|daily|weekly|pages
```

Each frequency maps to a content type, a time limit and a lock wait:

| Frequency | Content type passed to the generator | Time limit | How long it waits for the lock |
|---|---|---|---|
| `hourly` | `briefing` | 45 minutes | 600 seconds |
| `daily` | `article` | 2 hours | 3,300 seconds |
| `weekly` | `tome` | 5 hours | 3,300 seconds |
| `pages` | none (no generation) | none | 1,800 seconds |

A run goes through these steps in order:

1. **Take the lock.** The script uses `flock` on `/var/lib/blogspro-pulse/run.lock`, so only one pulse run can work at a time. If the lock is still busy after the wait shown above, the run exits with status 75, which systemd records as a temporary failure rather than a crash. This is normal when a long weekly run overlaps the next hourly run.
2. **Install dependencies when they changed.** The script hashes `package-lock.json` and runs `npm ci` only when the hash differs from the last run. It sets `PUPPETEER_SKIP_DOWNLOAD` so that the install does not pull a browser it does not use.
3. **Generate content.** For every frequency except `pages`, it runs:

   ```bash
   timeout --kill-after=60s {LIMIT} node scripts/generate-institutional-tome.js --freq={frequency} --type={type} --force
   ```

   `timeout` stops the generator at the limit and kills it 60 seconds later if it has not exited. A status of 124 means the run timed out. The script notes that and carries on to the page build, so that whatever was written before the timeout still reaches the site.
4. **Build the pages.** It runs `node scripts/build-static.js`, then `node scripts/generate-sitemap.js`. These two scripts are described below.
5. **Copy to the web host.** It runs `rsync` from the web root to the web VPS. The copy excludes `.git`, `node_modules`, any `.env*` file, `*.pem`, `*.key`, `*adminsdk*.json` and `*service-account*.json`, so that credentials on the generation host cannot be published by accident.
6. **Report the result.** If generation or the page build failed, the run still copies whatever it has (step 5 always runs), but then exits non-zero. That keeps the site as fresh as possible while making the failure visible in `systemctl status` and the journal.

The `pages` frequency skips step 3 entirely. It exists to rebuild post pages and the sitemap from what is already stored, without spending any AI calls.

### Pulse timers

| Timer | When it fires | What it is for |
|---|---|---|
| `blogspro-pulse@hourly.timer` | 08:00, 16:00 and 22:00 Asia/Kolkata | The morning brief, the market-close edition and the evening wrap. |
| `blogspro-pulse@daily.timer` | Monday to Friday, 08:30 and 12:00 IST | The daily report. |
| `blogspro-pulse@weekly.timer` | Sunday, 01:00 UTC (06:30 IST) | The weekly report. |
| `blogspro-pulse@pages.timer` | Daily, 08:15 UTC (13:45 IST) | A page and sitemap rebuild with no generation. |

The daily timer has a drop-in, `nse-holidays.conf`, that adds an `ExecCondition`. Before each daily run, systemd runs `node scripts/nse-trading-day.mjs`. If that script exits with 1, today is not an NSE trading day and systemd skips the run without marking it failed. If the script itself breaks or cannot read the holiday file, it lets the run go ahead (it "fails open"), on the view that an unneeded report is better than a missing one.

### Pulse service unit

`blogspro-pulse@.service` is a template unit, so `%i` in it is the frequency (`hourly`, `daily`, `weekly` or `pages`). Its key settings:

| Setting | Value | Why |
|---|---|---|
| `Type` | `oneshot` | Each run does its work and exits. |
| `User` | `ubuntu` | The jobs run as the normal user that owns `/var/www/blogspro`. |
| `StateDirectory` | `blogspro-pulse` | Gives the run a writable `/var/lib/blogspro-pulse` for the lock and ledger. |
| `ExecStart` | `/opt/blogspro-pulse/run-pulse.sh %i` | Passes the frequency through. |
| `TimeoutStartSec` | 6 hours | Longer than the weekly limit, so the script's own `timeout` acts first. |
| `Nice` | 5 | Keeps the generator from starving the data publishers. |

### What the generator does: `generate-institutional-tome.js`

`scripts/generate-institutional-tome.js` is the entry point for all written content. It accepts these flags:

| Flag | Meaning |
|---|---|
| `--freq` | `hourly`, `daily`, `weekly` or `monthly`. |
| `--type` | The content type, such as `briefing`, `article`, `tome` or `pulse`. |
| `--mode` | The run mode. The GitHub workflows pass values such as `worker` and `archive`. |
| `--model` | Forces a particular model instead of the provider pool's choice. |
| `--edition` | Picks one market edition (for example the morning brief) instead of the one due now. |
| `--vertical` | Limits a swarm run to one subject area. |
| `--force` | Runs even when the run gate would otherwise skip, for example because an edition for this slot already exists. The pulse always passes it. |

There are two engines behind it.

**The edition pipeline** is the default for hourly, daily and weekly runs. The hourly market editions take about four AI calls each. They pull prices from Yahoo and headlines from RSS feeds, then ask a three-persona analyst board (momentum, risk and macro) for views, and write a short edition from those views. Daily and weekly reports use the same pipeline with the report definitions kept in `REPORTS` in `scripts/lib/market-edition/editions.js`, and take about six AI calls each.

**The swarm** is the older engine. It fans a report out across 17 subject "verticals", each written separately, then stitches them together. It is far more expensive in AI calls. Monthly reports still use it. You can force daily and weekly runs back onto it by setting `REPORT_ENGINE=swarm`, which is useful only when comparing output with older reports.

The modules in `scripts/lib/market-edition/` divide the edition pipeline up as follows:

| Module | Job |
|---|---|
| `editions.js` | Defines each edition and report: when it runs, what it covers and its `REPORTS` list. |
| `run-gate.js` | Decides whether a run is due, and whether this slot already has an edition. |
| `market-data.js`, `home-markets.js`, `snapshot.js` | Fetch and shape prices for the edition. |
| `news-feed.js` | Reads RSS headlines. |
| `view-board.js` | Runs the three-persona analyst board. |
| `daily-desk.js`, `week-digest.js` | Build the daily and weekly reports. |
| `edition-writer.js`, `edition-template.js`, `site-page.js` | Write the text and turn it into a site page. |
| `json-reply.js` | Parses model replies as JSON, and repairs replies cut off mid-object. |
| `charts.js` | Draws the charts that go into editions. |
| `edition-pdf.js` | Renders the PDF copy of an edition (see below). |
| `calendar-sources.js`, `calendar-store.js`, `event-calendar.js`, `market-events.js`, `market-holidays.js` | Build the market calendar (see below). |
| `fpi-flows.js`, `rupee.js`, `nse-internals.js` | Extra Indian market inputs: foreign investor flows, the rupee and NSE market breadth. |

#### The AI provider pool: `scripts/lib/ai-service.js`

`ai-service.js` (about 1,400 lines) hides the individual AI providers behind one call. It keeps a pool of providers and moves on to the next one when a call fails or a provider is rate-limited. The pool can include SambaNova, DeepSeek, Cerebras, Groq, a second Groq route that uses a Qwen model, Gemini, Vertex AI, Sarvam, Cloudflare Workers AI, Hugging Face, OpenRouter and Groq bridge proxies. A provider joins the pool only when its key is set. To take a provider out without removing its key, list it in `AI_DISABLED_PROVIDERS`.

The environment variables it reads are listed by name in the Configuration section. As a rule, each provider needs one key variable (for example `GROQ_API_KEY`) and optionally a model variable (for example `GROQ_MODEL`).

#### Token budget: `scripts/lib/token-budget.js`

Because most providers here are on free tiers, every run is held to a token budget:

- It estimates a call's size as four characters per token, plus 2,500 tokens kept back for the reply.
- Each run has a cap: 40,000 tokens for hourly runs, 40,000 for daily and 50,000 for weekly. You can change them with `TOKEN_BUDGET_HOURLY_RUN`, `TOKEN_BUDGET_DAILY_RUN` and `TOKEN_BUDGET_WEEKLY_RUN`.
- All runs together are capped at 200,000 tokens over any rolling 24 hours, set with `TOKEN_BUDGET_DAY`.
- Spending is recorded in a ledger at `/var/lib/blogspro-pulse/token-ledger.json`. `TOKEN_LEDGER_FILE` moves it.

To see what has been spent, run:

```bash
npm run -s token-report
```

When a run would go over a cap, the call is refused and the run writes what it has so far, rather than spending past the budget.

#### Pacing: `scripts/lib/ai-pacer.js`

Separately from the budget, `ai-pacer.js` spaces calls out so that they stay under a tokens-per-minute rate. `AI_PACE_TPM` sets the rate and defaults to 8,000, which fits Groq's free tier. Setting it to 0 turns pacing off.

#### PDFs

`edition-pdf.js` renders a PDF of each edition in headless Chrome. On the ARM-based generation host it uses Playwright's arm64 build of Chromium. Set `EDITION_PDF=0` to skip PDFs, or `PDF_CHROME_PATH` to point at a different Chrome binary.

### Turning stored posts into pages: `build-static.js`

`scripts/build-static.js` renders every published post into `p/{slug}.html` under the site root. It reads posts from the BlogsPro API with `listPublicDocuments` from `scripts/lib/vps-store.js` (described next), not from Firestore. Older notes, the comments in `run-pulse.sh` and `deploy/vps/README.md` still say Firestore; they are out of date.

Each page is built from `post-template.html`, which the Astro site emits from `frontend/src/pages/post-template.astro`. That way pipeline pages and the rest of the site share one design.

The script follows three safety rules:

- It never overwrites a page it did not generate. Every page it writes carries a `generator` meta tag with the value `blogspro-ssg`, and it leaves alone any page without that marker, such as the curated archive pages Astro builds.
- It HTML-escapes every text field and writes structured data (JSON-LD) with `JSON.stringify`, so post text cannot break the page.
- If the template is missing, it writes nothing and exits non-zero.

`BP_SITE_DIR` changes the site root, which defaults to the folder above `scripts/`.

### The sitemap: `generate-sitemap.js`

`scripts/generate-sitemap.js` writes `sitemap.xml` at the site root, and also under `public/` when that folder exists. Because the pulse runs it after every content update, this script, not the frontend build, decides what search engines are told about. It lists:

- the home, about and briefings pages (never login or register);
- the curated research articles listed in `frontend/src/data/articles.ts`, with their publish dates;
- post pages that `build-static.js` generated, dated from their JSON-LD;
- briefings and reviews listed in each folder's `index.json`. Hourly briefings count only when they are a titled edition (morning, close or evening). Older untitled hourly runs are thin, so they are left out.

Old pages under `p/` that are neither curated nor generated (early briefing pages) are left out too. If the script finds no articles at all, it stops without writing, so a parsing slip cannot publish a sitemap that drops the archive.

### Pipeline storage: `scripts/lib/vps-store.js`

`vps-store.js` is how pipeline code reads and writes stored documents. It talks to the BlogsPro API described earlier, using the service routes. It replaced the direct Firestore REST calls the pipeline used before.

| Setting | Default | Meaning |
|---|---|---|
| `BLOGSPRO_API_URL` | `https://blogspro.in` | Where the API is. |
| `BLOGSPRO_SERVICE_TOKEN` | none | The service token. Without it, every call is skipped and logged. |

It has a 15-second timeout. It never throws: a failed read returns `null` (or `[]` for a list), and a failed write returns `null`. Callers are written to carry on with what they have. It uses only `fetch`, so the same module works in Node on the VPS and inside Cloudflare Workers.

### The data publishers: `run-data.sh`

`run-data.sh` takes a job name and runs the matching publisher:

```bash
node scripts/publish-home-{name}.js --out data/{file}
```

Each publisher writes to a temporary file first and renames it into place only when it has a complete result. If every source for a job fails, the previous file stays as it was and the job exits non-zero, so readers see slightly old numbers rather than an empty widget. After a successful write, the job copies its output to the web host, which serves it at `https://blogspro.in/data/`.

| Job | Output | Sources | Notes |
|---|---|---|---|
| `markets` | one JSON file | Yahoo Finance, 17 instruments | The price strip and markets table. |
| `policy` | one JSON file | rbi.org.in, Forex Factory and the MoSPI API | Policy rates and upcoming releases. Forex Factory is rate-limited, so this job runs only twice an hour. |
| `bonds` | one JSON file | CCIL zero-coupon yield curve (ZCYC) | Keeps 400 days of history for the yield curve chart. |
| `movers` | one JSON file | Index constituent lists from niftyindices, Wikipedia and GitHub, then Yahoo | Passes `--state constituents.json` to keep the constituent list between runs. Stops at the first HTTP 429 so it does not get blocked. |
| `forecasts` | one JSON file | TimesFM 2.0 through BigQuery `AI.FORECAST`, with an 80% interval | Falls back to a local TimesFM model when BigQuery is not available. |
| `wickline` | one JSON file | The Wickline API at `wickline.blogspro.in`, behind Authentik | Needs `WICKLINE_URL` and `WICKLINE_TOKEN` from `/etc/blogspro/data-wickline.env`. |
| `stocks` | one JSON file | The Wickline API | Per-stock data for the stock explorer. Optional environment in `data-stocks.env`. |
| `intraday` | one JSON file | The Wickline API | Intraday series for the stock page. |
| `charts` | a directory of SVG files | The bonds, policy and forecasts files above | Draws the home page charts on the server, so the page needs no chart library for them. |
| `calendar` | `data/market-calendar.json` | FOMC and BLS release calendars | Kept on the generation host, not copied, because the editions read it there. |
| `nse-holidays` | `data/nse-holidays.json` | NSE's holiday circular (a PDF) | Not copied. Read with `pdftotext` from poppler-utils. |

The `nse-holidays` job also accepts the address of a new circular as an optional argument. The address must be a PDF under `nsearchives.nseindia.com/content/circulars/`; anything else is refused. The `nse-holidays.yml` GitHub workflow lets you pass that address from GitHub without logging in to the host.

### Data timers

| Timer | When it fires |
|---|---|
| `blogspro-data@markets.timer` | Every 5 minutes |
| `blogspro-data@policy.timer` | At 5 and 35 minutes past each hour |
| `blogspro-data@bonds.timer` | At 20 minutes past each hour |
| `blogspro-data@charts.timer` | At 25 minutes past each hour |
| `blogspro-data@forecasts.timer` | Daily at 01:30 UTC (07:00 IST) |
| `blogspro-data@movers.timer` | Every 15 minutes, starting at 7 past |
| `blogspro-data@stocks.timer` | Every 15 minutes, starting at 7 past |
| `blogspro-data@intraday.timer` | Every 15 minutes, starting at 12 past |
| `blogspro-data@wickline.timer` | Every 15 minutes, starting at 2 past |
| `blogspro-data@calendar.timer` | Mondays at 02:10 UTC (07:40 IST) |
| `blogspro-data@nse-holidays.timer` | At 11 and 41 minutes past each hour |

The offsets are deliberate. They stagger the jobs so that two of them rarely start in the same minute, and they place `charts` after `bonds` and `policy` so that it draws from fresh files.

### Data service unit

`blogspro-data@.service` is a template like the pulse unit, with `%i` as the job name. It differs in a few ways:

- It sets `GOOGLE_APPLICATION_CREDENTIALS` to a credentials file on the host, which the forecasts job uses for BigQuery.
- It sets `HF_HOME=/opt/blogspro-timesfm/hf` and `HF_HUB_OFFLINE=1`, so the local TimesFM fallback uses its cached model and never downloads one during a run.
- It loads `/etc/blogspro/data-%i.env` if that file exists. The leading `-` in `EnvironmentFile=-...` makes the file optional.
- It has a 15-minute timeout and `Nice=10`, so it gives way to the pulse.

The markets and policy jobs have their own shorter timeouts, 2 minutes and 4 minutes, because they run often and a stuck run would otherwise overlap the next one.

### The market calendar

The calendar that editions mention, and that the home page's policy calendar shows, is put together by `calendar-store.js`. It merges:

- `data/market-calendar.json`, written by the `calendar` job from the FOMC and BLS calendars;
- `data/nse-holidays.json`, written by the `nse-holidays` job;
- RBI Monetary Policy Committee dates, which are kept by hand in `market-events.js` because the RBI does not publish them in a machine-readable form.

When the RBI announces next year's meeting dates, update `market-events.js` by hand.

### Installing or changing the units

The unit files and the scripts are in `deploy/vps/`, and `deploy/vps/README.md` has the install steps. In short, on the generation host:

1. Copy `run-pulse.sh` to `/opt/blogspro-pulse/` and make it executable.
2. Copy the `.service`, `.timer` and drop-in files to `/etc/systemd/system/` (drop-ins go in the matching `.d/` folder).
3. Run `sudo systemctl daemon-reload`.
4. Enable each timer, for example `sudo systemctl enable --now blogspro-pulse@hourly.timer`.

After changing a unit, run `daemon-reload` again. Changes to the scripts under `/var/www/blogspro` take effect on the next run, because every job runs from that checkout.

### Checking on the jobs

These commands, run on the generation host, answer most questions:

```bash
# When each timer last ran and when it runs next
systemctl list-timers 'blogspro-*'

# Whether the last run of one job worked
systemctl status blogspro-data@markets.service

# The log of the last pulse run
journalctl -u blogspro-pulse@hourly.service -n 200 --no-pager

# Tokens spent so far today
cd /var/www/blogspro && npm run -s token-report
```

From outside, the Sentry and Telegram worker's `/freshness` route (see the Workers section) reports how old each home page data file is as readers see it. Its ten-minute check sends a Telegram message when a file goes stale and another when it recovers, which is usually the first sign that a timer or a source has stopped working.

### When something looks wrong

| What you see | Where to look first |
|---|---|
| A home page widget shows old numbers | `systemctl status blogspro-data@{job}.service`. If every source failed, the old file was kept on purpose. |
| No new briefing at the expected time | `journalctl -u blogspro-pulse@hourly.service`. Look for exit status 75 (lock busy) or 124 (timed out). |
| No daily report on a weekday | Check whether `nse-trading-day.mjs` judged today a holiday. |
| A run stopped part way with a budget message | `npm run -s token-report`. The 24-hour cap may be spent. |
| New posts are stored but have no page | Run the pages job by hand: `sudo systemctl start blogspro-pulse@pages.service`. Check that the service token is set, because `vps-store.js` skips calls without it. |
| Pages build but the live site does not change | The `rsync` step. Check the private network link between the two hosts. |

## Website reference (`frontend/` and the legacy pages)

The public site at `https://blogspro.in` is two things served from one web root by nginx:

1. **The Astro site in `frontend/`.** The home page, the briefings page, the about page, the research pages under `p/`, the sign-in and registration pages, and the stock chart page. These are static HTML files built by Astro.
2. **The legacy pages at the repository root.** `admin.html`, `account.html`, `dashboard.html` and the scripts in `js/` and `css/`. These are the editor and admin tools from before the move to Astro. They are copied to the server as they are, without a build step.

On top of both, the generation host writes files into the same web root on its own schedule: the post pages that `build-static.js` makes from the API, the `/data/*.json` files the home page reads, the briefing and weekly review indexes, and the sitemap. The CI and pipeline sections describe how each of those arrives. This section covers what the pages are, where their data comes from, and how to work on them.

### How the Astro site is set up

| Setting | Value | Why it matters |
|---|---|---|
| Astro version | 7 | Some older Astro integrations (such as `@astrojs/tailwind`) stop at version 5. |
| Output | `static` | There is no Astro server. Every page is a file. |
| Build format | `file` | Pages build to `about.html`, `briefings.html` and so on, not to folders. Links in the site use the `.html` form. |
| Site URL | `https://blogspro.in` | Used for canonical links and structured data. |
| Styling | Tailwind 3 through `postcss.config.mjs` | Colours are CSS variables (`--paper`, `--ink`, `--ink-2`, `--ink-3`, `--accent` and others) set in `src/styles/global.css`, so light and dark mode share one set of class names. |
| Chart workspace | `@luxalgo/vela` | Used only on the stock chart page. |
| HTML compression | on | The config comment explains a whitespace quirk between Astro versions. Keep it if you upgrade. |

The `frontend/` folder has its own `package.json` and lock file. Its scripts are the usual three:

```bash
npm ci --prefix frontend
npm run dev --prefix frontend       # local dev server with live reload
npm run build --prefix frontend     # builds to frontend/dist
npm run preview --prefix frontend   # serves the built files
```

The build reads one file from outside `frontend/`: `pages/symbols.json.js` imports `server/src/market/instruments.json`, the API's allowlist of market symbols. Keep the API and the site in the same checkout when you build.

### Folder layout

```
frontend/
├── astro.config.mjs        site URL, static output, file format
├── tailwind.config.*       theme colours mapped to CSS variables
├── postcss.config.mjs
├── public/                 copied as is: favicon.svg, logo.svg, robots.txt, sitemap.xml, sw.js
└── src/
    ├── pages/              one file per page (see below)
    ├── layouts/            BaseLayout.astro, the page shell
    ├── components/         sections of the home page and shared parts
    ├── data/               the article archive, a market snapshot, site settings
    ├── lib/                browser and build-time helpers, mostly plain JavaScript
    └── styles/global.css   theme variables and shared classes
```

The deploy workflow does not upload `public/sitemap.xml` or `public/robots.txt` (it excludes them from the copy), because the generation host writes the live sitemap after each run. The copies in `public/` are only fallbacks for local work.

### Pages

| Page | Built file | What it shows |
|---|---|---|
| `src/pages/index.astro` | `index.html` | The home page (sections below). |
| `src/pages/briefings.astro` | `briefings.html` | Every published market briefing, newest first, up to 200. |
| `src/pages/about.astro` | `about.html` | Who writes the site and what it covers, plus the newsletter form. |
| `src/pages/p/[slug].astro` | `p/{slug}.html` | One page for each entry in the curated archive in `src/data/articles.ts`. |
| `src/pages/post-template.astro` | `post-template.html` | Not a public page. A template the pipeline fills in for each post from the API (see below). |
| `src/pages/login.astro` | `login.html` | Sign-in for editors, contributors and subscribers. |
| `src/pages/register.astro` | `register.html` | Account registration. |
| `src/pages/stock.astro` | `stock.html` | A candle chart for NSE shares and indices. |
| `src/pages/symbols.json.js` | `symbols.json` | The list of allowed chart symbols, for the chart's symbol search. |

#### The page shell: `layouts/BaseLayout.astro`

Every page uses this layout. It writes the page head: the title and description, the canonical link, Open Graph and Twitter card tags, the theme colour for light and dark mode, the web fonts (IBM Plex Sans, IBM Plex Mono and Newsreader from Google Fonts), the favicon, the Google Analytics tag and, when a page passes one, a JSON-LD block for search engines. The body holds a "skip to content" link, the header, the page content and the footer.

Its props are `title`, `description`, `image` (for social previews), `article` (sets the Open Graph type to article), `canonicalUrl` (used by the post template) and `jsonLd`.

One detail is worth knowing. With the `file` build format, Astro reports the home page's path as `/index.html`. The layout strips that, so the home page's canonical address stays `https://blogspro.in/` and search engines keep one address for it.

#### The home page

`index.astro` is a list of sections, top to bottom:

| Section | Component | Data | When it updates |
|---|---|---|---|
| Market strip | `MarketStrip` | A dated snapshot at build time, then `/data/markets.json` in the browser | Every few minutes on the server |
| Lead story | `LeadStory` | The featured piece and the latest others from `src/data/articles.ts` | At build |
| Latest briefings | `BriefingFeed` | Built from `briefings/{hourly,daily}/index.json`, then refreshed from the same files on the site | Each briefing run |
| Weekly review | `WeeklyReview` | `/articles/weekly/index.json` | Each weekly run |
| Research archive | `ResearchArchive` | `src/data/articles.ts` | At build |
| India macro and policy | `PolicyCalendar` | `/data/policy.json` and `/data/wickline.json` | Server schedule |
| Macro charts | `MacroCharts` | `/data/policy.json` and `/data/forecasts.json` | Server schedule |
| Yield curve | `YieldCurve` | `/data/bonds.json` | Hourly |
| Markets table | `MarketsTable` | Snapshot, then `/data/markets.json` | Re-checked every two minutes in the browser |
| Market forecast | `MarketForecast` | `/data/forecasts.json` | Daily |
| Forecast scorecard | `ForecastScorecard` (homepage pointer), page `/scorecard.html` | `/data/forecast-scorecard.json` | Daily |
| Sector heatmap | `SectorHeatmap` | `/data/wickline.json` | Every 15 minutes |
| Stock explorer | `StockExplorer` | `/data/stocks.json`, and `/data/intraday.json` on first use of an intraday range | Server schedule |
| Index movers | `IndexMovers` | `/data/movers.json` | Every 15 minutes while each market trades |
| About | `AboutSection` | `src/data/siteConfig.ts` | At build |
| Newsletter | `Newsletter` | Posts to `/api/subscribe` | On submit |

The page also passes Organization and WebSite structured data to the layout through `siteStructuredData()` in `lib/structuredData.js`.

### Where the home page data comes from

The home page is built once, but most of what it shows changes during the day. Rather than rebuild the site every few minutes, the generation host writes small JSON files into the web root, and the page reads them in the browser. The pipeline section lists the publisher scripts and timers that write each file. In short:

| File | Written by | Read by |
|---|---|---|
| `/data/markets.json` | `scripts/publish-home-markets.js` | `lib/markets.js`, `lib/marketChart.js`, `lib/marketChartView.js` |
| `/data/movers.json` | `scripts/publish-home-movers.js` | `lib/movers.js` |
| `/data/bonds.json` | `scripts/publish-home-bonds.js` | `YieldCurve.astro` |
| `/data/wickline.json` | `scripts/publish-home-wickline.js` | `lib/wickline.js` |
| `/data/policy.json` | the policy publisher (RBI, MoSPI and calendar feeds) | `lib/policy.js` |
| `/data/forecasts.json` | the forecast publisher (TimesFM) | `MarketForecast`, `MacroCharts`, `lib/insights.js` |
| `/data/forecast-scorecard.json` | the forecast publisher (grades recorded calls; per model and horizon) | `/scorecard.html`, `ForecastScorecard` |
| `/data/forecast-ledger.jsonl`, `forecast-grades.jsonl` | the forecast publisher (append-only, hash-chained; check with `scripts/verify-forecast-ledger.js`) | public download |
| `/data/stocks.json`, `/data/intraday.json` | the stocks publisher | `lib/stocks.js`, `lib/stockIntraday.js` |
| `/data/charts/*.svg` | the server-side chart renderer | Linked as static copies of the charts |
| `/briefings/{hourly,daily}/index.json` | the briefing runs | `BriefingFeed.astro`, `lib/briefings.js` |
| `/articles/weekly/index.json` | the weekly run | `WeeklyReview.astro`, `lib/weeklyReviews.js` |

The Sentry Worker's freshness check reads these same files from outside the servers and sends a Telegram alert when one goes stale (see the Workers section).

#### The rules every data reader follows

The browser code that reads these files is written to the same rules, and new sections should follow them too:

- **Treat every file as untrusted network data.** Each reader validates every field before use. Text is written with `textContent`, never as HTML. Some of these files contain model output (the weekly review index, for example), so this is a safety rule, not only a tidiness one.
- **Never claim to be fresher than you are.** Sections that start from a snapshot built into the page keep that snapshot, with its own date, if the file is missing or broken. `lib/markets.js` also switches its label to "Last updated" once the file is older than a set age, so a stalled publisher is visible to readers.
- **Hide rather than break.** `WeeklyReview` stays hidden until at least one valid review loads, so a missing index shows nothing broken.
- **Colour is never the only cue.** The heatmap and movers print each change with its sign, for readers who cannot tell the colours apart.
- **Load late when it is heavy.** `StockExplorer` waits until the section is near the viewport before loading `/data/stocks.json`, and loads intraday data only when someone picks an intraday range.
- **Keep the built HTML useful without JavaScript.** `BriefingFeed` and `ResearchArchive` write their full lists into the HTML at build time, so search engines and readers without JavaScript get real links. The browser then refreshes or filters them.

#### Charts

The home page charts are drawn in SVG by small modules in `src/lib/`:

- `lineChartView.js` draws line charts into the area that `ChartPlot.astro` lays out (an SVG, a hover tooltip and a message shown until the chart loads). The height passed to the chart must match the component's height.
- `marketChart.js` and `marketChartView.js` turn `/data/markets.json` points into the Markets table's sparklines and larger chart.
- `insightCharts.js` and `insights.js` build the macro and forecast charts.
- `svgExport.js` adds "Download SVG" to the charts. Because the on-page charts are coloured by CSS classes and theme variables, the export copies each element's computed colours into the file, adds a background in the page colour and a title, and drops hover-only parts (anything marked `data-export="skip"`). The saved file therefore matches the theme the reader was using.

The server also renders copies of some charts to `/data/charts/` (for example `yield-curve.svg`, `forecast-{symbol}.svg` and `macro-{key}.svg`), so a chart can be linked or shared without running the page.

### Research pages and posts

There are two kinds of article page, and they share one layout so they always look the same.

#### The curated archive: `src/data/articles.ts`

`articles.ts` holds the hand-curated research archive: title, slug, excerpt, category (Fintech, Compliance, Strategy, Banking or Payments), author, date, read time, tags, whether it is featured, and the body HTML. It fills in full text from two JSON files next to it:

- `posts-snapshot.json`, a snapshot of posts from the API;
- `recovered-posts.json`, full text rebuilt from git history by `scripts/recover_articles.py` for posts the snapshot lacks.

`articles.ts` also exports helpers that the pages use: the featured article, articles by category, an article by slug, articles newest first, related articles (three by default) and the list of categories.

`pages/p/[slug].astro` builds one page for each archive entry at `p/{slug}.html`, with a "Further reading" list of related pieces and Article structured data.

To add or change a curated piece, edit `articles.ts` and rebuild. The body HTML is trusted, because it comes from this repository.

#### Pipeline posts: `post-template.astro`

Posts published through the API do not need a site rebuild. The build makes `post-template.html`, a page with fill-in tokens in it, and `scripts/build-static.js` on the generation host fills it in for every published post and writes `p/{slug}.html`. The tokens are:

| Token | Filled with |
|---|---|
| `__BP_TITLE__`, `__BP_EXCERPT__`, `__BP_CATEGORY__`, `__BP_AUTHOR__`, `__BP_DATE__` | HTML-escaped text |
| `__BP_URL__`, `__BP_IMAGE__` | HTML-escaped absolute URLs |
| `__BP_TITLE_URI__`, `__BP_URL_URI__` | URI-encoded values for share links |
| `__BP_JSONLD__` | The JSON-LD script block |
| `__BP_CONTENT__` | The article body HTML |

The tokens use underscores because underscores survive both HTML escaping and URI encoding unchanged. Any element marked `data-template-only` (the template's own `noindex` tag, for example) is removed from the generated pages. Every generated page carries a `generator` meta tag with the value `blogspro-ssg`, so you can tell pipeline pages from Astro-built ones.

If both an archive entry and an API post have the same slug, both write `p/{slug}.html`. A deploy writes the Astro version, and the next pipeline run writes over it with the API version, so the page can change between the two. Avoid reusing slugs.

#### `ArticleView.astro`

The shared reading layout: the category kicker, title, excerpt, byline with date and read time, the body, the tags, and share links for X (Twitter) and LinkedIn. Every prop is set as text except `contentHtml`, which is trusted article HTML from the repository or the pipeline. If you ever let other people submit post HTML, sanitise it before it reaches this component.

### Sign-in, registration and the header

The sign-in and registration pages are thin. Both use `AuthShell.astro` (a narrow centred panel with the provider buttons and a shared error area) and talk to the API through the legacy client in `/js/services/api.js`, which they import as a module. The session is an HttpOnly cookie that the API sets, so page scripts never see a token.

- **Sign-in** (`login.html`) takes an email and password. After sign-in, admins go to `/admin.html` and everyone else to `/account.html`. Site admins can also use "Continue with Authentik", which starts at `/auth/login/authentik`. Google and GitHub sign-in start at `/auth/login/{provider}` and go through the sign-in relay Worker (see the API and Workers sections).
- **Registration** (`register.html`) creates an account. Editor and co-author roles are requests that an admin approves; a new account starts as a reader.
- Both pages set `noindex` and a `no-referrer` policy.

The header (`Header.astro`) is a text wordmark with the section links from `siteConfig.nav`. In the browser it calls `GET /auth/me`. If someone is signed in, `lib/accountLink.js` turns the "Sign in" link into a link to their account or the admin page, and admins also see a link to the charts. The comment in `accountLink.js` is clear that this only picks a link and grants nothing: `/admin.html` checks the session again, nginx puts it behind Authentik, and the API rejects admin calls from anyone who is not an admin.

### The stock chart page

`stock.html?symbol={symbol}&range={range}` shows read-only candles for NSE shares and indices inside Vela's workspace. The heading, price and address follow the chart that is open.

- Candles come from the API's `/api/market` routes (`/api/market/history` for history). The symbol search uses `/symbols.json`. `lib/chart-provider.js` adapts these to Vela and polls every 60 seconds instead of keeping a live stream open.
- `lib/chart-memory.js` keeps drawings per symbol in the browser's storage, guarded so a full or blocked storage does not break the page. The chart clears drawings when the symbol changes, so it holds one symbol's drawings at a time.
- The charts themselves are for the signed-in admin. The price and day figures are public. Anyone else sees a notice asking them to sign in as the site admin, with a link to the Authentik sign-in.

Only symbols in the API's allowlist (`server/src/market/instruments.json`) can be charted. To add one, add it there; the next site build puts it in `/symbols.json`.

### Site settings: `src/data/siteConfig.ts`

One object holds the site's name, tagline, description and URL, the author block shown in the About section, the list of research categories, and the header navigation. Change it there and every page picks it up on the next build.

### The retired service worker: `public/sw.js`

An earlier version of the site registered a service worker that answered requests from its own cache. Browsers that had it never saw new deploys: stale admin pages, stale scripts, and sign-in requests that never reached the server. The current `sw.js` replaces it: when a returning browser installs it, it clears every cache, unregisters itself and reloads open tabs from the network. It has no fetch handler, so it never intercepts anything.

The file's own comment asks that it stay deployed for a few months so returning visitors pick it up. After that it can be removed.

### The legacy pages (`*.html`, `js/`, `css/`)

These are the tools from before the Astro site. The deploy workflow copies a fixed list of them to the web root (`account.html`, `admin.html`, `dashboard.html`, `endpoints.js`, `logo-crop.png`, `js/` and `css/`; see the CI section). Other HTML files at the root are not deployed by CI.

| Page | Purpose | Status |
|---|---|---|
| `admin.html` | The editor and admin console: posts, users, subscribers, newsletter, SEO, images and the AI writing tools. Behind Authentik at nginx, and every API call it makes is checked again by the API. | Live |
| `account.html` | A signed-in reader's account page. | Live |
| `dashboard.html` | An older dashboard. | Deployed; may be unused |
| `index.html`, `login.html`, `register.html`, `post.html` at the root | Older versions of pages that the Astro site now builds. | Not deployed by CI; the Astro files replace them |
| `market.html`, `pulse-dashboard.html`, `rl-dashboard.html`, `rl-terminal.html`, `dev-platform.html`, `image-lab.html`, `preview-draft.html`, `test-infra.html`, `testbench.html` | Tools from the swarm and experiment phases. | Not deployed by CI |

#### `js/`

The scripts behind those pages, loaded as browser modules without a bundler:

- `main.js` is the admin console's entry point. It loads the remote config, signs the user in, builds the navigation, and loads the editor, the AI drawer, posts, users, subscribers, newsletter, SEO and image upload modules. Several imports carry a `?v=vps1` query so that copies cached before the move to the VPS are never reused.
- `services/api.js` is the client for the BlogsPro API. The Astro sign-in and registration pages use it too, so treat it as shared code.
- `services/ai-*-service.js` and `ai/` (`router.js`, `providers.js` and the text, image and code engines) are the browser side of the AI writing tools.
- `chart-engine/` is a small SVG chart library (lines, bars, candles, pie, gauge, heatmap, waterfall, Mermaid diagrams and more) used by the admin tools and by the server-side chart rendering. Its `format.js` also provides `escapeHtml`, which other modules use.
- `hil-view.js` draws the review queue for the "human in the loop" audit view. Its header notes that record values are escaped, manuscript HTML is sanitised, and ids travel as data attributes rather than inline script. Keep it that way if you change it.
- The rest (`editor.js`, `ai-editor.js`, `newsletter.js`, `analytics.js`, `calendar-view.js`, `intel-hub.js`, `news-wire.js` and others) are features of the admin console.

The CI smoke test checks that `/js/main.js`, `/js/hil-view.js` and `/js/chart-engine/index.js` are served after each deploy, because the admin console fails quietly without them.

### Working on the site

**Run it locally.** Start the API with `npm run serve:api` from the repository root if you need the sign-in or chart pages, then `npm run dev --prefix frontend`. The home page's data files are not in the repository, so its live sections show their built snapshot or stay hidden. To see them filled, copy a recent set of `/data/*.json` files into `frontend/public/data/` (and leave them out of commits).

**Add a home page section.** Make a component in `src/components/`, add it to `index.astro`, and if it needs live data, write a reader in `src/lib/` that follows the rules above. Add the file's publisher on the generation host and, if readers should be told when it stalls, add it to the freshness check in `workers/sentry/feed-freshness.js`.

**Check before you push.** `npm run build --prefix frontend` must pass; CI runs the same build. `npm run test:smoke` runs the Playwright `*.spec.js` tests in `tests/`. They default to the live site; set `BASE_URL` to point them at a local preview instead.

**Mind the two kinds of post page.** A change to `ArticleView.astro` changes both the curated pages and the pipeline pages, but the pipeline pages only change after `post-template.html` is redeployed and the next pipeline run fills it in again.

## Cloudflare Workers reference (`api/`, `workers/` and `scripts/*-worker.js`)

Alongside the two VPS hosts, BlogsPro runs a set of Cloudflare Workers. Some of them are still in daily use: the sign-in relay, the Sentry and Telegram bot, the market data worker and the newsletter sender. Others belong to the older "Swarm 4.0" design, in which content was generated inside Workers rather than on the VPS. Those are still deployed by `deploy-pulse.yml`, but the VPS pulse now does that work.

This section lists every Worker in the repository: where its code is, how it is deployed, what routes it answers, and which settings it reads (by name only). The status column comes from the code and from the list of Workers in the Cloudflare account, checked on 13 December 2026. A date in that column is when Cloudflare last recorded a change to the Worker; "redeployed on each push" means `deploy-pulse.yml` deployed it again that day.

### At a glance

| Worker | Code | Config | Status |
|---|---|---|---|
| Sign-in relay (`blogspro-auth`) | `scripts/auth-proxy-worker.js` | `wrangler.toml`, env `auth` | Live, redeployed on each push. Used by Google and GitHub sign-in. |
| Sentry, GitHub and Telegram bot (`blogspro-sentry-webhook`) | `workers/sentry/` | `workers/sentry/wrangler.toml` | Live, last changed 7 December. Alerts and the feed freshness check. |
| Market data (`blogspro-upstox`) | `api/upstox-worker.js` | `wrangler.upstox.toml` (also the top level of `wrangler.toml`) | Live, redeployed on each push. |
| Newsletter (`blogspro-newsletter`) | `api/newsletter-worker.js` | `wrangler.toml`, env `newsletter` | Deployed, last changed 29 November. Handles sends and unsubscribes. |
| Post SEO (`blogspro-seo-worker`) | `api/seo-worker.js` | `wrangler-seo.toml` | Deployed but stale, last changed 22 March. It rewrites `post.html`, which newer post pages no longer use. |
| KV cache (`blogspro-kv-cache`) | `workers/kv-cache.js` | `wrangler.toml`, env `kv-cache` | Deployed, last changed 29 November. Whether anything still calls it is not clear. |
| Pulse orchestrator (`blogspro-pulse`) | `scripts/pulse-worker.js` | `wrangler.toml`, env `pulse` | Legacy swarm, redeployed on each push. |
| MiroSync (`blogspro-miro-sync`) | `scripts/miro-sync-worker.js` | `wrangler.miro-sync.toml` | Legacy, redeployed on each push, kept until the VPS cutover is confirmed. |
| Data hub, relevance, auditor, SEO manager, templates, MiroFish | `scripts/data-worker.js`, `relevance-worker.js`, `auditor-worker.js`, `seo-worker.js`, `template-worker.js`, `mirofish-worker.js` | `wrangler.toml`, one env each | Legacy swarm tiers, all redeployed on each push. |
| HIL station (`blogspro-hil-station`) | `scripts/hil-worker.js` | `wrangler.toml`, env `hil-station` | Legacy review dashboard, deployed, last changed 16 April. |
| Trials | `scripts/generate-institutional-tome.js` | `wrangler.toml`, env `trials` | A test deploy of the generator. No Worker for it showed in the account. |
| Telegram HIL relay | `api/telegram-hil.js` | none found | Not deployed by any workflow. A Worker named `blogspro-hil-relay` (last changed 5 April) exists in the account and may be a hand deploy of this file. |
| Sentry webhook (old) | `api/sentry-webhook.js` | none found | Replaced by `workers/sentry/`. |

### What is deployed today

The Cloudflare account was checked on 13 December 2026. These are the BlogsPro findings.

- **The swarm is not dormant.** `deploy-pulse.yml` runs on every push to `main` that touches `scripts/` or a Wrangler file, which is most pushes. On 13 December it redeployed `blogspro-pulse`, `blogspro-mirofish`, `blogspro-miro-sync`, `blogspro-templates`, `blogspro-data-hub`, `blogspro-auditor`, `blogspro-relevance`, `blogspro-seo`, `blogspro-upstox` and `blogspro-auth`.
- **Each of those deploys also starts a swarm run.** The workflow's last job, `trigger-swarm`, calls the pulse Worker with `?freq=hourly` and the swarm token. So an hourly swarm run fires after every such push, alongside the VPS pulse.
- **Some Workers in the account are not defined anywhere in the repository.** `blogspro-ai-proxy` (last changed 15 November), `blogspro-vault` (15 April), `blogspro-pulse-pulse` (16 April, which looks like an accidental double-named deploy of the pulse Worker), `blogspro-ai` (16 March) and `blogspro-images` (15 March). `blogspro-upstox-stable` (29 November) is not defined by any Wrangler config either, though old front-end files in `js/` still name it.
- **What could not be checked.** The Worker list shows names and dates only, so whether each Worker's cron triggers fire, and whether anything sends traffic to the older ones, needs the Cloudflare dashboard's metrics. Cloud Run and any GKE cluster need access to the Google Cloud project, which this check did not have.

### The Wrangler config files

There are four Wrangler configs. Most Workers live as named environments inside `wrangler.toml`, so you deploy one with `--env {name}`.

| File | What it defines |
|---|---|
| `wrangler.toml` | A top-level Worker named `blogspro-upstox` with `api/upstox-worker.js` as its main file, plus these environments: `kv-cache`, `pulse`, `newsletter`, `mirofish`, `data-hub`, `relevance`, `auditor`, `seo`, `templates`, `hil-station`, `miro-sync`, `upstox`, `auth` and `trials`. |
| `wrangler-seo.toml` | `blogspro-seo-worker`, running `api/seo-worker.js`. |
| `wrangler.miro-sync.toml` | `blogspro-miro-sync`, with its Durable Object classes. |
| `wrangler.upstox.toml` | `blogspro-upstox`, with the `workers.dev` route on and preview URLs off. |
| `workers/sentry/wrangler.toml` | `blogspro-sentry-webhook`, with one cron trigger. |

Two files define `blogspro-upstox` (`wrangler.toml` at the top level and `wrangler.upstox.toml`). The deploy workflow uses `wrangler.upstox.toml`. If you deploy by hand, use the same file so the two do not drift.

`wrangler.toml` also commits some plain settings under each environment's `vars`. Those are not secret by design, but read the security note at the end of this README before adding anything there.

### Sign-in relay: `scripts/auth-proxy-worker.js`

This Worker is the "relay" half of Google and GitHub sign-in, described in full in the API section under "Google and GitHub sign-in". In short:

1. Sign-in starts on the VPS at `https://blogspro.in/auth/login/{provider}`.
2. The provider apps have this Worker's callback address registered, so the provider sends the browser back here with a code.
3. The Worker exchanges the code using the client secret, which only it holds.
4. It signs the identity the provider confirmed with a shared bridge secret, and sends the browser to `/auth/bridge` on the VPS.
5. The VPS checks the signature and its own state cookie, then creates the session.

The Worker answers `/health` and the provider callbacks. It reads `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `OAUTH_BRIDGE_SECRET`. The bridge secret must match the API's setting of the same purpose on the web host.

This split exists so the provider client secrets never have to live on the VPS. If you move the callback to the VPS (the API's "direct" mode), you can retire this Worker; until then, sign-in breaks if it is down.

**Deploy:** `deploy-auth.yml`, or `npx wrangler deploy --env auth`.

### Sentry, GitHub and Telegram bot: `workers/sentry/`

This Worker joins Sentry alerts, GitHub events and a Telegram bot, and it runs the home page feed freshness check.

**Routes:**

| Method and path | What it does |
|---|---|
| `GET /` | Health check. |
| `GET /freshness` | Returns the age of each home page data file and any problems, as JSON. Read-only; it sends nothing. |
| `GET /setup-webhook` | Registers the Telegram webhook. Visit it once after each deploy. |
| `POST /` | Receives Sentry alerts. |
| `POST /telegram` | Receives Telegram bot updates (commands and button presses). |
| `POST /github` | Receives GitHub webhooks (pushes, pull requests, issues and workflow runs). |
| `/subscribe`, `/newsletter`, `/notify-registration` | Newsletter sign-ups and new-registration notices. |

**Bot commands:**

| Command | What it does |
|---|---|
| `/status` | Lists unresolved Sentry issues, each with a Resolve button. |
| `/subscribers` | Shows the newsletter subscriber count from the BlogsPro API. |
| `/posts` | Shows the last five published posts from the API. |
| `/deploy` | Starts a deploy workflow through `workflow_dispatch`. The code's comment still calls this a GitHub Pages deploy, which is out of date: the site is on the VPS now. Check which workflow it starts before relying on it. |
| `/resolve all` | Resolves every unresolved Sentry issue. |
| `/help` | Lists the commands. |

**Schedule:** one cron trigger, every ten minutes. Cloudflare's free plan allows five cron triggers per account, so this Worker keeps a single one and does two jobs on it:

- **Every run:** the feed freshness check in `feed-freshness.js`. It reads `https://blogspro.in/data/*.json` the way readers get them, from outside both VPS hosts. When a file goes stale it sends one Telegram message, then a reminder every six hours while it stays stale, and one more when it recovers.
- **The run in the 09:00 UTC slot (14:30 IST):** a daily summary of Sentry issues, subscribers and new posts. `schedule.js` decides which run that is, allowing for runs that start a few seconds late. Keep `SCHEDULE_CRON` in `schedule.js` equal to the cron in `wrangler.toml`.

**Storage:** it reads and writes through `scripts/lib/vps-store.js`, so it uses the BlogsPro API like the pipeline does. It also has a KV binding named `KV` for its own state.

**Settings it reads:** `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `GITHUB_PAT`, `GITHUB_REPO`, `GITHUB_WEBHOOK_SECRET`, `TELEGRAM_BOT_TOKEN` (or `TELEGRAM_TOKEN`), `TELEGRAM_CHAT_ID` (or `TELEGRAM_TO`), `NEWSLETTER_SECRET` and `RESEND_API_KEY`, plus the API URL and service token that `vps-store.js` needs.

**Tests:** `workers/sentry` has tests in `scripts/lib/__tests__/` (`feed-freshness.test.js`, `sentry-schedule.test.js`, `github-dispatch.test.js` and `github-contents.test.js`), which run with `npm test`.

**Deploy:** `deploy-sentry.yml`. It creates the KV namespace if it does not exist and writes its id into the config at deploy time, so the id is not committed.

### Market data: `api/upstox-worker.js`

A REST client for the Upstox V2 API, written without the Upstox SDK (which is over 10 MB) so that it fits in a Worker.

| Route | What it returns |
|---|---|
| `/health` | Health check. |
| `/quotes` | Live quotes for the symbols asked for. |
| `/ohlc` | Open, high, low and close for the symbols asked for. |
| `/historical` | Historical candles. |
| `/market-status` | Whether the market is open. |
| `/global` | Global instruments. |
| `/calendar`, `/calendar-india` | Economic calendars. |

It keeps a USD/INR rate in memory for the life of the Worker instance, seeded with a recent value and updated whenever a live rate comes in, so that converting commodity prices to rupees never fails just because the USD/INR quote is missing.

**Settings:** `UPSTOX_ACCESS_TOKEN`. Upstox access tokens expire daily, so the token needs refreshing; `upstox-snapshot.yml` and `deploy-upstox.yml` both handle it.

**Deploy:** `deploy-upstox.yml` (Wrangler 3, with `wrangler.upstox.toml`).

### Newsletter: `api/newsletter-worker.js`

| Method and path | What it does |
|---|---|
| `GET /calendar` | A public economic calendar for the site, built from the Forex Factory weekly feed with Trading Economics as a fallback. It exists so the browser does not hit cross-origin limits. |
| `GET /calendar-india` | The same for Indian events. |
| `OPTIONS` (any path) | CORS preflight. |
| `GET` (any other path) | Handles unsubscribe links. A bad link gets a 400. |
| `POST` (any path) | Sends a newsletter to all subscribers through Resend's batch email API. |

A send must carry either the newsletter secret in its body or the swarm token in an `X-Swarm-Token` header; otherwise it gets a 401. It returns how many emails were sent.

**Settings:** `NEWSLETTER_SECRET`, `RESEND_API_KEY`, `SWARM_INTERNAL_TOKEN`.

**Deploy:** `deploy-newsletter.yml`, or `npx wrangler deploy --env newsletter`.

### Post SEO: `api/seo-worker.js`

This Worker sits in front of `post.html`. For any other path it passes the request through unchanged. For `post.html` it fetches the post from the API at `/api/public/data/posts/{id}` and rewrites the page's title, description and social tags, so that a shared link shows the post's own preview.

Newer post pages are static files under `p/{slug}.html` built by `build-static.js`, with their tags written in at build time, so this Worker matters only for old `post.html?id=...` links. It reads `BLOGSPRO_API_URL`.

**Deploy:** `deploy-seo.yml`, with `wrangler-seo.toml`.

### KV cache: `workers/kv-cache.js`

A small caching proxy for AI and chart responses. It hashes the method, path and body of each request into a cache key. For a `GET` it answers from KV when it can. Otherwise it forwards the request to the address given in the `target` query parameter, and caches successful `GET` replies for 5 minutes (anything under `/briefings/`) or one hour (everything else). It answers `/health` and needs a KV binding named `CACHE_KV`.

It forwards to whatever address `target` names, without a list of allowed hosts. Anyone who knows its address could use it as a general proxy. If it is still needed, consider limiting `target` to the hosts the site uses; if it is not, consider removing it.

**Deploy:** `deploy-kv-cache.yml`, or `npx wrangler deploy --env kv-cache`.

### The legacy swarm Workers

These Workers are the "Swarm 4.0" hierarchy, in which a pulse orchestrator Worker called a set of specialist Workers through service bindings to write each report. The VPS pulse replaced that flow for everyday content (see the pipeline section), but `deploy-pulse.yml` still deploys all of them and sets their secrets on most pushes to `main`, and then starts an hourly swarm run (see "What is deployed today" above). They are legacy in design, not switched off.

#### Pulse orchestrator: `scripts/pulse-worker.js` (env `pulse`)

| Path | What it does |
|---|---|
| `/health`, `/ping`, `/status`, `/bridge-health` | Health and status. |
| `/dispatch`, `/api/dispatch-status` | Starts a swarm run and reports on it. |
| `/api/trigger-github` | Starts a GitHub workflow. |
| `/api/inngest` | The Inngest endpoint for durable steps. |
| `/api/internal/audit` | Internal audit calls. |
| `/api/swarm/telemetry` | Recent telemetry entries, newest first, for the dashboard. |
| `/ai-gateway` | Passes AI calls through the shared provider pool. |
| `/news` | A news feed for the swarm. |
| `/telegram-webhook` | Telegram updates for the swarm's bot. |

Its environment has:

- a KV binding named `KV`;
- plain settings including `MIRO_SYNC_URL` (`https://sync.blogspro.in`), `BASE_URL`, `PROJECT_DOMAIN` and model names;
- service bindings `DATA_HUB`, `RELEVANCE`, `AUDITOR`, `TEMPLATE_ENGINE`, `SEO_MANAGER` and `MIROFISH`, one for each specialist Worker below;
- Durable Object bindings `MIRO_SYNC_DO`, `INGESTOR_DO` and `MANUSCRIPT_DO`, which point at classes in `blogspro-miro-sync`;
- an Analytics Engine binding named `ANALYTICS`, writing to the `swarm_telemetry` dataset;
- four cron triggers: `0 * * * *` (hourly), `0 4 * * *` (09:30 IST daily), `0 5 * * 1` (10:30 IST Mondays) and `0 6 1 * *` (11:30 IST on the 1st of each month).

Those cron triggers mean this Worker may still be starting swarm runs on its own schedule, alongside the VPS timers. If you want only the VPS to generate content, check the Worker's logs in Cloudflare and consider removing the triggers.

It reads, among others, `GEMINI_API_KEY`, `GROQ_API_KEY`, `SAMBANOVA_API_KEY`, `HF_TOKEN`, `GH_PAT`, `TELEGRAM_BOT_TOKEN`, `VAULT_MASTER_KEY`, `ASSET_DOMAIN` and `NGROK_DOMAIN`.

#### Specialist Workers

| Env | Code | Role, from its own header |
|---|---|---|
| `data-hub` | `scripts/data-worker.js` | Pulls global market and macro data, snapshots it to R2 and hands JSON snapshots to the other tiers. Checks `SWARM_INTERNAL_TOKEN`. |
| `relevance` | `scripts/relevance-worker.js` | Scores news for impact (0 to 100), condenses market data and picks "the lead" story. |
| `auditor` | `scripts/auditor-worker.js` | Checks a draft's structure, repairs broken HTML or JSON, checks sources, and feeds scores back. |
| `seo` | `scripts/seo-worker.js` | Keeps a sitemap and RSS feed in R2 and writes structured data for reports. (Not the same as `api/seo-worker.js`.) |
| `templates` | `scripts/template-worker.js` | Turns Markdown into the styled HTML the reports use. |
| `mirofish` | `scripts/mirofish-worker.js` | A "consensus" tier run beside the research tiers. Checks `SWARM_INTERNAL_TOKEN`. It is deployed (by the `deploy-discovery` job); whether it does useful work today is not clear from the code. |

#### MiroSync: `scripts/miro-sync-worker.js` (`blogspro-miro-sync`)

The Cloudflare host for MiroSync, a shared editing bridge built on Yjs. All its routing and Yjs logic lives in `scripts/lib/miro-sync-core.js`, which the VPS service `scripts/miro-sync-server.js` also uses. Its header asks that it stay deployable until the move to the VPS is confirmed; `docs/miro-sync-vps-cutover.md` has the steps to follow before deleting it.

It defines three Durable Object classes:

- `MiroSyncS` holds a shared document and saves after every change, because a Durable Object can be evicted at any time (the Node host waits and batches saves instead);
- `DataIngestorS` and `ManuscriptAggregatorS` are stubs that return a fixed reply.

Its migration tag is `v5_4_2_o_cleanup_legacy`. Because Durable Object migrations cannot be undone easily, do not change or remove the classes without reading the cutover doc first.

#### HIL station: `scripts/hil-worker.js` (env `hil-station`)

A "human in the loop" review dashboard for the swarm, at `https://hil.blogspro.in` (set as `HIL_STATION_URL`). Requests must present the swarm token.

| Path | What it does |
|---|---|
| `/api/pending` | Lists drafts waiting for review. |
| `/api/action` | Approves or rejects a draft. |
| `/telegram/webhook` | Lets reviewers act from Telegram. |

It reads `SWARM_INTERNAL_TOKEN` and `TELEGRAM_BOT_TOKEN`.

#### Trials (env `trials`)

Deploys `scripts/generate-institutional-tome.js` itself as a Worker with `TRIALS_MODE` set, so the generator can be tried in the Worker runtime. It is deployed only by the manual `institutional-trials.yml` workflow.

### Files that look like Workers but are not deployed

- `api/telegram-hil.js` is a standalone Telegram relay for HIL approvals that forwards to Inngest (`INNGEST_URL`, `INNGEST_EVENT_KEY`). No Wrangler config or workflow deploys it.
- `api/sentry-webhook.js` is an early Sentry webhook. `workers/sentry/` replaced it.
- `bootstrap-worker.js` and `deploy-worker.js` at the repository root are old helper scripts, not Worker code.

### Deploying a Worker by hand

You need Node and the Cloudflare account ID and an API token in your environment (`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`). Then, from the repository root:

```bash
npx wrangler deploy --env auth                       # an environment in wrangler.toml
npx wrangler deploy --config wrangler-seo.toml       # a Worker with its own config
npx wrangler@3 deploy --config wrangler.upstox.toml  # Upstox uses Wrangler 3 in CI
cd workers/sentry && npx wrangler deploy             # the Sentry bot (needs its KV id set)
```

To set a secret on a Worker:

```bash
npx wrangler secret put {NAME} --env {environment}
```

Prefer the workflows over manual deploys. They set the same secrets every time, so a manual deploy that forgets one does not leave a Worker half configured.

## CI and deployment reference (`.github/workflows/`)

The repository has 21 GitHub Actions workflows. Only a few of them decide whether the live site works. The rest deploy individual Cloudflare Workers, run scheduled maintenance, or are tools you start by hand. This section explains each one: what starts it, what it runs, which secrets it needs (by name only), and how much it matters today.

Times below are given in UTC, as GitHub uses, with India time (IST, UTC+05:30) beside them.

### The ones that matter most

If you only read part of this section, read this table. These are the workflows that gate or ship the site.

| Workflow | Why it matters |
|---|---|
| `deploy.yml` ("BlogsPro CI") | Runs every test suite and builds the site on every push and pull request to `main`. On `main` it also deploys the site, relays it to the web VPS, optionally deploys the API, and fails unless the public site serves the new commit. |
| `pr-tests.yml` | A second, lighter test run on every pull request. |
| `smoke-test.yml` | A browser test of the live site after each deploy from `main`. |
| `deploy-pulse.yml` | Deploys the Cloudflare Workers that make up the older "swarm" hierarchy and sets their secrets. |
| `dependabot-automerge.yml` | Approves and labels Dependabot pull requests. |

### `deploy.yml`: BlogsPro CI

This is the workflow whose status shows beside each commit on `main`.

**Starts on:** a push to `main`, a pull request into `main`, or a manual run (`workflow_dispatch`).

It has two jobs.

#### Job 1: Test & Build

It runs on every trigger. In order, it:

1. installs dependencies for the repository root and for `frontend/`;
2. runs the pipeline and chart tests with `node --test 'tests/*.test.mjs'`;
3. runs `npm test`, which runs `node --test "scripts/lib/__tests__/*.test.js"` (the step is labelled "API server tests");
4. runs the article recovery tests with `python3 -m unittest scripts/test_recover_articles.py`;
5. builds the Astro site with `npm run build --prefix frontend`;
6. uploads `frontend/dist/` as an artifact named `site`.

Any failing step fails the job, and a failed job stops the deploy.

#### Job 2: Deploy to VPS

It runs only for a push to `main` (not for pull requests or manual runs on other branches), and only after Job 1 succeeds.

1. **Require a deploy key.** It fails at once if neither `ORACLE_SSH_KEY` nor `VPS_SSH_KEY` is set, rather than skipping the deploy quietly. Before this check existed, deploys were sometimes skipped without anyone noticing.
2. **Download the site artifact** built in Job 1.
3. **Configure SSH.** It writes the deploy key and a pinned host key. The host key is written in the workflow itself, and the `VPS_KNOWN_HOSTS` secret overrides it when set. SSH runs with `StrictHostKeyChecking=yes`, so a changed host key stops the deploy.
4. **Sync the site.** Two `rsync` copies go to the web root (`/var/www/blogspro`) as the `ubuntu` user:
   - `frontend/dist/` is copied without `--delete`, because the web root also holds the briefings the VPS pulse writes every hour. `sitemap.xml` and `robots.txt` are excluded, because the server owns them (see the pipeline section).
   - A fixed list of legacy files is copied too: `account.html`, `admin.html`, `dashboard.html`, `endpoints.js`, `logo-crop.png`, and the `js/` and `css/` folders. These are the parts of the old site that are still in use.
5. **Sync the pipeline.** `scripts/` is copied to the web root, along with the one source file the pipeline reads there, `frontend/src/data/articles.ts` (the sitemap lists the curated articles from it).
6. **Relay to web VPS.** `blogspro.in` is served by the web VPS, whose address (`10.0.0.159`) is private, so the runner can only reach the pulse VPS, and steps 4 and 5 stop there. This step pipes `deploy/vps/relay-to-web.sh` into an `ssh` session on the pulse VPS, which `rsync`s exactly the paths just deployed to the web VPS with the key `run-pulse.sh` already uses. Nothing is installed on either host. Before this step, a merge reached the public site only when the next pulse timer ran, up to eight hours later. The script refuses unsafe path names and uses the same credential exclusions as `run-pulse.sh`.
7. **Deploy API** (only when the repository variable `DEPLOY_API` is `true`). It streams a tarball of `server/` (without `test/`, `deploy/`, and with a `REVISION` file holding the commit) through the pulse VPS to `sudo /usr/local/sbin/blogspro-deploy-api` on the web VPS. That script (`deploy/vps/deploy-api.sh`) unpacks the release beside `/opt/blogspro-api`, swaps it in, restarts `blogspro-api`, polls `/api/health` on the API's own port and, if the service does not become healthy, swaps the previous release back and fails. The step finishes by requesting `/api/health` through nginx, which answers `{"ok":true,"commit":"<sha>"}` (the commit comes from `server/REVISION`, written by the deploy; `null` on a local run), and fails unless the commit is the one being deployed. See "Deploying the API" for the one-time setup on the web VPS.
8. **Verify the public site.** The build job writes `version.json` (`{commit, builtAt}`) into the site before it is uploaded. `scripts/deploy/verify-live.mjs` requests `https://blogspro.in/version.json` with a unique query string for up to five minutes and fails the run unless it names this commit. A green run therefore means the public site, not just the pulse VPS, has the new files.
9. **Smoke check.** It requests `/`, `/login.html`, `/js/main.js`, `/js/hil-view.js` and `/js/chart-engine/index.js` from `https://blogspro.in`, each with a query string unique to the run so a cached 404 cannot hide a fix. Each must return 200. It then requests `/admin.html`, which nginx puts behind an Authentik sign-in. That page passes with a 200, or with a 302 to the Authentik outpost on `blogspro.in`. Any other answer fails the deploy.

**Secrets:** `ORACLE_SSH_KEY` or `VPS_SSH_KEY` (either one works as the deploy key), and optionally `VPS_KNOWN_HOSTS`. If neither key is set, the job fails with a message saying the site was not updated.

The workflow reads the repository with `contents: read` permission only. Its `concurrency` group is per branch: a newer run cancels an older one on pull requests, but on `main` it never cancels a deploy halfway through its copy.

### `pr-tests.yml`

**Starts on:** any pull request.

It runs `npm test`, `node --test tests/articleContent.test.mjs` and `npm run test:charts`. It overlaps with Job 1 of `deploy.yml`, which already runs these suites, so it is mainly a faster signal on pull requests.

### `smoke-test.yml`

**Starts on:** `workflow_run`, after "BlogsPro CI" finishes on `main`.

It installs Playwright's Chromium and runs `npm run test:smoke`, which runs `playwright test` with `playwright.config.js` against the live site. It sends the result to Telegram.

**Secrets:** the Telegram bot token and chat ID.

### `dependabot-automerge.yml`

**Starts on:** a pull request being opened or reopened.

For pull requests opened by Dependabot, it approves the pull request and adds a label. It uses only the built-in `GITHUB_TOKEN`. CI still has to pass before anything merges.

### Cloudflare Worker deploys

Each of these deploys one or more Workers with Wrangler when its own files change. The worker code itself is described in the Workers section.

| Workflow | Starts on | What it runs | Secrets (names only) |
|---|---|---|---|
| `deploy-auth.yml` | A push to `main` that changes `scripts/auth-proxy-worker.js` or `wrangler.toml`, or a manual run | `wrangler deploy --env auth` | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `GH_CLIENT_ID`, `GH_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` |
| `deploy-kv-cache.yml` | A push that changes `workers/kv-cache.js` or `wrangler.toml` | `wrangler deploy --env kv-cache` | The Cloudflare account and token |
| `deploy-newsletter.yml` | A push that changes `api/newsletter-worker.js` or `wrangler.toml` | `wrangler deploy --env newsletter` | `NEWSLETTER_SECRET`, `RESEND_API_KEY`, the Telegram pair |
| `deploy-seo.yml` | A push that changes `api/seo-worker.js` or `wrangler-seo.toml` | `wrangler deploy --config wrangler-seo.toml` | The Cloudflare account and token |
| `deploy-upstox.yml` | A push that changes `api/upstox-worker.js` or `wrangler.upstox.toml` | `npx wrangler@3 deploy --config wrangler.upstox.toml`, then puts `UPSTOX_ACCESS_TOKEN` as a Worker secret | `UPSTOX_ACCESS_TOKEN` and the Cloudflare pair |
| `deploy-sentry.yml` | A push that changes anything under `workers/sentry/` | Creates the worker's KV namespace if needed, writes its id into the config at deploy time, deploys, and puts the worker's secrets | `SENTRY_AUTH_TOKEN`, `GITHUB_PAT`, `WEBHOOK_SECRET` (stored on the worker as `GITHUB_WEBHOOK_SECRET`), `RESEND_API_KEY`, `NEWSLETTER_SECRET`; it also writes `SENTRY_ORG` and `SENTRY_PROJECT` as secrets |
| `deploy-pulse.yml` | A push that changes anything under `scripts/`, or `wrangler.toml`, or `wrangler.miro-sync.toml` | See below | Many AI provider keys, `GH_PAT` (stored as `GH_TOKEN`), `SWARM_INTERNAL_TOKEN`, `VAULT_MASTER_KEY`, `SENTRY_DSN`, the Inngest keys and the OAuth client secrets |

#### `deploy-pulse.yml` in more detail

Its display name is "Deploy Swarm 4.0 hierarchy". It uses `cloudflare/wrangler-action` at version 3.114.17 and:

1. deploys `blogspro-miro-sync` from `wrangler.miro-sync.toml` first, because the pulse worker binds to its Durable Object classes and the deploy fails if they do not exist yet;
2. deploys the `wrangler.toml` environments;
3. loops over the environments `data-hub`, `relevance`, `auditor`, `seo`, `upstox`, `pulse`, `miro-sync`, `mirofish`, `newsletter`, `templates` and `auth`, putting each one's secrets with `wrangler secret put`;
4. puts the `hil-station` secrets separately;
5. in a last job, `trigger-swarm`, calls the pulse Worker with `?freq=hourly` and the `X-Swarm-Token` header, so every run of this workflow also starts a swarm run. A failed call only prints a warning.

Because its trigger covers all of `scripts/**`, this workflow runs on almost every change to pipeline code, including changes that only affect the VPS jobs. That is harmless but slow, and it redeploys Workers that may not have changed.

### Scheduled workflows

| Workflow | Schedule (UTC) | Schedule (IST) | What it runs |
|---|---|---|---|
| `manual-dispatch.yml` | `0 5 * * *`, `0 6 * * 1`, `30 7 1 * *` | 10:30 daily, 11:30 Monday, 13:00 on the 1st | `export-swarm-config`, the tome generator, `generate-pdf`, then `npm run ecc:governance`. Also runs by hand with a frequency and a mode (`worker` or `archive`). |
| `market-data-sync.yml` | `0 23 * * *` | 04:30 daily | `scripts/sync-market-data.cjs`, with `YAHOO_FINANCE_API_KEY`. |
| `sentry-auto-resolve.yml` | `0 * * * *` | Every hour | `scripts/auto-resolve-sentry.js` |
| `sentry-monitor.yml` | `0 */6 * * *` | 05:30, 11:30, 17:30, 23:30 | The same script as above. |
| `upstox-snapshot.yml` | `30 3 * * 1-5`, `0 10 * * 1-5` | 09:00 and 15:30, Monday to Friday (market open and close) | `scripts/fetch-upstox-read-only.js` |

`manual-dispatch.yml` is a leftover from before the VPS pulse took over generation, and it runs the swarm engine on GitHub's runners. Its runs overlap with the VPS timers. Whether it should still be on a schedule is a decision for the owner; this README does not change it.

The two Sentry workflows run the same script on two schedules. One is probably enough.

### Workflows you run by hand

| Workflow | Inputs | What it runs |
|---|---|---|
| `institutional-research.yml` | `freq` (`hourly`, `daily`, `weekly` or `monthly`) and `type` (`article` or `pulse`) | The tome generator and `generate-pdf-worker` on a GitHub runner. Useful for a one-off report without touching the VPS. |
| `institutional-trials.yml` | none | The tome generator in trial mode, then `wrangler deploy --env trials`. |
| `kv-prewarm.yml` | none (also starts on a push that changes `articles/weekly/index.json` or any `briefings/**/index.json`) | `scripts/prewarm-gcp.js`, which warms caches for new content. |
| `nse-holidays.yml` | `circular_url` | Connects to the generation VPS over SSH and runs the NSE holidays job with the given circular. The address must be an NSE circular PDF; the job refuses anything else. |
| `sync-secrets.yml` | none (also starts on a push that changes its own files) | `scripts/sync-secrets.mjs`, which copies secrets from GitHub to the places that need them. |

### Secrets: where they live

Secrets are kept in three places. None of them should ever be in a file in this repository.

| Where | What it holds | How it gets there |
|---|---|---|
| GitHub repository secrets | Everything the workflows above use: SSH keys, Cloudflare credentials, AI provider keys, OAuth client secrets, Telegram, Resend, Sentry and Inngest keys | Added by hand in the repository settings. |
| Cloudflare Worker secrets | Each Worker's own copy of the keys it needs | Put by the deploy workflows with `wrangler secret put`, or by `sync-secrets.yml`. |
| The two VPS hosts | The API's settings and the pipeline's keys | Environment files and systemd units on each host, set up by hand. |

When you rotate a key, change it in GitHub first, then rerun the matching deploy workflow (or `sync-secrets.yml`) so the Workers pick it up, then change it on the hosts. The API on the web host and the jobs on the generation host do not read GitHub secrets.

### Running the same checks locally

Before you push, these commands reproduce what CI runs:

```bash
# From the repository root
npm ci
npm ci --prefix frontend

node --test 'tests/*.test.mjs'                  # pipeline and chart tests
npm test                                        # scripts/lib/__tests__
python3 -m unittest scripts/test_recover_articles.py
npm run build --prefix frontend                 # the Astro build
```

The API in `server/` has its own tests; see the API section. The Playwright smoke test (`npm run test:smoke`) needs Playwright's browsers installed (`npx playwright install chromium`) and checks the live site by default, so it is not part of the local pre-push routine.

### What deploys what

A quick map of which change reaches production by which route:

| You change | It reaches production through |
|---|---|
| Anything in `frontend/` | `deploy.yml` (on merge to `main`) |
| `account.html`, `admin.html`, `dashboard.html`, `endpoints.js`, `js/`, `css/` | `deploy.yml` (the legacy paths list) |
| `server/` (the API) | `deploy.yml` "Deploy API" when `DEPLOY_API` is `true` (after the one-time setup in "Deploying the API"); otherwise by hand on the web VPS |
| `scripts/` used by the VPS jobs | The next timer run on the generation VPS, once its checkout is updated with `git pull` |
| `deploy/vps/` units or scripts | By hand on the generation VPS (copy, `daemon-reload`) |
| A Cloudflare Worker | The matching `deploy-*.yml` workflow |
| Other legacy root `.html` pages | Nothing. They are not in the deploy list, so editing them changes nothing live. |

That last row catches people out. The repository root still has many old HTML pages, but `deploy.yml` copies only the listed legacy paths, so the rest are not served from this repository any more.

### When CI fails

| Failing step | Usual cause |
|---|---|
| Pipeline and chart tests | A change in `scripts/lib/` or `js/chart-engine/` broke a test in `tests/`. Run the single file with `node --test tests/{file}.test.mjs`. |
| API server tests | A change in `scripts/lib/` broke a test in `scripts/lib/__tests__/`. |
| Article recovery tests | A change to `scripts/recover_articles.py` or the article data it reads. |
| Build site | An Astro build error. Run `npm run build --prefix frontend` locally to see it in full. |
| Require a deploy key | Both `ORACLE_SSH_KEY` and `VPS_SSH_KEY` are missing or empty. |
| Configure SSH or Sync site | The web host's SSH host key changed, or the host is down. Do not turn host key checking off; update `VPS_KNOWN_HOSTS` once you have checked the new key on the host itself. |
| pages build and deployment | Not part of this repository's workflows. GitHub Pages is still switched on, so GitHub builds the repository as a Pages site on every push to `main`, and that build fails. Turn Pages off in the repository settings. |
| Relay to web VPS | The pulse VPS could not reach the web VPS over the private network, or `ubuntu` on the pulse VPS has no working key for it (`ssh -o BatchMode=yes ubuntu@10.0.0.159 true` from the pulse VPS). |
| Deploy API | `blogspro-deploy-api` is not installed on the web VPS, the sudoers rule is missing, or the new release failed its health check (the log shows `rolling back`; the failed release stays in `/opt/blogspro-api.failed`). |
| Verify the public site | The files reached the pulse VPS but `blogspro.in` serves an older `version.json`: the relay step did not run, the web VPS nginx serves a different root, or a Cloudflare rule caches `/version.json` ignoring the query string. |
| Smoke check | A page returned something other than 200 (or, for `/admin.html`, other than 200 or the Authentik redirect). Check nginx on the web host and whether the sync copied the file. |

## Repository map, tests and tooling

The repository has grown over several designs: a Firebase and GitHub Pages site, a Cloudflare Workers "swarm", a short Kubernetes phase, and now the two VPS hosts. Much of each phase is still in the tree. This section marks each top-level item as **live** (used by the current site or pipeline), **legacy** (kept for a reason, or still deployed, but no longer the main path) or **stray** (a leftover with no part in any running system). Where a label is a judgement rather than something the code states, it says so.

Nothing here has been deleted. The labels are to help you find your way and to make a later clean-up easier to plan.

### Top-level folders

| Folder | What it holds | Status |
|---|---|---|
| `.github/` | Workflows and Dependabot settings (see the CI section). | Live |
| `.claude/` | Settings, rules, agents, commands and the `hooks-antigravity/` scripts that the `ecc:*` npm scripts run. | Live, for AI coding tools only |
| `server/` | The BlogsPro API on the web host: `index.js`, `src/`, `test/`, `deploy/` (the systemd unit, an example env file and nginx snippets) and `scripts/` (`build-instruments.mjs`, `set-role.mjs`). See the API section. | Live |
| `frontend/` | The Astro site. See the website section. | Live |
| `scripts/` | The generation pipeline, the home page data publishers, the Worker sources for the swarm, and many one-off scripts (see below). | Mixed |
| `scripts/lib/` | Shared modules for the pipeline: the AI service, the edition builders, `vps-store.js`, the market calendar, PDF and chart helpers, and the unit tests in `scripts/lib/__tests__/`. | Live |
| `deploy/` | `deploy/vps/` (the systemd units, timers and run scripts for the generation host), `deploy/miro-sync/` and `deploy/cloud-run-mirofish.yaml`. | `vps/` live; the rest legacy |
| `workers/` | `kv-cache.js` and the Sentry, GitHub and Telegram bot in `workers/sentry/`. | Live (the KV cache is deployed; whether anything calls it is not clear) |
| `api/` | Older standalone Workers: newsletter, post SEO, Upstox, the old Sentry webhook and the Telegram relay. See the Workers section for which are still deployed. | Mixed |
| `js/`, `css/` | Scripts and styles for the legacy admin and account pages. | Live |
| `tests/` | Node test files (`*.test.mjs`), Playwright specs (`*.spec.js`) and fixtures. | Live |
| `briefings/` | The briefing indexes and files (`hourly/`, `daily/`, `weekly/`, `monthly/`). The site build reads the indexes from here. | Live |
| `articles/` | Weekly and monthly reviews and their indexes. | Live |
| `p/` | Older generated post pages at the root. The live post pages are written into the web root by `build-static.js`, not from this folder. | Legacy |
| `public/` | `articles/`, `briefings/` and a `sitemap.xml` at the root. Not the Astro `frontend/public/`. | Probably legacy |
| `dist/` | About 40 generated `swarm-hourly-*.html` files committed from the swarm era. Not the Astro build output, which is `frontend/dist/`. | Stray |
| `blogspro/` | A nested `briefings/` folder. | Stray |
| `archive/` | Old copies of `generate-article.js` and `generate-briefing.js`. | Legacy |
| `manuscripts/` | Swarm manuscripts (`v7/`). | Legacy |
| `knowledge/` | `market_history.json`, a 5,000-ticker list, and a reinforcement-learning heartbeat file. | Legacy (check before removing: some scripts may still read the ticker list) |
| `prompts/` | One prompt file for institutional summaries. | Legacy |
| `mirofish/` | A vendored copy of an outside project, MiroFish, with its own README, licence, Dockerfiles, backend and frontend. | Legacy; the `blogspro-mirofish` Worker is deployed, but whether a Cloud Run service runs this code was not checked |
| `k8s/` | Kubernetes manifests: a deployment, cron jobs for hourly, daily, weekly and monthly swarm runs, and a secrets template with empty values. | Legacy; no workflow applies it, and whether a cluster still exists was not checked |
| `artifacts/` | One generated PDF. | Stray |
| `downloads/` | Downloaded RBI and SEBI PDFs. | Stray |
| `scratch/` | Debug scripts (`check_dupes.py`, `debug-gh-404.js`, `list-models.js` and others). | Stray |
| `test-output/` | Output from an old storage test. | Stray |
| `docs/` | `vps-api-design.md`, `miro-sync-vps-cutover.md` and a `superpowers/` folder of planning notes. | Live |

### Top-level files

The root of the repository holds configuration, a few files the deploy still copies, scripts from older deploy methods, and a number of leftovers. They are grouped below.

#### Configuration and build

| File | Purpose | Status |
|---|---|---|
| `package.json`, `package-lock.json` | Root dependencies and npm scripts (table below). | Live |
| `playwright.config.js` | Playwright settings: tests in `tests/`, files matching `*.spec.js`, one worker, a retry on CI, and `BASE_URL` defaulting to the live site. | Live |
| `wrangler.toml`, `wrangler-seo.toml`, `wrangler.miro-sync.toml`, `wrangler.upstox.toml` | Cloudflare Worker configs (see the Workers section). | Live |
| `CNAME` | The custom domain file from the GitHub Pages era. | Legacy (harmless) |
| `Dockerfile` | A Node 20 image with Chrome for the swarm engine on Kubernetes. Not used by the VPS hosts. | Legacy |
| `robots.txt`, `sitemap.xml`, `ads.txt`, `favicon*`, `logo*` | Site files from before the Astro build. The live sitemap is written by the pipeline, and the deploy does not copy these root files. | Legacy |
| `endpoints.js`, `logo-crop.png` | Used by the legacy admin pages and copied by the deploy. | Live |

#### Old deploy and helper scripts at the root

`bootstrap-worker.js`, `create-deploy-zip.js`, `deploy-payload.json`, `deploy-to-github.js`, `deploy-worker.js`, `local-deploy-server.js`, `pre-flight-check.js`, `push-to-github.js` and `resolve-feedback.js` come from the GitHub Pages and Workers phases. No workflow or service calls them. Treat them as legacy, and read one before running it: some push to GitHub or deploy Workers directly.

#### Stray files at the root

These are leftovers from experiments and debugging. None of the workflows, services or npm scripts refer to them.

- Text dumps: `history_*.txt`, `old_index_js.txt`, `recovered_js.txt`, `models.txt`.
- Process id files: `pulse.pid`, `pulse_recovery.pid`.
- Generated reports: `swarm-daily-*.pdf`, `institutional-metadata.json`.
- Test scripts and their output: `test.js`, `test3.js`, `verify-4.3.mjs`, `test-result.txt`.

Before deleting any of them, open them. The text dumps in particular may hold copied output; it is worth checking once.

#### Legacy HTML pages at the root

See the website section for the full list. In short, `admin.html`, `account.html` and `dashboard.html` are deployed. `index.html`, `login.html`, `register.html` and `post.html` are older versions of pages the Astro site now builds. The rest (`market.html`, `pulse-dashboard.html`, `rl-dashboard.html`, `rl-terminal.html`, `dev-platform.html`, `image-lab.html`, `preview-draft.html`, `test-infra.html`, `testbench.html`) are tools from the swarm and experiment phases and are not deployed.

### What is in `scripts/`

`scripts/` has about 150 files. They fall into a few groups.

**The live pipeline** (run by the systemd services on the generation host; see the pipeline section):

- `generate-article.js` and `generate-briefing.js`, the generators;
- `build-static.js`, which writes post pages from the API and the sitemap;
- `generate-sitemap.js`;
- the home page publishers, `publish-home-*.js` (bonds, calendar, charts, forecasts, intraday, markets, movers, NSE holidays, policy, stocks and Wickline);
- `nse-trading-day.mjs`, which the timers use to skip market holidays;
- `token-report.js`, behind `npm run token-report`;
- `local-api-server.js`, behind `npm run serve:api`;
- `miro-sync-server.js` and `miro-sync-seed.mjs` for the VPS host of MiroSync.

**Worker sources** (deployed to Cloudflare; see the Workers section): `auth-proxy-worker.js`, `pulse-worker.js`, `data-worker.js`, `relevance-worker.js`, `auditor-worker.js`, `seo-worker.js`, `template-worker.js`, `mirofish-worker.js`, `hil-worker.js`, `miro-sync-worker.js` and `generate-institutional-tome.js`.

**Swarm-era tools** that no current service runs: `generation-worker.js`, `ingestion-worker.js`, `manuscript-worker.js`, `generate-pdf-worker.js`, `trigger-durable-swarm.mjs`, `train-reinforcement.js`, `train-deep-rl*.js`, `serve-rl.js`, `push-learning.js`, `export-swarm-config.mjs`, `genkit-pilot-flow.mjs`, `reindex-gcp-manuscripts.js`, `prewarm-gcp.js`, `sync-to-r2.js` and similar.

**One-off fixes and deploy scripts**: `absolute-final.sh`, `final-activate.sh`, `final-deploy-fix.sh`, `final-hardened-push.sh`, `final-purge-and-deploy.sh`, `consolidate-prod.sh`, `minimum-deploy.sh`, `push-fix.sh`, `PROD_LAUNCH.mjs`, `deploy-cloud-run.sh`, `setup-gcp-secrets.sh`, `provision-research-lab.sh`, the `repair-*.js` scripts, `restore-ghost-feed.js`, `cleanup-ghosts.js` and `mass-migrate-archives.js`. Read any of these before running it; several deploy, push to GitHub or rewrite stored content.

**Secret sync scripts**: `sync-secrets.js`, `sync-secrets.mjs`, the numbered copies `sync-secrets 3.mjs` to `sync-secrets 6.mjs`, and `pull-secrets.js`. These copy settings between services. They are legacy, and the numbered copies (with spaces in their names) look like accidental duplicates. Do not run them without reading them, and do not add new copies.

**Ad hoc tests**: around 50 `test-*.js`, `test_*.js`, `verify-*.js` and `audit-*.js` files, plus `test_recover_articles.py`. These are manual checks written during development. They are not part of `npm test` or CI, and many expect services or keys that no longer exist.

**Duplicates with spaces in their names**: `fetch-upstox-read-only 3.js`, `4.js` and `5.js` sit beside `fetch-upstox-read-only.js`. These look like copies made by a file manager. They are stray.

### npm scripts (root `package.json`)

| Script | What it runs | Used by CI |
|---|---|---|
| `serve:api` | `scripts/local-api-server.js`, the API for local work | No |
| `generate` | `scripts/generate-article.js` | No (the pipeline calls the script directly) |
| `test` | The unit tests in `scripts/lib/__tests__/` (feed freshness, GitHub contents, GitHub dispatch and the Sentry schedule) | Yes |
| `test:ai-fleet` | The AI service tests: fleet, errors, providers and edition routing | See the CI section |
| `test:market-edition` | Market edition, NSE internals, event calendar, run gate, market calendar, FPI flows and rupee tests | See the CI section |
| `test:briefings` | The briefings feed test | See the CI section |
| `test:seo` | The SEO test | See the CI section |
| `test:charts` | The chart engine tests (features, finance, forms, mobile, resilience), the chart pipeline, dashboard charts and terminal charts | See the CI section |
| `test:reports` | Token budget, research reports, AI pacing repair and site page tests | See the CI section |
| `test:pdf` | The edition PDF test | See the CI section |
| `test:smoke` | Playwright (`*.spec.js` in `tests/`) | Yes, against the live site after deploy |
| `token-report` | `scripts/token-report.js`, a summary of AI token use | No |
| `ecc:quality-gate`, `ecc:secret-scan`, `ecc:design-check`, `ecc:full-audit` | Checks from `.claude/hooks-antigravity/` | No |
| `ecc:install-hooks` | Copies the pre-commit and pre-push hooks from `.claude/hooks-antigravity/` into `.git/hooks/` | No |
| `ecc:session-start`, `ecc:session-end`, `ecc:learn`, `ecc:governance`, `ecc:cost-tracker`, `ecc:notify`, `ecc:format` | Session and governance helpers for AI coding tools | No |

`ecc:install-hooks` changes your local git hooks. Read the two hook files first so you know what will run on each commit and push.

### Tests

There are three sets of automated tests, plus the Playwright specs.

#### `tests/` (about 70 Node test files)

Run them with Node's built-in runner, either through the npm groups above or one at a time:

```bash
node --test tests/home-markets.test.mjs
node --test --test-force-exit tests/market-edition.test.mjs   # files that open timers or sockets need --test-force-exit
```

They cover, roughly:

| Area | Files |
|---|---|
| AI service | `ai-service-*` (anchor, edition routing, errors, fleet, Groq keys, providers, rate limit), `ai-pacing-repair`, `token-budget` |
| Editions and reports | `market-edition`, `daily-desk`, `research-reports`, `edition-pdf`, `run-gate`, `site-page`, `build-static-post` |
| Market data | `nse-internals`, `nse-trading-day`, `market-calendar`, `event-calendar`, `fpi-flows`, `rupee`, `india-macro`, `macro-history`, `rbi-reference` |
| Home page publishers | `home-bonds`, `home-charts`, `home-forecasts`, `home-intraday`, `home-markets`, `home-movers`, `home-policy`, `home-stocks`, `home-stocks-intraday`, `home-wickline` |
| Home page browser code | `home-markets-client`, `home-policy-client`, `home-stocks-client`, `home-wickline-client`, `market-chart`, `insight-charts`, `paginate`, `weekly-reviews`, `briefings-feed`, `stock-page`, `stock-picker`, `chart-memory`, `chart-provider`, `articleContent`, `account-link` |
| Charts | `chart-engine*`, `chart-pipeline`, `dashboard-charts`, `miro-terminal-charts` |
| Workers | `auth-relay-worker`, `upstox-worker-deploy`, `upstox-worker-security`, `worker-secrets` |
| Admin and HIL | `admin-tables`, `admin-views`, `hil-audit-status`, `share-button` |
| Storage and sync | `storage-bridge-vps`, `miro-sync-core`, `miro-sync-server` |
| SEO | `seo` |

`tests/fixtures/` holds the sample data these tests read. Prefer adding a fixture over calling a live service from a test.

Not every file in `tests/` is in an npm group. If you add a test, add it to the group it belongs to, so it runs where the others do.

#### `tests/*.spec.js` (Playwright)

`smoke.spec.js`, `users.spec.js`, `images-upload.spec.js` and `utils.spec.js`. They run in a desktop Chrome project and default to `https://blogspro.in`. Set `BASE_URL` to run them against a local preview:

```bash
npx playwright install chromium
BASE_URL=http://localhost:4321 npm run test:smoke
```

Specs that sign in or upload need an account on the site they target. Run those against a local or test copy, not against the live site with real data.

#### `server/test/` (16 files)

The API's own tests: the routes, Authentik sign-in, the OAuth bridge, the service token API, the market routes (history, cache, budget, instruments, nginx snippets, UI) and the calendar Worker. Run them from `server/`:

```bash
cd server && npm ci && node --test test/
```

#### `scripts/lib/__tests__/`

The four unit tests behind `npm test`. They cover the code shared with the Sentry Worker.

### Documentation files

The repository has many Markdown files. Some describe the system as it runs today, some are for AI coding tools, and some describe phases that have ended. This table sorts them so you know which to trust.

#### Current

- `README.md` (this file).
- `docs/vps-api-design.md`: the design of the VPS API.
- `docs/miro-sync-vps-cutover.md`: the steps for moving MiroSync off Cloudflare.
- `server/deploy/blogspro-api.env.example`: every setting the API reads, with comments.
- `deploy/vps/README.md`: setting up the generation host. Its storage notes still mention Firestore, which the pipeline no longer uses (see below).

#### For AI coding tools

- `AGENTS.md` and `CLAUDE.md` give context to AI coding tools. Both still describe parts of the older setup, such as GitHub Pages and a `seo-build.yml` workflow that no longer exists. Read them as background, and check anything they say against the code.
- `SOUL.md` describes the voice and identity the AI writers use.
- `.claude/RULES.md` and the rest of `.claude/` hold rules, agents and commands for those tools.

#### From earlier phases

These describe setups that have since changed. They are useful history, but do not follow them as instructions without checking the code first.

| File | What it describes | Why it is out of date |
|---|---|---|
| `PROD_DEPLOYMENT.md` | Deploying "Swarm 4.0" to Workers and Kubernetes. | Content now comes from the VPS pipeline. |
| `SECURITY.md` | How Firebase client keys were handled. | Firebase is no longer the data store. |
| `NEWSLETTER_SETUP.md`, `EMAIL_CONFIGURATION.md` | Setting up the newsletter and email. | Sign-ups now go to the API; check the Workers and API sections for what sends mail today. |
| `GCS_SETUP_GUIDE.md`, `GDRIVE_SETUP_GUIDE.md` | Google Cloud Storage and Google Drive storage for the swarm. | Not used by the current pipeline. |
| `SETUP_REFERENCE.md` | An old setup script saved as Markdown. | Describes the earlier stack. |
| `SENTRY_TRACKING.md` | Sentry breadcrumbs for UI interactions. | Partly current; check against the admin scripts. |
| `AUDIT_REPORT.md` | A one-page "Swarm 5.3" scorecard. | A snapshot from that phase. |
| `walkthrough.md` | Notes on a front-end module fix. | A record of one change. |

### Docs and comments that are out of date

These are worth fixing, because each could send someone down the wrong path:

- `deploy/vps/README.md` and the comments in `deploy/vps/run-pulse.sh` still say the pipeline stores posts in Firestore. It uses the BlogsPro API through `scripts/lib/vps-store.js`.
- `AGENTS.md` and `CLAUDE.md` mention GitHub Pages and `seo-build.yml`. The site is served by nginx on the web host, and that workflow is gone.
- The `/deploy` command in `workers/sentry/index.js` is described as a GitHub Pages deploy.
- `api/newsletter-worker.js` and parts of the newsletter docs describe a Firestore subscriber list.
- `NEWSLETTER_SETUP.md`, `EMAIL_CONFIGURATION.md`, `PROD_DEPLOYMENT.md` and `SECURITY.md`, as listed above.

### A suggested clean-up order

If you want to slim the repository down, this order keeps the risk low. Each step is its own pull request, so any one can be undone.

1. **Delete the stray files** at the root and in `scratch/`, `artifacts/`, `downloads/`, `test-output/`, `dist/` and `blogspro/`, and the duplicate files with spaces in their names. Nothing refers to them.
2. **Move the earlier-phase docs** into `docs/history/`, with a line at the top of each saying it is out of date.
3. **Fix the out-of-date comments and docs** listed above.
4. **Turn off GitHub Pages** in the repository settings, so the failing "pages build and deployment" run stops, and then remove `CNAME`.
5. **Delete the Workers that no config defines** (`blogspro-pulse-pulse`, `blogspro-ai`, `blogspro-images`, `blogspro-vault`, `blogspro-hil-relay`, `blogspro-upstox-stable`, `blogspro-ai-proxy`) and the stale `blogspro-seo-worker`, after checking their traffic in the Cloudflare dashboard.
6. **Retire the swarm Workers** once you have confirmed in Cloudflare that nothing calls them. Remove the `trigger-swarm` job first, so pushes stop starting swarm runs. Remove their environments from `wrangler.toml`, their jobs from `deploy-pulse.yml`, and then their source files. Leave `blogspro-miro-sync` until the cutover in `docs/miro-sync-vps-cutover.md` is done, because Durable Object classes cannot be removed casually.
7. **Remove `k8s/`, `Dockerfile` and `deploy/cloud-run-mirofish.yaml`** once you have confirmed no cluster or Cloud Run service uses them.
8. **Decide on `mirofish/`.** It is an outside project with its own licence. If nothing runs it, remove it; if something does, consider using it as a dependency rather than a copy.

Run `npm test`, the npm test groups and a site build after each step.

### Where to start for common changes

This table points to the first file to open for the changes people make most often. Each row links back to the section of this README that covers the area in depth.

| You want to | Start with | Then check |
|---|---|---|
| Change how a page on the site looks | The page in `frontend/src/pages/` and its components in `frontend/src/components/` | The website section, and `npm run build` in `frontend/` |
| Change what a home page panel shows | The matching `scripts/publish-home-*.js` publisher and its reader in `frontend/src/lib/` | The home page tests in `tests/home-*.test.mjs` |
| Change how a briefing or review is written | `scripts/generate-briefing.js` or `scripts/generate-article.js`, and the edition builders in `scripts/lib/` | The pipeline section, and `npm run test:market-edition` |
| Change when something runs | The matching `.timer` file in `deploy/vps/` | The pipeline section's schedule table, and `nse-trading-day.mjs` for holiday rules |
| Add or change an API route | `server/src/routes/` and `server/src/app.js` | The API section, and the tests in `server/test/` |
| Change who can sign in or what an admin can do | `server/src/routes/auth.js`, `server/src/permissions.js` and `server/scripts/set-role.mjs` | The API section's sign-in and roles parts |
| Change how the site is deployed | `.github/workflows/deploy.yml` | The CI section, and the `LEGACY_PATHS` list in that workflow |
| Change a Telegram or GitHub bot command | `workers/sentry/index.js` | The Workers section, and `npm test` |
| Change a stock chart | `frontend/src/lib/chart-provider.js` and the market routes in `server/src/market/` | The stock chart page part of the website section |
| Add a new setting | `server/deploy/blogspro-api.env.example` for the API, or the env file the systemd unit reads on the generation host | The configuration part near the top of this README |

### Conventions worth keeping

A few habits run through the code. Keeping them makes changes easier to review.

- **Data files are written whole, then moved into place.** The publishers save through `writeJsonAtomically` in `scripts/lib/json-file.js`, so the site never reads a half-written file. New publishers should use it too.
- **Browser code treats data files as untrusted.** The readers check every field and write text with `textContent`, never by building HTML from data. A new panel should follow the same rule.
- **Settings come from the environment.** Code reads keys and hosts from environment variables, and the example env file lists them. Do not put a key, token or host name in source code or in a workflow file.
- **Market days come from one place.** Use `nse-trading-day.mjs` and the market calendar module rather than checking dates by hand, so holidays are handled the same way everywhere.
- **Tests sit beside the code they cover.** Pipeline and site tests go in `tests/`, API tests in `server/test/`, and the shared unit tests in `scripts/lib/__tests__/`.
- **Generated files are not edited by hand.** Post pages, the sitemap and the `/data/*.json` files are rebuilt by the pipeline, so a hand edit is lost on the next run. Change the script that writes them instead.

## Contributing

Work on a branch, open a pull request against `main` and fill in
[the PR template](.github/pull_request_template.md). BlogsPro CI must pass before merging; a merge to `main`
deploys the site.
