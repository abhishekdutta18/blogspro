/**
 * Tests for keeping the daily brief's calendar current: the Fed, BLS and NSE source parsers, the files the refresh
 * jobs write, and how those files extend the hand-copied lists without ever shortening them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  parseFomcCalendar, parseBlsSchedule, parseNseHolidayCircular, assertFomcYearComplete,
} from '../scripts/lib/market-edition/calendar-sources.js';
import {
  mergeEventList, mergeHolidayYears, readFetchedEvents, readFetchedHolidays,
} from '../scripts/lib/market-edition/calendar-store.js';
import { NSE_HOLIDAYS } from '../scripts/lib/market-edition/market-holidays.js';
import { publishHomeCalendar } from '../scripts/publish-home-calendar.js';
import { publishNseHolidays, isArchiveCircularUrl } from '../scripts/publish-home-nse-holidays.js';

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/market-calendar/${name}`, import.meta.url), 'utf8');
const tempFile = (name) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-cal-')), name);
const writeJson = (file, data) => fs.writeFileSync(file, JSON.stringify(data));

test('FOMC: statement day is the meeting\'s last day, in the year of the panel heading', () => {
  const fomc = parseFomcCalendar(fixture('fomc-calendars.html'));
  assert.deepEqual(fomc.dates, [
    '2024-05-01', // Apr/May 30-1: the second day is in the second month
    '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
    '2027-01-27', '2027-11-17',
  ]);
  assert.equal(fomc.meetingsByYear['2026'], 8);
  assert.equal(fomc.meetingsByYear['2025'], undefined, 'a notation vote is not a meeting');
  assert.equal(fomc.coveredThrough, '2027-12-31');
});

test('FOMC: a page without meetings, or a thin current year, is rejected', () => {
  assert.throws(() => parseFomcCalendar('<html>maintenance</html>'), /no FOMC meetings/);
  const fomc = parseFomcCalendar(fixture('fomc-calendars.html'));
  assert.doesNotThrow(() => assertFomcYearComplete(fomc, 2026));
  assert.throws(() => assertFomcYearComplete(fomc, 2027), /2027: 2 meetings/);
});

test('BLS: jobs and CPI dates from the iCalendar feed, other releases ignored', () => {
  const bls = parseBlsSchedule(fixture('bls-schedule.ics'));
  assert.deepEqual(bls.jobs, ['2026-10-02', '2026-11-06', '2026-12-04']);
  assert.deepEqual(bls.cpi, ['2026-10-14', '2026-11-10', '2026-12-10']);
  assert.equal(bls.coveredThrough, '2026-12-10');
});

test('BLS: folded lines unfold and look-alike titles do not count', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'DTSTART;TZID=US-Eastern:20270108T083000', 'SUMMARY:Employment Si', ' tuation', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=US-Eastern:20270113T083000', 'SUMMARY:Consumer Price Index', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=US-Eastern:20270109T100000', 'SUMMARY:Employment Situation of Veterans', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const bls = parseBlsSchedule(ics);
  assert.deepEqual(bls.jobs, ['2027-01-08']);
  assert.deepEqual(bls.cpi, ['2027-01-13']);
  assert.throws(() => parseBlsSchedule('BEGIN:VCALENDAR\r\nEND:VCALENDAR'), /no BLS releases/);
});

test('NSE circular: the 2026 circular parses to exactly the hand-copied 2026 list', () => {
  const parsed = parseNseHolidayCircular(fixture('nse-faop71777.txt'));
  assert.equal(parsed.year, 2026);
  assert.equal(parsed.circular, 'NSE/FAOP/71777');
  assert.deepEqual(parsed.holidays, NSE_HOLIDAYS['2026'].map(({ date, name }) => ({ date, name })));
});

test('NSE circular: weekend closures are left out and a wrong weekday is refused', () => {
  const text = fixture('nse-faop71777.txt');
  assert.ok(!parseNseHolidayCircular(text).holidays.some((h) => h.name === 'Independence Day'));
  assert.throws(() => parseNseHolidayCircular(text.replace('January 26, 2026        Monday', 'January 26, 2026        Tuesday')),
    /January 26, 2026 is a Monday/);
  assert.throws(() => parseNseHolidayCircular('Some other circular'), /not an NSE trading-holiday circular/);
});

test('merging adds fetched dates and never drops a hand-copied one', () => {
  const base = { name: 'FOMC decisions', source: 'https://fed', coveredThrough: '2027-12-31', time: '14:00', dates: ['2026-12-09', '2027-01-27'] };
  const merged = mergeEventList(base, { dates: ['2027-01-27', '2028-01-26'], coveredThrough: '2028-12-31' });
  assert.deepEqual(merged.dates, ['2026-12-09', '2027-01-27', '2028-01-26']);
  assert.equal(merged.coveredThrough, '2028-12-31');
  assert.equal(mergeEventList(base, { dates: [], coveredThrough: '2026-12-31' }).coveredThrough, '2027-12-31');
  assert.equal(mergeEventList(base, null), base);
  assert.ok(Object.isFrozen(merged) && Object.isFrozen(merged.dates));
});

test('merging holidays adds a fetched year with its own source', () => {
  const base = { 2026: [{ date: '2026-12-25', name: 'Christmas' }] };
  const fetched = { 2027: { source: 'https://nsearchives.nseindia.com/content/circulars/FAOP99999.pdf', holidays: [{ date: '2027-01-26', name: 'Republic Day' }] } };
  const { holidays, sources } = mergeHolidayYears(base, 'https://old.pdf', fetched);
  assert.deepEqual(Object.keys(holidays), ['2026', '2027']);
  assert.equal(sources['2026'], 'https://old.pdf');
  assert.equal(sources['2027'], fetched[2027].source);
});

test('a damaged or missing file is ignored; a bad list is dropped, good ones kept', () => {
  assert.deepEqual(readFetchedEvents(tempFile('missing.json')), {});
  const file = tempFile('market-calendar.json');
  writeJson(file, {
    fomc: { dates: ['2028-01-26'], coveredThrough: '2028-12-31' },
    blsJobs: { dates: ['2028-13-40'], coveredThrough: '2028-12-31' },
  });
  const read = readFetchedEvents(file);
  assert.deepEqual(read.fomc.dates, ['2028-01-26']);
  assert.equal(read.blsJobs, undefined);

  const holidays = tempFile('nse-holidays.json');
  writeJson(holidays, { years: {
    2027: { source: 'https://nsearchives.nseindia.com/content/circulars/FAOP1.pdf', holidays: [{ date: '2027-01-26', name: 'Republic Day' }] },
    2028: { source: 'https://x', holidays: [{ date: '2027-05-01', name: 'Wrong year' }] },
  } });
  assert.deepEqual(Object.keys(readFetchedHolidays(holidays)), ['2027']);
});

/** A fetch that serves the fixtures, or fails for the sources listed in `down`. */
const fakeFetch = (down = []) => async (url) => {
  const name = url.includes('federalreserve') ? 'fed' : 'bls';
  if (down.includes(name)) return new Response('busy', { status: 503 });
  return new Response(fixture(name === 'fed' ? 'fomc-calendars.html' : 'bls-schedule.ics'), { status: 200 });
};

