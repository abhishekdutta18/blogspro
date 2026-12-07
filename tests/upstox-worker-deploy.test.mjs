/**
 * Regression guard: preview URLs of the Upstox proxy run older code with the same
 * account token, so every automated deploy must keep them switched off.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (file) => readFileSync(path.join(process.cwd(), file), "utf8");

// Top-level keys only: everything before the first [table] header.
const topLevel = (toml) => toml.split(/^\[/m)[0];

test("the Upstox config switches preview URLs off", () => {
  const config = topLevel(read("wrangler.upstox.toml"));
  assert.match(config, /^preview_urls = false$/m);
  assert.match(config, /^workers_dev = true$/m);
});

test("the Upstox config deploys the same Worker as before", () => {
  const config = read("wrangler.upstox.toml");
  assert.match(topLevel(config), /^name = "blogspro-upstox"$/m);
  assert.match(topLevel(config), /^main = "api\/upstox-worker\.js"$/m);
  assert.match(topLevel(config), /^compatibility_date = "2026-04-01"$/m);
  assert.match(config, /^GOOGLE_CLOUD_PROJECT = "blogspro-ai"$/m);
});

test("every Wrangler command in the deploy workflow uses the Upstox config", () => {
  const workflow = read(".github/workflows/deploy-upstox.yml");
  const commands = workflow.split("\n").filter((line) => line.includes("npx wrangler"));
  assert.equal(commands.length, 2);
  for (const command of commands) {
    for (const call of command.split("npx wrangler").slice(1)) {
      assert.match(call, /--config wrangler\.upstox\.toml/);
      assert.doesNotMatch(call, /--env/);
    }
  }
});
