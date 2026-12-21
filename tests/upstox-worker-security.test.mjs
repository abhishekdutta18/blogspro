/**
 * Regression guard: the Upstox proxy attaches the account token to outgoing
 * requests, so no query parameter may steer it away from read-only market data.
 * `fetch` is always faked here; these tests never reach the network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as upstox from "../api/upstox-worker.js";

const worker = upstox.default;
const ENV = { UPSTOX_ACCESS_TOKEN: "fake-token" };
const KEY = "NSE_INDEX|Nifty 50";

function fakeFetch(t, reply = () => Response.json({ status: "success", data: {} })) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    calls.push({ url: new URL(String(input)), init });
    return reply();
  });
  return calls;
}

function call(pathname, params = {}) {
  const url = new URL(pathname, "https://worker.example");
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return worker.fetch(new Request(url), ENV);
}

async function assertRejected(t, pathname, params) {
  const calls = fakeFetch(t);
  const res = await call(pathname, params);
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0, `token was sent to ${calls[0]?.url.href}`);
  const body = await res.text();
  for (const value of Object.values(params)) {
    assert.ok(!body.includes(value), "reply must not reflect the input");
  }
}

const HOSTILE_HISTORICAL = {
  interval: [
    "../../../../user/profile",
    "..%2F..%2Fuser%2Fprofile",
    "%2e%2e/%2e%2e/user/profile",
    "..\\..\\user\\profile",
    "day?x=1",
    "day#",
    "DAY",
    "1day",
    "day\n",
  ],
  toDate: [
    "../../../../user/profile",
    "%2e%2e",
    "..",
    "2026-11-27/../../../user/profile",
    "2026-11-27?x=1",
    "2026-11-27\n",
    "2026-1-1",
    "27-11-2026",
    "2026-13-01",
    "2026-02-30",
  ],
  fromDate: ["../../../../order/retrieve-all", "..", "2026-11-01#", "yesterday"],
  instrumentKey: [
    "..",
    ".",
    "%2e%2e",
    "NSE_EQ|../../user",
    "NSE_EQ|a/b",
    "NSE_EQ|a\\b",
    "NSE_EQ|%2e%2e",
    "NSE_EQ|",
    "NSE_EQ",
    "USER|profile",
    "NSE_EQ|A,NSE_EQ|B",
    `NSE_EQ|${"A".repeat(200)}`,
  ],
};

for (const [name, values] of Object.entries(HOSTILE_HISTORICAL)) {
  for (const value of values) {
    test(`/historical rejects ${name}=${JSON.stringify(value).slice(0, 60)}`, async (t) => {
      await assertRejected(t, "/historical", { [name]: value });
    });
  }
}

for (const interval of ["1minute", "30minute", "day", "week", "month"]) {
  test(`/historical forwards interval ${interval} to the candle endpoint`, async (t) => {
    const calls = fakeFetch(t);
    const res = await call("/historical", {
      instrumentKey: KEY, interval, toDate: "2026-11-27", fromDate: "2026-11-01",
    });
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url.href,
      `https://api.upstox.com/v2/historical-candle/NSE_INDEX%7CNifty%2050/${interval}/2026-11-27/2026-11-01`,
    );
    assert.equal(calls[0].init.headers.Authorization, "Bearer fake-token");
  });
}

for (const instrumentKey of [
  "NSE_EQ|INE002A01018",
  "NSE_FO|43919",
  "BSE_INDEX|SENSEX",
  "MCX_FO|426268",
  "NSE_INDEX|Nifty Oil & Gas",
  "NSE_INDEX|NIFTY100 EQL Wgt",
]) {
  test(`/historical accepts instrument key ${instrumentKey}`, async (t) => {
    const calls = fakeFetch(t);
    const res = await call("/historical", { instrumentKey });
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1);
  });
}

test("/historical still works with no parameters", async (t) => {
  const calls = fakeFetch(t);
  assert.equal((await call("/historical")).status, 200);
  assert.match(
    calls[0].url.pathname,
    /^\/v2\/historical-candle\/NSE_INDEX%7CNifty%2050\/day\/\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/,
  );
});

for (const interval of ["1d&instrument_key=x", "1d#", "../../user/profile", "day"]) {
  test(`/ohlc rejects interval=${interval}`, async (t) => {
    await assertRejected(t, "/ohlc", { interval });
  });
}

for (const interval of ["1d", "I1", "I30"]) {
  test(`/ohlc forwards interval ${interval}`, async (t) => {
    const calls = fakeFetch(t);
    const res = await call("/ohlc", { symbols: KEY, interval });
    assert.equal(res.status, 200);
    assert.equal(calls[0].url.pathname, "/v3/market-quote/ohlc");
    assert.equal(calls[0].url.searchParams.get("interval"), interval);
    assert.equal(calls[0].url.searchParams.get("symbol"), KEY);
  });
}

test("/market-status still reaches its endpoint with an encoded exchange", async (t) => {
  const calls = fakeFetch(t);
  assert.equal((await call("/market-status", { exchange: "NSE&x=../y" })).status, 200);
  assert.equal(calls[0].url.pathname, "/v2/market/status");
  assert.deepEqual([...calls[0].url.searchParams], [["exchange", "NSE&x=../y"]]);
});

for (const url of [
  "https://api.upstox.com/v2/user/profile",
  "https://api.upstox.com/v2/order/retrieve-all",
  "https://api.upstox.com/v2/historical-candle/../user/profile",
  "https://api.upstox.com/v2/historical-candle/%2e%2e/%2e%2e/user/profile",
  "https://api.upstox.com/v2/historical-candle/NSE_EQ%7CX/day/2026-11-27/2026-11-01/../../../../../user/profile",
  "https://api.upstox.com/v2/historical-candle/..%2F..%2Fuser%2Fprofile/day/2026-11-27/2026-11-01",
  "https://api.upstox.com/v2/market-quote/ltp/../../user/profile",
  "https://evil.example/v2/market-quote/ltp",
  "http://api.upstox.com/v2/market-quote/ltp",
  "https://api.upstox.com@evil.example/v2/market-quote/ltp",
]) {
  test(`fetchUpstox refuses ${url}`, async (t) => {
    const calls = fakeFetch(t);
    await assert.rejects(async () => upstox.fetchUpstox(url, "fake-token"), /Refused/);
    assert.equal(calls.length, 0);
  });
}

test("an unexpected failure does not echo the error message", async (t) => {
  t.mock.method(console, "error", () => {});
  fakeFetch(t, () => new Response("<html>internal-detail-123</html>"));
  const res = await call("/market-status");
  assert.equal(res.status, 500);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(await res.json(), { error: "Internal error" });
});
