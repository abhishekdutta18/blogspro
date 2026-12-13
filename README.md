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
| Deploy Swarm 4.0 hierarchy (`deploy-pulse.yml`) | push to `main`, or by hand | deploys the `pulse` worker environment |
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
  deploy workflow applies them. They look unused.
- **mirofish.** `mirofish/` (a Python service), `deploy/cloud-run-mirofish.yaml` and the `mirofish` worker
  environment exist; whether they run in production is not clear from the code.
- **AGENTS.md and CLAUDE.md** still mention GitHub Pages hosting, and CLAUDE.md names a `seo-build.yml`
  workflow that does not exist.
- **Old files at the root.** Zip files, `*.txt` history dumps, `pulse.pid`, `test-gemini-*.mjs`, `scratch/` and
  a sample PDF are committed but not used by the build or CI.
- **Licence.** There is no `LICENSE` file. The previous README said MIT; until a licence file is added, the
  code has no stated licence.

## Contributing

Work on a branch, open a pull request against `main` and fill in
[the PR template](.github/pull_request_template.md). BlogsPro CI must pass before merging; a merge to `main`
deploys the site.
