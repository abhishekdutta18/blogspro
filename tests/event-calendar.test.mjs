/**
 * Tests for the fixed market-event calendar: F&O expiry rules, NSE holidays, RBI/FOMC/BLS dates converted to IST,
 * the window and labels the daily brief shows, and the check that warns before a dated list runs out.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { upcomingEvents, eventWhen, foExpiries, staleEventLists, easternToUtc } from '../scripts/lib/market-edition/event-calendar.js';

const ist = (s) => new Date(`${s}+05:30`);
const ids = (events) => events.map((e) => e.id);

test('US Eastern times convert across daylight saving', () => {
  assert.equal(easternToUtc('2026-12-04', '08:30').toISOString(), '2026-12-04T13:30:00.000Z'); // EST
  assert.equal(easternToUtc('2027-07-02', '08:30').toISOString(), '2027-07-02T12:30:00.000Z'); // EDT
});

test('weekly Nifty expiry is Tuesday; the last Tuesday of the month is the monthly expiry', () => {
  const dec = foExpiries(2026, 12);
  assert.deepEqual(dec.map((e) => e.date), ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29']);
  assert.deepEqual(dec.map((e) => e.monthly), [false, false, false, false, true]);
});

test('an expiry on an NSE holiday moves to the previous trading day', () => {
  // 3 Mar 2026 (Tuesday) is Holi; 31 Mar 2026 (last Tuesday) is Mahavir Jayanti.
  const mar = foExpiries(2026, 3).map((e) => [e.date, e.monthly]);
  assert.deepEqual(mar[0], ['2026-03-02', false]);
  assert.deepEqual(mar.at(-1), ['2026-03-30', true]);
});

test('the brief window holds fixed events from today through the next 7 days, in time order', () => {
  const events = upcomingEvents(ist('2026-12-02T08:30:00'));
  // The Fed's 9 Dec statement lands at 00:30 IST on 10 Dec, the eighth day, so it is not in this window yet.
  assert.deepEqual(ids(events), ['rbi-2026-12-04', 'bls-jobs-2026-12-04', 'expiry-2026-12-08']);
  const jobs = events.find((e) => e.id === 'bls-jobs-2026-12-04');
  assert.equal(jobs.time, '19:00 IST');
  assert.match(jobs.event, /US jobs report/);
  assert.match(jobs.source, /^https:\/\/www\.bls\.gov\//);
});

test('a US evening release falls on the next Indian day when it crosses midnight', () => {
  const fomc = upcomingEvents(ist('2026-12-08T08:30:00')).find((e) => e.kind === 'fomc');
  assert.equal(fomc.date, '2026-12-10'); // 9 Dec 14:00 EST = 10 Dec 00:30 IST
  assert.equal(fomc.time, '00:30 IST');
});

test('holidays show as market closures without a time', () => {
  const xmas = upcomingEvents(ist('2026-12-21T08:30:00')).find((e) => e.kind === 'holiday');
  assert.equal(xmas.id, 'holiday-2026-12-25');
  assert.equal(xmas.time, null);
  assert.match(xmas.event, /NSE closed: Christmas/);
});

test('labels say Today, Tomorrow or the IST weekday and date', () => {
  const now = ist('2026-12-03T08:30:00');
  const [rbi] = upcomingEvents(now);
  assert.equal(eventWhen(rbi, ist('2026-12-04T08:30:00')), 'Today 10:00 IST');
  assert.equal(eventWhen(rbi, now), 'Tomorrow 10:00 IST');
  assert.equal(eventWhen(rbi, ist('2026-12-01T08:30:00')), 'Fri 4 Dec, 10:00 IST');
  const xmas = upcomingEvents(ist('2026-12-21T08:30:00')).find((e) => e.kind === 'holiday');
  assert.equal(eventWhen(xmas, ist('2026-12-21T08:30:00')), 'Fri 25 Dec');
});

test('lists ending within a month are reported, with their source', () => {
  const stale = staleEventLists(ist('2026-12-02T08:30:00'));
  assert.deepEqual(stale.map((s) => s.name), ['NSE trading holidays']);
  assert.equal(stale[0].coveredThrough, '2026-12-31');
  assert.match(stale[0].source, /nseindia/);
  assert.deepEqual(staleEventLists(ist('2026-11-15T08:30:00')), []);
  assert.deepEqual(staleEventLists(ist('2027-03-10T08:30:00')).map((s) => s.name).sort(), ['NSE trading holidays', 'RBI MPC decisions']);
});
