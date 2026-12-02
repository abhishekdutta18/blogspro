#!/usr/bin/env node
/**
 * systemd ExecCondition for blogspro-pulse@daily.service (see lib/market-edition/run-gate.js): exit 1 skips the run
 * cleanly (a weekend, an NSE holiday, or no Nifty trade by the 12:00 run); exit 0 runs it. Any error exits 0, so a
 * fault here never stops a report.
 *
 * NSE_TRADING_DAY_NOW (an ISO time) overrides the clock for a dry run: no network and no alert.
 */
import { dailyRunGate } from './lib/market-edition/run-gate.js';

const offline = async () => { throw new Error('dry run: no network'); };

/** Telegram credentials live in the repo's .env, which the pipeline (not systemd) normally loads. */
async function telegramNotifier() {
  try {
    process.loadEnvFile(new URL('../.env', import.meta.url));
  } catch {
    // no .env: rely on the process environment
  }
  const { sendStandardizedTelegram } = await import('./lib/notification-service.js');
  return async (text) => {
    const result = await sendStandardizedTelegram(text, process.env);
    if (result?.success === false) throw new Error(result.error || 'telegram send failed');
  };
}

try {
  const override = process.env.NSE_TRADING_DAY_NOW;
  const now = override ? new Date(override) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`invalid NSE_TRADING_DAY_NOW: ${override}`);
  const gate = await dailyRunGate({
    now,
    fetchImpl: override ? offline : fetch,
    notify: override ? null : await telegramNotifier(),
  });
  for (const line of gate.lines) console.log(line);
  if (!gate.run) process.exit(1);
} catch (error) {
  console.log(`Trading-day check failed (${error.message}); running anyway.`);
}
process.exit(0);
