# BlogsPro pulse on blogspro-ai-vps

Hourly, daily and weekly generation runs on the Oracle A1 instance `blogspro-ai-vps`
(BlogsPro OCI account), driven by systemd timers. This replaces `scripts/oracle-cron-runner.sh`,
which hid generation failures and ran from a crontab with no overlap protection.

| Timer | Schedule (UTC) | Tome type | Generation limit |
|-------|----------------|-----------|------------------|
| `blogspro-pulse@hourly.timer` | 08:00, 16:00, 22:00 IST | market edition | 45 min |
| `blogspro-pulse@daily.timer` | Mon–Fri 08:30, 12:00 IST | daily strategy (pre-open, then midday brief) | 2 h |
| `blogspro-pulse@weekly.timer` | Sunday 01:00 | weekly review (edition pipeline) | 5 h |
| `blogspro-pulse@pages.timer` | 08:15 | none (page build + sync only) | n/a |

The daily report skips days the Indian market is shut: `blogspro-pulse@daily.service.d/nse-holidays.conf` runs
`scripts/nse-trading-day.mjs` as an `ExecCondition` (a skip is not a failure, so no alert). It skips weekends and the
NSE holidays in `scripts/lib/market-edition/market-holidays.js`, and at the 12:00 run also skips when the Nifty has not
traded today (an unscheduled closure). Every check fails open. The report's calendar comes from the same holiday list
plus the RBI, Fed and BLS dates in `market-events.js`; at the 08:30 run a Telegram alert goes out every weekday while
any of these lists has under a month left, naming the source to copy the next dates from. Install with
`sudo cp -r blogspro-pulse@daily.service.d /etc/systemd/system/ && sudo systemctl daemon-reload`.

### Starting a run from the admin portal

The Intelligence Swarm buttons (Dispatch Daily, Dispatch Weekly, Trigger Weekly Pipeline) ask the API server to queue a
pulse run here. The API server connects over SSH with a key that can do one thing: run `dispatch-pulse.sh`, which accepts
only `hourly`, `daily` or `weekly` and queues that unit with `systemctl start --no-block` (the units are oneshot and run
for hours, so the click returns once the run is queued). Telemetry and the 90-day archive need no setup; they read the
`telemetry_logs` records the pulse already writes.

One-off setup. On this VPS, as an admin:

```bash
sudo adduser --disabled-password --gecos '' pulse-dispatch
sudo install -m 0755 deploy/vps/dispatch-pulse.sh /opt/blogspro-pulse/dispatch-pulse.sh
sudo install -m 0440 deploy/vps/blogspro-pulse-dispatch.sudoers /etc/sudoers.d/blogspro-pulse-dispatch
sudo visudo -cf /etc/sudoers.d/blogspro-pulse-dispatch
```

On the API server, create the key and pin this VPS's host key (the connection refuses any other host):

```bash
sudo install -d -m 0750 -o root -g blogspro-api /etc/blogspro-api
sudo ssh-keygen -t ed25519 -N '' -C blogspro-api-dispatch -f /etc/blogspro-api/pulse_dispatch
sudo chgrp blogspro-api /etc/blogspro-api/pulse_dispatch && sudo chmod 0640 /etc/blogspro-api/pulse_dispatch
ssh-keyscan -t ed25519 <this-vps-private-ip> | sudo tee /etc/blogspro-api/pulse_known_hosts
sudo cat /etc/blogspro-api/pulse_dispatch.pub
```

Back here, add the public key to `/home/pulse-dispatch/.ssh/authorized_keys` (directory 0700, file 0600, owned by
`pulse-dispatch`) as a single line that starts with the forced command:

```text
command="/opt/blogspro-pulse/dispatch-pulse.sh",restrict ssh-ed25519 AAAA... blogspro-api-dispatch
```

Then set `PULSE_SSH_HOST=pulse-dispatch@<this-vps-private-ip>`, `PULSE_SSH_KEY=/etc/blogspro-api/pulse_dispatch` and
`PULSE_SSH_KNOWN_HOSTS=/etc/blogspro-api/pulse_known_hosts` in `/etc/blogspro-api.env` and restart `blogspro-api`.
The API server must be able to reach this VPS on port 22 (a security-list rule is needed if it cannot). Test from the
API server before using the portal:

```bash
sudo -u blogspro-api ssh -F /dev/null -i /etc/blogspro-api/pulse_dispatch -o IdentitiesOnly=yes -o BatchMode=yes \
  -o UserKnownHostsFile=/etc/blogspro-api/pulse_known_hosts pulse-dispatch@<this-vps-private-ip> pages
# expected: "refused: expected hourly, daily or weekly" (the script is reachable and the pulse did not start)
```

### Keeping the calendar current

The hand-copied lists are extended from the publishers' own schedules (`scripts/lib/market-edition/calendar-store.js`
merges both files in; dates are only ever added, and a missing or invalid file leaves the hand-copied lists as they are):

| List | How it is refreshed | File |
|------|---------------------|------|
| FOMC, BLS jobs report, BLS CPI | `blogspro-data@calendar.timer`, Mondays 02:10 UTC: the Fed's FOMC calendar page and the BLS release-schedule feed | `data/market-calendar.json` |
| NSE trading holidays | `blogspro-data@nse-holidays.timer`, every 30 min while a year is missing (the current one, and next year from October): reads NSE's circulars RSS feed and loads the "Trading holidays for the calendar year" circular the day it appears; no request once loaded. Fallback for a circular that left the feed unseen: GitHub Actions > **NSE holiday circular** with its PDF link, or `/opt/blogspro-pulse/run-data.sh nse-holidays <link>` | `data/nse-holidays.json` |
| RBI MPC | by hand in `market-events.js` (RBI publishes no machine-readable schedule) | n/a |

The feed (`nsearchives.nseindia.com/content/RSS/Circulars.xml`) lists only the latest ~20 circulars, which is why
the watch polls rather than checking once a day. The NSE job downloads the circular PDF from NSE's archive (www.nseindia.com's live APIs refuse this VPS), reads it with
`pdftotext` (`sudo apt-get install -y poppler-utils`), checks each row's weekday against its date and writes nothing
unless the whole table reads cleanly. A year loaded this way replaces a hand-copied one (NSE re-issues the circular
when it amends a holiday). If the archive refuses the VPS, download the PDF by hand and run
`node scripts/publish-home-nse-holidays.js --file <pdf> --circular <link>` from `/var/www/blogspro`.

Page builds read Firestore, whose free quota resets at midnight Pacific (07:00/08:00 UTC); every build
between 00Z and 07Z fails, so `pages` rebuilds the night's pages once the quota is back.

Runs share `/var/www/blogspro` and take a lock on it, so they never overlap. Secrets stay in
`/var/www/blogspro/.env`; the rsync to the web VPS excludes it and other key files.

## Install or update

```bash
sudo install -d -m 0755 /opt/blogspro-pulse
sudo install -o root -g root -m 0755 deploy/vps/run-pulse.sh /opt/blogspro-pulse/run-pulse.sh
sudo install -m 0644 deploy/vps/blogspro-pulse@.service deploy/vps/blogspro-pulse@*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now blogspro-pulse@hourly.timer blogspro-pulse@daily.timer blogspro-pulse@weekly.timer blogspro-pulse@pages.timer
```

## Operate

```bash
systemctl list-timers 'blogspro-*'
sudo systemctl start blogspro-pulse@hourly        # run one now
journalctl -u blogspro-pulse@hourly -n 50 --no-pager
```

## Market editions

The `hourly` unit now publishes three market editions a day (`scripts/lib/market-edition/`):

| IST | Edition | Focus |
|-----|---------|-------|
| 08:00 | Morning brief | Asia-Pacific markets open now, US futures, last US/Europe closes, setup for the Indian open |
| 16:00 | Market close | How Indian indices closed and why |
| 22:00 | Evening wrap | Europe close, US session, setup for tomorrow |

