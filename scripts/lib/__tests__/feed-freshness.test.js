/**
 * Unit tests for the homepage feed freshness check (workers/sentry/feed-freshness.js): which timestamps
 * count as stale, when the weekday-only movers feed is checked, and which Telegram messages a run sends
 * (once when a feed goes stale, a reminder every six hours, once when it recovers).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  FEEDS, CHECK_INTERVAL_MS, REMIND_EVERY_MS, findProblems, planAlerts, formatAge, runFreshnessCheck,
} from "../../../workers/sentry/feed-freshness.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
// Wed 9 Dec 2026, 10:00 UTC: a weekday, inside every check's active window.
const NOW = Date.UTC(2026, 11, 9, 10, 0);

/** Every feed's file as the publishers write it, all fresh at NOW. */
function freshFiles(now = NOW) {
  return {
    "markets.json": { generatedAt: now - 2 * MIN, items: [{ symbol: "BTCUSDT", asOf: now - 3 * MIN }] },
    "policy.json": { rbi: { fetchedAt: now - 10 * MIN }, calendar: { fetchedAt: now - 10 * MIN }, macro: { fetchedAt: now - 2 * HOUR } },
    "bonds.json": { generatedAt: now - 30 * MIN },
    "movers.json": { generatedAt: now - 10 * MIN },
    "forecasts.json": { generatedAt: now - 8 * HOUR },
    "wickline.json": { generatedAt: now - 5 * MIN, heatmap: { fetchedAt: now - 5 * MIN }, calendar: { fetchedAt: now - 5 * MIN } },
    "stocks.json": { generatedAt: now - 5 * MIN, fetchedAt: now - 5 * MIN, historyFetchedAt: now - 12 * HOUR },
    "intraday.json": { generatedAt: now - 5 * MIN, fetchedAt: now - 5 * MIN },
    "markets/indices.json": { generatedAt: now - 5 * MIN },
    "markets/fx.json": { generatedAt: now - 5 * MIN },
    "markets/commodities.json": { generatedAt: now - 5 * MIN },
    "markets/crypto.json": { generatedAt: now - 5 * MIN, items: [{ symbol: "SOLUSDT", asOf: now - 4 * MIN }] },
    "markets/rates.json": { generatedAt: now - 5 * MIN },
    "markets/changes.json": { generatedAt: now - 5 * MIN },
    "macros.json": {
      generatedAt: now - 3 * HOUR,
      sections: { gdpGrowth: { fetchedAt: now - 3 * HOUR, error: null }, policyRate: { fetchedAt: now - 3 * HOUR, error: null }, debt: { fetchedAt: now - 27 * HOUR, error: "HTTP 503" } },
    },
  };
}

const problemsFor = (files, now = NOW, missing = []) =>
  findProblems(FEEDS.map((feed) => ({ feed, json: files[feed.file] ?? null, missing: missing.includes(feed.file) })), now);

test("every published feed is checked", () => {
  assert.deepEqual(FEEDS.map((f) => f.file).sort(), ["bonds.json", "forecasts.json", "intraday.json", "macros.json", "markets.json", "markets/changes.json", "markets/commodities.json", "markets/crypto.json", "markets/fx.json", "markets/indices.json", "markets/rates.json", "movers.json", "policy.json", "stocks.json", "wickline.json"]);
});

test("fresh files have no problems", () => {
  assert.deepEqual(problemsFor(freshFiles()), new Map());
});

test("a timestamp past its limit is a problem named after the feed and the field", () => {
  const files = freshFiles();
  files["markets.json"].generatedAt = NOW - 47 * MIN;
  files["policy.json"].macro.fetchedAt = NOW - 14 * HOUR;
  const problems = problemsFor(files);
  assert.deepEqual([...problems.keys()].sort(), ["markets.json:file", "policy.json:macro"]);
  assert.match(problems.get("markets.json:file"), /47m ago \(limit 30m\)/);
});

test("Bitcoin's quote time is a canary for the quote source even when the file itself is new", () => {
  const files = freshFiles();
  files["markets.json"].items[0].asOf = NOW - 3 * HOUR;
  assert.deepEqual([...problemsFor(files).keys()], ["markets.json:quotes"]);
});

test("a missing, unreadable or timestamp-less file is a problem, not a crash", () => {
  const files = freshFiles();
  delete files["bonds.json"];
  files["forecasts.json"] = { model: "x" };
  const problems = problemsFor(files);
  assert.match(problems.get("bonds.json:file"), /could not be read/);
  assert.match(problems.get("forecasts.json:file"), /no timestamp/);
});

