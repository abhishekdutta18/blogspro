/**
 * Dated market events the daily brief's calendar is built from, copied from each publisher's official schedule.
 * The model never adds or dates an event: it only explains why the events listed here matter.
 *
 * Each list records the last day it covers. `staleEventLists` (event-calendar.js) warns a month before that day, so
 * the next schedule can be copied in from the source before the calendar goes quiet. Times are the publisher's own:
 * IST for RBI, US Eastern for the Fed and BLS (converted to IST at render time, so daylight saving is handled).
 *
 * The Fed and BLS lists are also extended automatically: blogspro-data@calendar.timer re-reads both schedules weekly
 * into data/market-calendar.json (scripts/publish-home-calendar.js), and the dates found there are added to the ones
 * below. RBI publishes no machine-readable schedule, so RBI_MPC is still copied by hand each financial year.
 */
import { readFetchedEvents, mergeEventList } from './calendar-store.js';

/** RBI Monetary Policy Committee: decision announced on the last day of each meeting at 10:00 IST. */
export const RBI_MPC = Object.freeze({
  name: 'RBI MPC decisions',
  source: 'https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=62422',
  coveredThrough: '2027-03-31', // the schedule covers the financial year 2026-27
  time: '10:00',
  dates: Object.freeze(['2026-04-08', '2026-06-05', '2026-08-05', '2026-10-07', '2026-12-04', '2027-02-05']),
});

/** FOMC: statement on the second day of each meeting at 14:00 US Eastern. */
const FOMC_LISTED = Object.freeze({
  name: 'FOMC decisions',
  source: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
  coveredThrough: '2027-12-31',
  time: '14:00',
  dates: Object.freeze([
    '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
    '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-10-27', '2027-11-17',
  ]),
});

/** BLS Employment Situation (US jobs report): 08:30 US Eastern. */
const BLS_JOBS_LISTED = Object.freeze({
  name: 'BLS jobs report dates',
  source: 'https://www.bls.gov/schedule/news_release/empsit.htm',
  coveredThrough: '2027-12-31',
  time: '08:30',
  dates: Object.freeze([
    '2026-12-04', '2027-01-08', '2027-02-05', '2027-03-05', '2027-04-02', '2027-05-07', '2027-06-04',
    '2027-07-02', '2027-08-06', '2027-09-03', '2027-10-08', '2027-11-05', '2027-12-03',
  ]),
});

/** BLS Consumer Price Index: 08:30 US Eastern. */
const BLS_CPI_LISTED = Object.freeze({
  name: 'BLS CPI dates',
  source: 'https://www.bls.gov/schedule/news_release/cpi.htm',
  coveredThrough: '2027-12-31',
  time: '08:30',
  dates: Object.freeze([
    '2026-12-10', '2027-01-13', '2027-02-11', '2027-03-10', '2027-04-13', '2027-05-12', '2027-06-10',
    '2027-07-14', '2027-08-11', '2027-09-14', '2027-10-14', '2027-11-10', '2027-12-10',
  ]),
});

/** NSE equity derivatives: every contract expires on Tuesday at the 15:30 IST close (since September 2025). */
export const NSE_EXPIRY = Object.freeze({
  time: '15:30',
  source: 'https://www.nseindia.com/resources/exchange-communication-circulars',
});

const FETCHED = readFetchedEvents();
export const FOMC = mergeEventList(FOMC_LISTED, FETCHED.fomc);
export const BLS_JOBS = mergeEventList(BLS_JOBS_LISTED, FETCHED.blsJobs);
export const BLS_CPI = mergeEventList(BLS_CPI_LISTED, FETCHED.blsCpi);