The morning brief's quotes and news searches follow the exchange calendar (`morning-markets.js`): it adds Kospi, Shanghai,
Taiwan, ASX 200 and US index futures, states which markets are open, on a lunch break or closed, and searches news only for
the Asia-Pacific markets in session. Behind each overseas index it carries that market's detail (`global-depth.js`): the 11
S&P 500 sectors, breadth, chips, VIX and corporate credit; Asian and European sectors; Southeast Asia; large US, Asian and European companies; Indian companies' New York listings;
currencies; Japanese, German and UK 10-year yields; and Taiwan's foreign investor flows from TWSE (`taiwan-flows.js`,
optional: left out when TWSE does not answer). It asks Yahoo for 115 quotes, eight at a time, and
a year of closes for 18 benchmarks (`market-trends.js`), four at a time. Overseas holiday lists are in `exchange-holidays.js` and need each new year's dates.

Prices come from Yahoo Finance and headlines from market RSS feeds; the model never supplies the figures.
"Our view" comes from a three-persona analyst board (momentum, risk, macro) whose conviction-weighted stance
the writer must keep. That is about 4 AI calls per edition. If the AI fleet is exhausted the edition still
publishes prices and headlines, marked as missing commentary. Run a specific edition by hand with:

```bash
node scripts/generate-institutional-tome.js --freq=hourly --type=briefing --force --edition=morning
```

## Daily strategy and weekly review

`daily` and `weekly` run the same pipeline as the editions (`REPORTS` in `scripts/lib/market-edition/editions.js`):
3 analyst-board calls plus overview, news and view, about 6 AI calls per run. They used to run the 17-vertical
swarm, roughly 100-170 large calls per run, which ran the shared free-tier quotas dry (one Groq org behind three
pool nodes, the Workers AI daily allowance). The weekly review quotes every move over the last 5 sessions and
gets a digest of the week's edition titles and summaries from the edition snapshots, so it needs no extra research
calls. `REPORT_ENGINE=swarm` in the environment brings back the old swarm for a run; monthly still uses it.

```bash
node scripts/generate-institutional-tome.js --freq=daily --type=article --force
node scripts/generate-institutional-tome.js --freq=weekly --type=tome --force
```

### Token budget

Every edition-pipeline call goes through `scripts/lib/token-budget.js`. Before sending a call it estimates
prompt tokens (4 characters each) plus a 2,500-token reply reserve, and refuses the call when that would pass:

| Cap | Default | Override |
|-----|---------|----------|
| Per run, hourly / daily / weekly | 40k / 40k / 50k | `TOKEN_BUDGET_HOURLY_RUN`, `TOKEN_BUDGET_DAILY_RUN`, `TOKEN_BUDGET_WEEKLY_RUN` |
| All runs in any rolling 24 hours | 200k | `TOKEN_BUDGET_DAY` |