test("the daily macro feed tolerates one missed run but not two, and watches its oldest source apart from the file", () => {
  const files = freshFiles();
  files["macros.json"].generatedAt = NOW - 49 * HOUR;
  assert.deepEqual([...problemsFor(files).keys()], [], "49h is inside the 50h limit");
  files["macros.json"].generatedAt = NOW - 51 * HOUR;
  assert.match(problemsFor(files).get("macros.json:file"), /2d 3h ago \(limit 2d 2h\)/);

  const oneSource = freshFiles();
  oneSource["macros.json"].sections.debt.fetchedAt = NOW - 52 * HOUR; // the file is new: the other sources answered
  assert.deepEqual([...problemsFor(oneSource).keys()], ["macros.json:sources"]);
  assert.match(problemsFor(oneSource).get("macros.json:sources"), /oldest source last updated 2d 4h ago/);

  const neverFetched = freshFiles();
  neverFetched["macros.json"].sections.debt.fetchedAt = null;
  assert.match(problemsFor(neverFetched).get("macros.json:sources"), /no timestamp/);
});

test("Wickline's heatmap and calendar are checked apart, and stock histories on their daily cycle", () => {
  const files = freshFiles();
  files["wickline.json"].heatmap.fetchedAt = NOW - 2 * HOUR;
  files["stocks.json"].historyFetchedAt = NOW - 30 * HOUR;
  assert.deepEqual([...problemsFor(files).keys()].sort(), ["stocks.json:history", "wickline.json:heatmap"]);
  const quotes = freshFiles();
  quotes["stocks.json"].fetchedAt = NOW - 2 * HOUR;
  assert.deepEqual([...problemsFor(quotes).keys()], ["stocks.json:quotes"]);
});

test("the Wickline feeds stay quiet until first published, then alert like the rest", () => {
  const files = freshFiles();
  delete files["wickline.json"];
  delete files["stocks.json"];
  delete files["bonds.json"];
  const notYet = problemsFor(files, NOW, ["wickline.json", "stocks.json", "bonds.json"]);
  assert.deepEqual([...notYet.keys()], ["bonds.json:file"], "a 404 only counts for feeds that must exist");
  const unreachable = problemsFor(files, NOW, []);
  assert.ok(unreachable.has("wickline.json:file") && unreachable.has("stocks.json:file"), "a failed fetch is not a 404");
});

test("intraday is only checked while NSE trades, from an hour after the open", () => {
  const stale = (now) => ({ ...freshFiles(now), "intraday.json": { fetchedAt: now - 3 * HOUR } });
  assert.equal(problemsFor(stale(NOW), NOW).has("intraday.json:file"), true, "10:00 UTC on a Wednesday");
  const evening = Date.UTC(2026, 11, 9, 15, 0);
  assert.equal(problemsFor(stale(evening), evening).has("intraday.json:file"), false, "after the close the file stays at the last run");
  const justOpened = Date.UTC(2026, 11, 9, 4, 0);
  assert.equal(problemsFor(stale(justOpened), justOpened).has("intraday.json:file"), false, "the first run of the day has not happened yet");
  const saturday = Date.UTC(2026, 11, 12, 6, 0);
  assert.equal(problemsFor(stale(saturday), saturday).has("intraday.json:file"), false);
});

test("movers is only checked on weekdays, when some index market trades", () => {
  const saturday = Date.UTC(2026, 11, 12, 12, 0);
  const files = freshFiles(saturday);
  files["movers.json"].generatedAt = saturday - 30 * HOUR;
  assert.equal(problemsFor(files, saturday).has("movers.json:file"), false);
  const earlyMonday = Date.UTC(2026, 11, 14, 2, 0); // before the Monday window opens at 05:00 UTC
  assert.equal(problemsFor({ ...freshFiles(earlyMonday), "movers.json": { generatedAt: earlyMonday - 52 * HOUR } }, earlyMonday).has("movers.json:file"), false);
  const stale = freshFiles();
  stale["movers.json"].generatedAt = NOW - 9 * HOUR;
  assert.equal(problemsFor(stale).has("movers.json:file"), true);
});

test("formatAge is short and readable", () => {
  assert.equal(formatAge(47 * MIN), "47m");
  assert.equal(formatAge(3 * HOUR + 5 * MIN), "3h 05m");
  assert.equal(formatAge(50 * HOUR), "2d 2h");
});

test("planAlerts alerts once when a feed goes stale, then stays quiet", () => {
  const problems = new Map([["bonds.json:file", "bonds.json last updated 4h ago (limit 3h)"]]);
  const first = planAlerts({ previous: {}, problems, now: NOW });
  assert.equal(first.messages.length, 1);
  assert.match(first.messages[0], /Stale feed/);
  assert.deepEqual(first.state, { "bonds.json:file": { since: NOW, lastAlert: NOW } });

  const next = planAlerts({ previous: first.state, problems, now: NOW + CHECK_INTERVAL_MS });
  assert.deepEqual(next.messages, []);
  assert.deepEqual(next.state, first.state);
});

test("planAlerts reminds every six hours while a feed stays stale", () => {
  const problems = new Map([["bonds.json:file", "bonds.json last updated 10h ago (limit 3h)"]]);
  const previous = { "bonds.json:file": { since: NOW - REMIND_EVERY_MS, lastAlert: NOW - REMIND_EVERY_MS } };
  const out = planAlerts({ previous, problems, now: NOW });
  assert.equal(out.messages.length, 1);
  assert.match(out.messages[0], /Still stale.*for 6h 00m/s);
  assert.equal(out.state["bonds.json:file"].lastAlert, NOW);
});

