import test from 'node:test';
import assert from 'node:assert/strict';
import { runFinishedSince } from '../js/swarm-status.js';

const T0 = Date.parse('2026-12-17T01:00:00Z');
const at = offsetSeconds => new Date(T0 + offsetSeconds * 1000).toISOString();

test('a finished run from before the dispatch does not end the wait', () => {
  const data = { active: false, latest: { stage: 'BRIEFING_COMPLETE', timestamp: at(-3600) } };
  assert.equal(runFinishedSince(data, T0), false);
});

test('the run is done once an event after the dispatch says it is no longer active', () => {
  const data = { active: false, latest: { stage: 'BRIEFING_COMPLETE', timestamp: at(90) } };
  assert.equal(runFinishedSince(data, T0), true);
});

test('a run that is still active is not finished', () => {
  const data = { active: true, latest: { stage: 'RESEARCH', timestamp: at(30) } };
  assert.equal(runFinishedSince(data, T0), false);
});

test('no telemetry yet is not finished', () => {
  assert.equal(runFinishedSince({ active: false, latest: null }, T0), false);
  assert.equal(runFinishedSince(null, T0), false);
});

test('an event with no readable time is not finished', () => {
  assert.equal(runFinishedSince({ active: false, latest: { stage: 'X', timestamp: null } }, T0), false);
});
