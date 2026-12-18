/**
 * Homepage feed freshness check, run by the Sentry/Telegram worker's cron every ten minutes.
 *
 * The VPS publishers (deploy/vps/run-data.sh) rewrite https://blogspro.in/data/*.json on systemd timers.
 * When a timer dies, a source starts failing, or the copy to the web VPS breaks, the file just goes stale:
 * readers see old figures and nobody is told. This check reads the files the way readers get them, from
 * outside both VPSs, and sends one Telegram message when a feed goes stale, a reminder every six hours
 * while it stays stale, and one when it recovers.
 *
 * Each check reads the most specific timestamp a file has. Publishers that reuse a section after a failed
 * fetch still stamp the file as new, so per-section times (policy) and a canary quote (Bitcoin trades all
 * week, so its quote time shows whether Yahoo still answers) catch more than the file time alone.
 * Limits are two to three times each timer's interval, so one slow or failed run does not alert.
 * Feeds marked `quietUntilPublished` (the Wickline jobs, which need credentials set up on the VPS) are not
 * reported while the site answers 404 for them; once the file exists they alert like the rest.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;

/** How often the worker's cron runs this check (wrangler.toml: every 10 minutes). */
export const CHECK_INTERVAL_MS = 10 * MIN;
/** While a feed stays stale, repeat the alert this often. */
export const REMIND_EVERY_MS = 6 * HOUR;
const REQUEST_TIMEOUT_MS = 10_000;

const finitePositive = (value) => (Number.isFinite(value) && value > 0 ? value : null);

// Movers refreshes only while one of its index markets trades (Tokyo, Mumbai, New York). On weekdays the
// longest normal gap is a Tokyo holiday: US close ~21:00 UTC to the NSE open ~04:00 UTC. Weekends and the
// Monday hours before any market has reopened are skipped.
const MOVERS_WEEK_START_UTC_MIN = 5 * 60; // Monday 05:00 UTC
const MOVERS_WEEK_END_UTC_MIN = 22 * 60; // Friday 22:00 UTC

function moversActive(now) {
  const date = new Date(now);
  const day = date.getUTCDay();
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  if (day === 0 || day === 6) return false;
  if (day === 1) return minutes >= MOVERS_WEEK_START_UTC_MIN;
  if (day === 5) return minutes < MOVERS_WEEK_END_UTC_MIN;
  return true;
}

// Intraday bars refresh every 15 min while publish-home-movers.js isTrading('IN') holds: weekdays
// 03:30-10:30 UTC. It has no holiday calendar, so it fetches (and restamps the file) on NSE holidays too.
// The check starts an hour into that window, once a run has had time to land, and ends 15 min after it.
const INTRADAY_FROM_UTC_MIN = 4 * 60 + 30;
const INTRADAY_UNTIL_UTC_MIN = 10 * 60 + 45;

function intradayActive(now) {
  const date = new Date(now);
  const day = date.getUTCDay();
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return day !== 0 && day !== 6 && minutes >= INTRADAY_FROM_UTC_MIN && minutes <= INTRADAY_UNTIL_UTC_MIN;
}

const EXTENDED_MARKETS_FILE_CHECK = Object.freeze({
  id: "file", label: "file", maxAgeMs: HOUR, at: (j) => finitePositive(j?.generatedAt),
});

/**
 * The files and the timestamps checked in each. `id` names the check in alerts and saved state;
 * `at(json)` returns epoch ms or null; `active(now)` (optional) limits when the check applies;
 * `quietUntilPublished` skips the feed while the site answers 404 for it.
 */