A refused section is not retried; the piece publishes with what it has (prices, headlines, and any sections
already written), marked as missing commentary if the overview was refused. The 24-hour window rolls, like Groq's limits, so the 08:30 IST daily run still counts the previous evening's
editions; hourly editions go through the same wrapper and record their spend. Each call is recorded in
`/var/lib/blogspro-pulse/token-ledger.json` (the unit's state directory; `TOKEN_LEDGER_FILE` overrides) and logged
at the end of each run as `🪙 [Budget]`. The figures are estimates for pacing, not provider billing: tune the caps
from the ledger after a few days of runs.

Calls are also paced to `AI_PACE_TPM` tokens per minute (default 8,000, Groq's free-tier limit; `0` turns it off).
Back-to-back calls otherwise hit Groq's 429 and fall over to providers that cap or garble long JSON replies; a run
now takes a few minutes longer (journal: `⏳ [Pace]`). A reply that is still cut off keeps its complete fields
(`json-reply.js` repairs truncated JSON) instead of losing the whole section.

An edition measures about 18k estimated tokens (about 12k in, 6k out over 6 calls); the run caps are about 2x
that, room for one retry per section but not a retry storm. Each ledger entry records the call role and the
in/out split, so the report shows where the spend goes:

```bash
cd /var/www/blogspro && STATE_DIRECTORY=/var/lib/blogspro-pulse npm run -s token-report
journalctl -u 'blogspro-pulse@*' --since today | grep Budget
```

## PDF copies

Every edition, daily strategy and weekly review also gets a PDF next to its page (same name, `.pdf`). The page then
shows a "Download PDF" link, and the JSON manifest gets a `pdf` field. `scripts/lib/market-edition/edition-pdf.js`
renders the page's own print layout in headless Chrome with JavaScript off and all network requests blocked; it
takes about 15 s and the file is about 0.5 MB. If no browser is found or the render fails, the page publishes
without a PDF and the journal shows `⚠️ [PDF] Skipped`. `EDITION_PDF=0` turns PDFs off.

The VPS installs node modules with `PUPPETEER_SKIP_DOWNLOAD=true`, and puppeteer has no linux-arm64 Chrome for the
A1 anyway. Ubuntu's `chromium-browser` is a snap, whose private `/tmp` breaks puppeteer. Use Playwright's arm64
Chromium (found automatically in `~/.cache/ms-playwright`), or point `PDF_CHROME_PATH` at another browser:

```bash
cd /var/www/blogspro && npx playwright install chromium     # as ubuntu: ~/.cache/ms-playwright/chromium-*
sudo npx playwright install-deps chromium                     # system libraries via apt (one time)
```

## How code reaches the VPS

The `BlogsPro CI` deploy (`.github/workflows/deploy.yml`, on every push to `main` once the tests pass) copies the built
site, the legacy pages and `scripts/` into `/var/www/blogspro`. Everything the pulse and the data timers run comes from
`scripts/`, so a merged fix goes live on the next timer run with no manual copy. The scripts sync never deletes, and
leaves out `__tests__/`, `test_*` files, `.governor/` and `._*`. Changes outside those paths (`deploy/vps/*.service`,
`*.timer`, `run-data.sh` in `/opt/blogspro-pulse`, new npm dependencies, `.env`) are still installed by hand.

## Homepage data files

Eleven timers publish files the homepage loads in the browser. Each runs `run-data.sh <name>`, which writes under
`/var/www/blogspro/data/` atomically and copies the result to the web VPS. Only the forecasts job uses a model
(Google TimesFM through BigQuery `AI.FORECAST`, billed to project `blogspro-ai`); the rest only fetch data.

| Timer | Every | Output | Sources |
|-------|-------|--------|---------|
| `blogspro-markets.timer` | 5 min | `data/markets.json` | Yahoo chart API (17 instruments, quote plus today's 5-minute bars) |
| `blogspro-data@markets-extended.timer` | 15 min | `data/markets/indices.json`, `sectors.json`, `stocks.json`, `fx.json`, `rates.json`, `commodities.json`, `crypto.json`, `trends.json` | Yahoo chart API, 131 more instruments (indices of the ten largest economies and Asia-Pacific, 37 US, Indian, European, Japanese, Korean and Hong Kong sectors, US yields and corporate credit, 30 large companies, 14 currency pairs, 9 commodities, 8 crypto). The sectors, companies and extra indices are the ones the morning brief quotes (`global-depth.js`) and get no forecast. Rows marked `changeFromBars` need a second request for daily bars. Every six hours the job also writes `trends.json` (week, month, year to date, 52-week high and moving averages, from a year of daily closes; no currencies or yields; about 130 requests). Requests go out six at a time with a pause between batches, only for markets that trade (plus one catch-up request per instrument every 20 hours); a group with nothing due is re-stamped so its file stays fresh |
| `blogspro-policy.timer` | 30 min | `data/policy.json` | rbi.org.in; Forex Factory weekly calendar; MoSPI API (latest macro prints plus up to 36 periods of history) |
| `blogspro-data@bonds.timer` | hourly | `data/bonds.json` | CCIL ZCYC parameters and tenor-wise indicative yields; keeps 400 days of 10-year history. Each CCIL page is read with a plain fetch, then headless Chrome (same browser as the PDFs); if CCIL still fails, tenor yields come from worldgovernmentbonds.com (Chrome only) and `tenorsSource` says so. The curve and history have no second source and keep their last good copy |
| `blogspro-data@movers.timer` | 15 min | `data/movers.json` | niftyindices.com, Wikipedia and GitHub constituent lists (cached weekly in `/var/lib/blogspro-pulse/constituents.json`); Yahoo per stock for India (Nifty lists on NSE, Sensex members on BSE, about 80 quotes a run) and Japan; Nasdaq screener for the US |
| `blogspro-data@macros.timer` | daily 02:15 UTC | `data/macros.json` | Top-10 economies (US, China, Germany, Japan, India, UK, France, Italy, Canada, Brazil), six indicators each. Real GDP growth, CPI inflation and unemployment: OECD SDMX API (quarterly GDP, monthly CPI and unemployment) with IMF DataMapper and World Bank WDI yearly figures as fallbacks; per country the figure with the latest period wins and names its source. National offices fill the OECD's gaps: unemployment from NBS (China, `data.stats.gov.cn`), MoSPI PLFS (India, `api.mospi.gov.in`) and IBGE SIDRA (Brazil, `apisidra.ibge.gov.br`, rolling three months), CPI from Japan's Statistics Bureau (e-Stat Statistics Dashboard, `dashboard.e-stat.go.jp`). Current account: IMF, then World Bank. Government gross debt: IMF (years before the current one only, so no projections). Policy rate: BIS `WS_CBPOL` with its date (Germany, France and Italy carry the ECB rate). No keys. `sections.<indicator>.sources` records each source's error, if any; an indicator keeps its last good copy when all its sources fail; a country no source has is `null` with a `reason` |
| `blogspro-data@forecasts.timer` | daily 01:30 UTC | `data/forecasts.json` | Yahoo daily closes, `bonds.json`, `policy.json` -> TimesFM 2.0, 80% interval |
| (same job) | daily 01:30 UTC | `data/forecast-ledger.jsonl`, `data/forecast-grades.jsonl`, `data/forecast-scorecard.json` | every forecast and briefing stance recorded once, graded once, summarised. The two `.jsonl` files are append-only history: back them up, never edit them |
| `blogspro-data@wickline.timer` | 15 min | `data/wickline.json` | Wickline `/api/heatmap?market=IN` (about 500 NSE stocks grouped into sector tiles) and `/api/calendar` (India plus key US, euro area, UK, Japan and China releases, with actual prints) |
| `blogspro-data@stocks.timer` | 15 min | `data/stocks.json` | Wickline `/api/heatmap?market=IN` (the 100 largest NSE stocks: quote and 1W/1M/3M/1Y returns, every run) and `/api/yahoo/chart` per stock (130 daily closes, refetched once a day because the endpoint always returns the full history, about 1 MB a stock) |
| `blogspro-data@intraday.timer` | 15 min, NSE hours | `data/intraday.json` | Wickline `/api/yahoo/chart?tf=1m` per stock (one request for the last hour, today in 5-minute steps and five sessions in 15-minute steps); idles while NSE is shut |
| `blogspro-data@charts.timer` | hourly | `data/charts/*.svg`, `data/charts/index.json` | `bonds.json`, `policy.json`, `forecasts.json` |

Each source keeps its last good data when it fails. Forex Factory answers HTTP 429 to frequent requests,
so do not shorten the policy timer or run it by hand repeatedly. The movers job asks Yahoo for one quote per
stock (about 300 for India and Japan), three at a time, and stops at the first HTTP 429 so the markets feed on
the same endpoint is not rate-limited; it only refreshes a market while it trades. If a file is missing, the
homepage keeps its built-in market snapshot and shows the other sections as unavailable.

```bash
sudo install -o root -g root -m 0755 deploy/vps/run-data.sh /opt/blogspro-pulse/run-data.sh
sudo install -m 0644 deploy/vps/blogspro-markets.* deploy/vps/blogspro-policy.* deploy/vps/blogspro-data@* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now blogspro-markets.timer blogspro-policy.timer \
  blogspro-data@bonds.timer blogspro-data@movers.timer blogspro-data@forecasts.timer blogspro-data@charts.timer \
  blogspro-data@macros.timer \
  blogspro-data@wickline.timer blogspro-data@stocks.timer blogspro-data@intraday.timer \
  blogspro-data@markets-extended.timer \
  blogspro-data@calendar.timer blogspro-data@nse-holidays.timer
journalctl -u blogspro-data@forecasts -n 20 --no-pager
```

### Wickline access

Wickline sits behind the Authentik proxy at auth.blogspro.in, so every path answers a sign-in redirect without
a session. The wickline job needs one of these in `/etc/blogspro/data-wickline.env` (the unit loads
`/etc/blogspro/data-<job>.env` when it exists):

- `WICKLINE_URL=http://<private address>:<port>`: the app's own port on the private network, which skips the
  proxy. Plain http is accepted only for a private address.
- `WICKLINE_URL=https://wickline.blogspro.in` with `WICKLINE_TOKEN=<token>`: an Authentik service-account token,
  sent as `Authorization: Bearer`. The proxy provider must allow HTTP Basic/Bearer authentication.

```bash
sudo install -d -m 0750 -o root -g root /etc/blogspro
sudo install -m 0600 -o root -g root /dev/null /etc/blogspro/data-wickline.env
sudoedit /etc/blogspro/data-wickline.env      # WICKLINE_URL=... and WICKLINE_TOKEN=...
sudo systemctl start blogspro-data@wickline && journalctl -u blogspro-data@wickline -n 20 --no-pager
```

The stocks job reads the same settings from `/etc/blogspro/data-stocks.env`; a link keeps the two in step:

```bash
sudo ln -s data-wickline.env /etc/blogspro/data-stocks.env
sudo ln -s data-wickline.env /etc/blogspro/data-intraday.env
sudo systemctl start blogspro-data@stocks && journalctl -u blogspro-data@stocks -n 20 --no-pager
```

A redirect is reported as `redirected to the sign-in page` and leaves the previous file in place. The stocks
job's first run of the day fetches about 100 charts, three at a time (roughly a minute); later runs fetch only
stocks new to the top 100.

### Local TimesFM (forecast fallback)

When BigQuery `AI.FORECAST` fails for a section (sign-in, quota, query error), the forecasts job sends the same
series to TimesFM running on this server: `scripts/lib/home-forecasts/timesfm_local.py` in its own virtualenv,
CPU only. The file records `engine: "bigquery" | "local"` and the model per section. The checkpoint is fetched
once at install and read offline afterwards (`HF_HUB_OFFLINE=1` in the unit).

```bash
sudo mkdir -p /opt/blogspro-timesfm && sudo chown ubuntu:ubuntu /opt/blogspro-timesfm
python3 -m venv /opt/blogspro-timesfm/venv
# CPU-only torch first, so timesfm does not pull the CUDA build (3.3 GB of nvidia libraries this box cannot use):
/opt/blogspro-timesfm/venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch
/opt/blogspro-timesfm/venv/bin/pip install "timesfm[torch]==3.0.2"
# Download the checkpoint (1.3 GB, online this once) and check the script end to end (prints JSON forecasts):
echo '{"horizon":3,"series":[{"id":"t","values":[1,2,3,4,5,6,7,8,9,10]}]}' \
  | HF_HOME=/opt/blogspro-timesfm/hf /opt/blogspro-timesfm/venv/bin/python /var/www/blogspro/scripts/lib/home-forecasts/timesfm_local.py
```

Tuning for this server (4-core aarch64, 23 GB; measured 2026-11-23 on the live series):

- **Footprint:** venv 948 MB, checkpoint 1.3 GB, 2.9 GB peak RSS per run. Load is 2.5 s from page cache,
  about 30 s cold; predicting all 17 daily series takes about 1 s. A full fallback run (both sections) took 10.5 s.
- **One run at a time:** the script holds an `flock` on `/opt/blogspro-timesfm/run.lock` (`TIMESFM_LOCK`), so
  the daily and macro sections never load the checkpoint side by side.
- **Threads:** `TIMESFM_THREADS` (default: cores, at most 4), one inter-op thread, `inference_mode`.
- **Context:** the whole history is sent (`TIMESFM_MAX_CONTEXT`, default 512, never binds at 120 sessions).
  A 170-window rolling backtest gave error relative to "no change" of 1.06 with full history vs 1.07-1.08 at
  32-64 points, and 80% bands covering 74% vs 67-70%; symmetric averaging made no difference.

## MiroFish backend

The MiroFish Python service (`mirofish.service`, loopback port 5001) has its own guide: [MIROFISH.md](MIROFISH.md).