test("planAlerts says when a feed recovers, and forgets it", () => {
  const previous = { "bonds.json:file": { since: NOW - 2 * HOUR, lastAlert: NOW - 2 * HOUR } };
  const out = planAlerts({ previous, problems: new Map(), now: NOW });
  assert.equal(out.messages.length, 1);
  assert.match(out.messages[0], /Recovered.*bonds\.json.*after 2h 00m/s);
  assert.deepEqual(out.state, {});
});

test("without saved state, planAlerts only speaks in the six-hourly reminder slot, so it never repeats every run", () => {
  const problems = new Map([["bonds.json:file", "bonds.json last updated 4h ago (limit 3h)"]]);
  const slot = Date.UTC(2026, 11, 9, 12, 0); // 12:00 UTC is a multiple of six hours
  assert.equal(planAlerts({ previous: null, problems, now: slot }).messages.length, 1);
  assert.deepEqual(planAlerts({ previous: null, problems, now: slot + CHECK_INTERVAL_MS }).messages, []);
  assert.equal(planAlerts({ previous: null, problems, now: slot }).state, null);
});

test("runFreshnessCheck fetches each file, sends one message and saves the new state", async () => {
  const files = freshFiles();
  files["bonds.json"].generatedAt = NOW - 4 * HOUR;
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(url);
    const file = new URL(url).pathname.split("/").pop();
    return file in files
      ? { ok: true, status: 200, json: async () => files[file] }
      : { ok: false, status: 404, json: async () => ({}) };
  };
  const sent = [];
  let saved;
  const result = await runFreshnessCheck({
    fetchImpl, now: NOW, baseUrl: "https://blogspro.in",
    loadState: async () => ({}), saveState: async (s) => { saved = s; }, send: async (text) => { sent.push(text); },
  });
  assert.equal(fetched.length, FEEDS.length);
  assert.ok(fetched.every((u) => u.startsWith("https://blogspro.in/data/")));
  assert.deepEqual([...result.problems.keys()], ["bonds.json:file"]);
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.keys(saved), ["bonds.json:file"]);
});

test("runFreshnessCheck treats a failed fetch as an unreadable file", async () => {
  const fetchImpl = async () => { throw new Error("timeout"); };
  const result = await runFreshnessCheck({
    fetchImpl, now: NOW, baseUrl: "https://blogspro.in",
    loadState: async () => ({}), saveState: async () => {}, send: async () => {},
  });
  assert.equal(result.problems.size, FEEDS.length);
});

test("each extended markets file is stale after an hour, four times its 15-minute timer", () => {
  for (const file of ["markets/indices.json", "markets/fx.json", "markets/commodities.json", "markets/crypto.json"]) {
    const ok = freshFiles();
    ok[file] = { ...ok[file], generatedAt: NOW - 59 * MIN };
    assert.equal(problemsFor(ok).has(`${file}:file`), false, `${file} at 59m`);
    const stale = freshFiles();
    stale[file] = { ...stale[file], generatedAt: NOW - 61 * MIN };
    assert.match(problemsFor(stale).get(`${file}:file`), /limit 1h 00m/, file);
  }
});

test("the crypto file also checks a Solana quote, which trades all week and shows whether Yahoo still answers", () => {
  const files = freshFiles();
  files["markets/crypto.json"].items[0].asOf = NOW - 3 * HOUR;
  assert.deepEqual([...problemsFor(files).keys()], ["markets/crypto.json:quotes"]);
});

test("the extended markets feeds stay quiet until the VPS timer has published them once", () => {
  const files = freshFiles();
  for (const file of Object.keys(files).filter((f) => f.startsWith("markets/"))) delete files[file];
  const missing = Object.keys(freshFiles()).filter((f) => f.startsWith("markets/"));
  assert.deepEqual([...problemsFor(files, NOW, missing).keys()], []);
  assert.equal(problemsFor(files, NOW, []).has("markets/indices.json:file"), true, "a server error is not 'not published yet'");
});

test("the hourly country-yields file is stale after four hours", () => {
  const ok = freshFiles();
  ok["markets/rates.json"] = { generatedAt: NOW - 239 * MIN };
  assert.equal(problemsFor(ok).has("markets/rates.json:file"), false);
  const stale = freshFiles();
  stale["markets/rates.json"] = { generatedAt: NOW - 241 * MIN };
  assert.match(problemsFor(stale).get("markets/rates.json:file"), /limit 4h 00m/);
});

test("the daily 1M and 1Y base-close file tolerates one missed run but not two", () => {
  const ok = freshFiles();
  ok["markets/changes.json"] = { generatedAt: NOW - 35 * HOUR };
  assert.equal(problemsFor(ok).has("markets/changes.json:file"), false);
  const stale = freshFiles();
  stale["markets/changes.json"] = { generatedAt: NOW - 37 * HOUR };
  assert.match(problemsFor(stale).get("markets/changes.json:file"), /limit 1d 12h|limit 36h/);
});