export const FEEDS = Object.freeze([
  {
    file: "markets.json", // blogspro-markets.timer, every 5 min
    checks: [
      { id: "file", label: "file", maxAgeMs: 30 * MIN, at: (j) => finitePositive(j?.generatedAt) },
      {
        id: "quotes", label: "Bitcoin quote (Yahoo canary)", maxAgeMs: 2 * HOUR,
        at: (j) => finitePositive((Array.isArray(j?.items) ? j.items : []).find((i) => i?.symbol === "BTCUSDT")?.asOf),
      },
    ],
  },
  {
    file: "policy.json", // blogspro-policy.timer, every 30 min; MoSPI macro refreshed every 6 h
    checks: [
      { id: "rbi", label: "RBI rates", maxAgeMs: 2 * HOUR, at: (j) => finitePositive(j?.rbi?.fetchedAt) },
      { id: "calendar", label: "calendar", maxAgeMs: 2 * HOUR, at: (j) => finitePositive(j?.calendar?.fetchedAt) },
      { id: "macro", label: "MoSPI macro", maxAgeMs: 13 * HOUR, at: (j) => finitePositive(j?.macro?.fetchedAt) },
    ],
  },
  {
    file: "bonds.json", // blogspro-data@bonds.timer, hourly
    checks: [{ id: "file", label: "file", maxAgeMs: 3 * HOUR, at: (j) => finitePositive(j?.generatedAt) }],
  },
  {
    file: "movers.json", // blogspro-data@movers.timer, every 15 min while a market trades
    checks: [{ id: "file", label: "file", maxAgeMs: 8 * HOUR, at: (j) => finitePositive(j?.generatedAt), active: moversActive }],
  },
  {
    file: "forecasts.json", // blogspro-data@forecasts.timer, daily 01:30 UTC
    checks: [{ id: "file", label: "file", maxAgeMs: 26 * HOUR, at: (j) => finitePositive(j?.generatedAt) }],
  },
  {
    file: "wickline.json", // blogspro-data@wickline.timer, every 15 min; each section keeps its last good copy
    quietUntilPublished: true,
    checks: [
      { id: "heatmap", label: "sector heatmap", maxAgeMs: HOUR, at: (j) => finitePositive(j?.heatmap?.fetchedAt) },
      { id: "calendar", label: "Wickline calendar", maxAgeMs: HOUR, at: (j) => finitePositive(j?.calendar?.fetchedAt) },
    ],
  },
  {
    file: "stocks.json", // blogspro-data@stocks.timer, every 15 min; closes refetched once they are 20 h old
    quietUntilPublished: true,
    checks: [
      { id: "quotes", label: "stock quotes", maxAgeMs: HOUR, at: (j) => finitePositive(j?.fetchedAt) },
      { id: "history", label: "stock closes", maxAgeMs: 26 * HOUR, at: (j) => finitePositive(j?.historyFetchedAt) },
    ],
  },
  {
    file: "intraday.json", // blogspro-data@intraday.timer, every 15 min while NSE trades; idle otherwise
    quietUntilPublished: true,
    checks: [
      { id: "file", label: "intraday bars", maxAgeMs: HOUR, at: (j) => finitePositive(j?.fetchedAt), active: intradayActive },
    ],
  },
  // blogspro-data@markets-extended.timer, every 15 min: one file per group. A group with nothing due (shut
  // markets) is still re-stamped each run, so generatedAt alone shows whether the job is alive.
  { file: "markets/indices.json", quietUntilPublished: true, checks: [EXTENDED_MARKETS_FILE_CHECK] },
  { file: "markets/fx.json", quietUntilPublished: true, checks: [EXTENDED_MARKETS_FILE_CHECK] },
  { file: "markets/commodities.json", quietUntilPublished: true, checks: [EXTENDED_MARKETS_FILE_CHECK] },
  // blogspro-data@changes.timer, daily 02:20 UTC: base closes for the 1M and 1Y columns. One missed run is tolerated.
  {
    file: "markets/changes.json",
    quietUntilPublished: true,
    checks: [{ id: "file", label: "1M and 1Y base closes", maxAgeMs: 36 * HOUR, at: (j) => finitePositive(j?.generatedAt) }],
  },
  // blogspro-data@rates.timer, hourly: country 10-year yields. Rewritten only when a source answered, so a day of
  // failures shows here as a stale generatedAt.
  {
    file: "markets/rates.json",
    quietUntilPublished: true,
    checks: [{ id: "file", label: "country 10-year yields", maxAgeMs: 4 * HOUR, at: (j) => finitePositive(j?.generatedAt) }],
  },
  {
    file: "markets/crypto.json",
    quietUntilPublished: true,
    checks: [
      EXTENDED_MARKETS_FILE_CHECK,
      {
        id: "quotes", label: "Solana quote (Yahoo canary)", maxAgeMs: 2 * HOUR,
        at: (j) => finitePositive((Array.isArray(j?.items) ? j.items : []).find((i) => i?.symbol === "SOLUSDT")?.asOf),
      },
    ],
  },
  {
    file: "macros.json", // blogspro-data@macros.timer, daily; each indicator keeps its last good copy when its source fails
    checks: [
      { id: "file", label: "file", maxAgeMs: 50 * HOUR, at: (j) => finitePositive(j?.generatedAt) },
      {
        id: "sources", label: "oldest source", maxAgeMs: 50 * HOUR, // World Bank / IMF / BIS; a never-fetched source has no time
        at: (j) => {
          const times = Object.values(j?.sections ?? {}).map((s) => s?.fetchedAt);
          return times.length > 0 && times.every((t) => finitePositive(t) !== null) ? Math.min(...times) : null;
        },
      },
    ],
  },
]);