test('refresh job: writes both sources and keeps dates from earlier runs', async () => {
  const out = tempFile('market-calendar.json');
  writeJson(out, { fomc: { dates: ['2023-02-01'], coveredThrough: '2023-12-31' } });
  const result = await publishHomeCalendar({ out, fetchImpl: fakeFetch(), now: Date.parse('2026-12-08T00:00:00Z') });
  assert.deepEqual(result.fresh, ['fomc', 'bls']);
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(file.fomc.dates[0], '2023-02-01');
  assert.ok(file.fomc.dates.includes('2027-11-17'));
  assert.deepEqual(file.blsCpi.dates, ['2026-10-14', '2026-11-10', '2026-12-10']);
});

test('refresh job: one source down keeps its previous copy; both down writes nothing', async () => {
  const out = tempFile('market-calendar.json');
  writeJson(out, { blsJobs: { dates: ['2026-12-04'], coveredThrough: '2026-12-31' } });
  const now = Date.parse('2026-12-08T00:00:00Z');
  const partial = await publishHomeCalendar({ out, fetchImpl: fakeFetch(['bls']), now });
  assert.deepEqual(partial.fresh, ['fomc']);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).blsJobs.dates, ['2026-12-04']);
  const none = await publishHomeCalendar({ out, fetchImpl: fakeFetch(['bls', 'fed']), now });
  assert.equal(none.written, false);
});

test('NSE job: only NSE archive circular PDFs are fetched', () => {
  assert.ok(isArchiveCircularUrl('https://nsearchives.nseindia.com/content/circulars/FAOP71777.pdf'));
  for (const url of ['http://nsearchives.nseindia.com/content/circulars/FAOP71777.pdf',
    'https://nsearchives.nseindia.com.evil.test/content/circulars/FAOP1.pdf',
    'https://www.nseindia.com/api/holiday-master?type=trading',
    'https://nsearchives.nseindia.com/content/circulars/../x.pdf',
    'https://nsearchives.nseindia.com/content/circulars/FAOP1.pdf;rm -rf /']) {
    assert.equal(isArchiveCircularUrl(url), false, url);
  }
});

test('NSE job: saves a parsed circular by year and refuses one for a past year', async () => {
  const out = tempFile('nse-holidays.json');
  const url = 'https://nsearchives.nseindia.com/content/circulars/FAOP71777.pdf';
  const pdf = async () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { status: 200, headers: { 'content-type': 'application/pdf' } });
  const extractText = async () => fixture('nse-faop71777.txt');

  const saved = await publishNseHolidays({ out, circularUrl: url, fetchImpl: pdf, extractText, now: Date.parse('2026-01-02T00:00:00Z') });
  assert.equal(saved.year, 2026);
  assert.equal(saved.count, 15);
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(file.years['2026'].circular, 'NSE/FAOP/71777');
  assert.equal(file.years['2026'].source, url);

  await assert.rejects(publishNseHolidays({ out, circularUrl: url, fetchImpl: pdf, extractText, now: Date.parse('2027-06-01T00:00:00Z') }),
    /2026 is in the past/);
  await assert.rejects(publishNseHolidays({ out, circularUrl: 'https://evil.test/x.pdf', fetchImpl: pdf, extractText }), /not an NSE archive circular/);
});
