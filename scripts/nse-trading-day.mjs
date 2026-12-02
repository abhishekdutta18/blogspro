#!/usr/bin/env node
/**
 * Exit 0 on an NSE trading day, 1 on a weekend or exchange holiday. Used as systemd ExecCondition on
 * blogspro-pulse@daily.service: exit 1 skips that run cleanly (not a failure, so no alert). Any error exits 0,
 * so a fault in this check never stops a report. NSE_TRADING_DAY_NOW (an ISO time) overrides the clock for tests.
 */
import { tradingDay } from './lib/market-edition/market-holidays.js';

try {
  const override = process.env.NSE_TRADING_DAY_NOW;
  const now = override ? new Date(override) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`invalid NSE_TRADING_DAY_NOW: ${override}`);
  const day = tradingDay(now);
  if (!day.trading) {
    console.log(`Skipping: ${day.date} is ${day.reason === 'weekend' ? 'a weekend' : `an ${day.reason}`}.`);
    process.exit(1);
  }
  console.log(`${day.date}: ${day.reason}.`);
} catch (error) {
  console.log(`Trading-day check failed (${error.message}); running anyway.`);
}
process.exit(0);