/** "47m", "3h 05m", "2d 2h". */
export function formatAge(ms) {
  const minutes = Math.max(0, Math.floor(ms / MIN));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function describe(file, check, at, now) {
  const what = check.id === "file" ? file : `${file} ${check.label}`;
  if (at === null) return `${what}: no timestamp in the file`;
  return `${what} last updated ${formatAge(now - at)} ago (limit ${formatAge(check.maxAgeMs)})`;
}

/**
 * Problems for a run: Map of "<file>:<check id>" to a one-line description. `json` is null when the file
 * could not be fetched or parsed; that is one problem for the file, not one per check, unless the site
 * answered 404 (`missing`) for a feed that is quiet until first published.
 * @param {Array<{ feed: typeof FEEDS[number], json: unknown, missing?: boolean }>} results
 * @param {number} now
 * @returns {Map<string, string>}
 */
export function findProblems(results, now) {
  const problems = new Map();
  for (const { feed, json, missing = false } of results) {
    if (json === null || typeof json !== "object") {
      if (missing && feed.quietUntilPublished) continue;
      problems.set(`${feed.file}:file`, `${feed.file} could not be read`);
      continue;
    }
    for (const check of feed.checks) {
      if (check.active && !check.active(now)) continue;
      const at = check.at(json);
      if (at === null || now - at > check.maxAgeMs) problems.set(`${feed.file}:${check.id}`, describe(feed.file, check, at, now));
    }
  }
  return problems;
}

const escapeHtml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const SITE_LINK = "https://blogspro.in/data/";

function message(title, lines) {
  return `${title}\n\n${lines.map((l) => `• ${escapeHtml(l)}`).join("\n")}\n\n${SITE_LINK}`;
}

/**
 * What to send this run and the state to save. `previous` is the saved state
 * ({ [key]: { since, lastAlert } }), or null when there is no store; without a store the check cannot tell
 * a new problem from an old one, so it only reports problems in the six-hourly reminder slot.
 * @param {{ previous: Record<string, { since: number, lastAlert: number }> | null, problems: Map<string, string>, now: number }} input
 * @returns {{ messages: string[], state: Record<string, { since: number, lastAlert: number }> | null }}
 */
export function planAlerts({ previous, problems, now }) {
  if (previous === null) {
    const inSlot = now % REMIND_EVERY_MS < CHECK_INTERVAL_MS;
    const messages = inSlot && problems.size > 0 ? [message("⚠️ <b>Stale feeds — BlogsPro</b>", [...problems.values()])] : [];
    return { messages, state: null };
  }
  const state = {};
  const fresh = [];
  const reminders = [];
  for (const [key, text] of problems) {
    const before = previous[key];
    if (!before) {
      fresh.push(text);
      state[key] = { since: now, lastAlert: now };
    } else if (now - before.lastAlert >= REMIND_EVERY_MS) {
      reminders.push(`${text}, stale for ${formatAge(now - before.since)}`);
      state[key] = { since: before.since, lastAlert: now };
    } else {
      state[key] = before;
    }
  }
  const recovered = Object.entries(previous)
    .filter(([key]) => !problems.has(key))
    .map(([key, { since }]) => `${key.replace(/:file$/, "")} after ${formatAge(now - since)}`);

  const messages = [];
  if (fresh.length) messages.push(message("⚠️ <b>Stale feed — BlogsPro</b>", fresh));
  if (reminders.length) messages.push(message("⏰ <b>Still stale — BlogsPro</b>", reminders));
  if (recovered.length) messages.push(message("✅ <b>Recovered — BlogsPro</b>", recovered));
  return { messages: messages.length ? [messages.join("\n\n")] : [], state };
}

const HTTP_NOT_FOUND = 404;

/** { json, missing }: json null when unreadable; missing true only when the site answered 404. */
async function fetchJson(fetchImpl, url) {
  try {
    const res = await fetchImpl(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) return { json: null, missing: res.status === HTTP_NOT_FOUND };
    return { json: await res.json(), missing: false };
  } catch {
    return { json: null, missing: false };
  }
}

/**
 * Every feed's file as readers get it ({ feed, json, missing }; see fetchJson). The query string stops
 * any cache between here and the web server from answering for it.
 */
export function fetchFeeds({ fetchImpl = fetch, baseUrl, now }) {
  return Promise.all(FEEDS.map(async (feed) => ({ feed, ...(await fetchJson(fetchImpl, `${baseUrl}/data/${feed.file}?check=${now}`)) })));
}

/**
 * One check: fetch every feed, work out problems, send at most one message, save the new state.
 * @returns {Promise<{ problems: Map<string, string>, messages: string[] }>}
 */
export async function runFreshnessCheck({ fetchImpl = fetch, now = Date.now(), baseUrl, loadState, saveState, send }) {
  const problems = findProblems(await fetchFeeds({ fetchImpl, baseUrl, now }), now);
  const previous = await loadState();
  const { messages, state } = planAlerts({ previous, problems, now });
  for (const text of messages) await send(text);
  if (state !== null) await saveState(state);
  return { problems, messages };
}
