/**
 * Tests for the daily report's run gate (systemd ExecCondition): holiday list, the live Nifty check that catches
 * unscheduled closures at the midday run, and the alert sent before a dated calendar list runs out.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyRunGate } from '../scripts/lib/market-edition/run-gate.js';

const ist = (s) => new Date(`${s}+05:30`);
const chart = (lastTradeIst) => ({
  chart: { result: [{ meta: { regularMarketPrice: 26000, chartPreviousClose: 25900, regularMarketTime: ist(lastTradeIst).getTime() / 1000 } }] },
});
const fetchOf = (json) => async () => ({ ok: true, json: async () => json });
const failingFetch = async () => { throw new Error('network down'); };
const noAlert = () => assert.fail('no alert expected');

test('a listed holiday skips without any network call', async () => {
  const gate = await dailyRunGate({ now: ist('2026-12-25T12:00:00'), fetchImpl: failingFetch, notify: noAlert });
  assert.equal(gate.run, false);
  assert.match(gate.lines[0], /NSE holiday: Christmas/);
});

test('midday: runs when the Nifty has traded today', async () => {
  const gate = await dailyRunGate({ now: ist('2026-11-18T12:00:00'), fetchImpl: fetchOf(chart('2026-11-18T11:59:00')), notify: noAlert });
  assert.equal(gate.run, true);
});

test('midday: skips an unscheduled closure, when the last Nifty trade is from an earlier day', async () => {
  const gate = await dailyRunGate({ now: ist('2026-11-18T12:00:00'), fetchImpl: fetchOf(chart('2026-11-17T15:30:00')), notify: noAlert });
  assert.equal(gate.run, false);
  assert.match(gate.lines.join('\n'), /Nifty has not traded today/);
});

test('midday: a failed live check runs anyway', async () => {
  const gate = await dailyRunGate({ now: ist('2026-11-18T12:00:00'), fetchImpl: failingFetch, notify: noAlert });
  assert.equal(gate.run, true);
  assert.match(gate.lines.join('\n'), /live check unavailable/);
});

test('pre-open: no live check (the market has not opened yet)', async () => {
  const gate = await dailyRunGate({ now: ist('2026-11-18T08:30:00'), fetchImpl: failingFetch, notify: noAlert });
  assert.equal(gate.run, true);
});

test('pre-open: alerts once with every list that is about to run out, and still runs', async () => {
  const sent = [];
  const gate = await dailyRunGate({ now: ist('2026-12-02T08:30:00'), fetchImpl: failingFetch, notify: async (text) => sent.push(text) });
  assert.equal(gate.run, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /NSE trading holidays: covered through 2026-12-31/);
  assert.match(sent[0], /FAOP71777/);
  assert.match(sent[0], /loaded automatically by blogspro-data@nse-holidays/, 'the alert says how to load the next year');
});

test('midday never alerts, and a failing alert does not stop the run', async () => {
  const midday = await dailyRunGate({ now: ist('2026-12-02T12:00:00'), fetchImpl: fetchOf(chart('2026-12-02T11:58:00')), notify: noAlert });
  assert.equal(midday.run, true);
  const gate = await dailyRunGate({ now: ist('2026-12-02T08:30:00'), fetchImpl: failingFetch, notify: async () => { throw new Error('telegram down'); } });
  assert.equal(gate.run, true);
  assert.match(gate.lines.join('\n'), /alert failed: telegram down/);
});
