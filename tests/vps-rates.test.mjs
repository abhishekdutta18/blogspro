/**
 * Deploy wiring for the country-yields job. The units and run-data.sh are installed on the VPS by hand, so a
 * mismatch here is only noticed after install: check the job name, script, timer, README and freshness alert agree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('run-data.sh knows the rates job, which publishes one file and copies it to the web VPS', () => {
  const script = read('deploy/vps/run-data.sh');
  assert.match(script, /rates\) OUT="data\/markets\/rates\.json"/);
  assert.match(script, /usage: .*\|rates\|/);
  assert.ok(fs.existsSync(new URL('../scripts/publish-home-rates.js', import.meta.url)), 'script named publish-home-<job>.js exists');
});

test('the hourly timer is persistent and does not share a minute with another hourly data job', () => {
  const timer = read('deploy/vps/blogspro-data@rates.timer');
  const minute = timer.match(/OnCalendar=\*:(\d+)\s*$/m)?.[1];
  assert.ok(minute, 'runs hourly at a fixed minute');
  assert.match(timer, /Persistent=true/);
  for (const other of ['bonds', 'charts']) {
    assert.doesNotMatch(read(`deploy/vps/blogspro-data@${other}.timer`), new RegExp(`OnCalendar=\\*:0*${Number(minute)}\\s*$`, 'm'), other);
  }
});

test('the README documents the job and its install line, and the freshness worker watches the file', () => {
  const readme = read('deploy/vps/README.md');
  assert.match(readme, /blogspro-data@rates\.timer/);
  assert.match(readme, /systemctl enable --now[^\n]*[\s\S]*blogspro-data@rates\.timer/);
  assert.match(read('workers/sentry/feed-freshness.js'), /file: "markets\/rates\.json"/);
});

test('the daily changes job is wired the same way: run-data.sh case, script, persistent daily timer, README, freshness alert', () => {
  assert.match(read('deploy/vps/run-data.sh'), /changes\) OUT="data\/markets\/changes\.json"/);
  assert.match(read('deploy/vps/run-data.sh'), /usage: .*\|changes\|/);
  assert.ok(fs.existsSync(new URL('../scripts/publish-home-changes.js', import.meta.url)));
  const timer = read('deploy/vps/blogspro-data@changes.timer');
  assert.match(timer, /OnCalendar=\*-\*-\* 02:20:00/);
  assert.match(timer, /Persistent=true/);
  const readme = read('deploy/vps/README.md');
  assert.match(readme, /blogspro-data@changes\.timer/);
  assert.match(readme, /systemctl enable --now[^\n]*[\s\S]*blogspro-data@changes\.timer/);
  assert.match(read('workers/sentry/feed-freshness.js'), /file: "markets\/changes\.json"/);
});
