/**
 * Deploy wiring for the extended markets job. The units and run-data.sh are installed on the VPS by hand,
 * so a mismatch here is only noticed after install: check the job name, script, timer and README agree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('run-data.sh knows the markets-extended job and copies its directory to the web VPS', () => {
  const script = read('deploy/vps/run-data.sh');
  assert.match(script, /markets-extended\)\s+OUT="data\/markets"/, 'case sets the output directory');
  assert.match(script, /usage: .*markets-extended/, 'usage line lists it');
  assert.ok(fs.existsSync(new URL('../scripts/publish-home-markets-extended.js', import.meta.url)), 'script named publish-home-<job>.js exists');
});

test('the 15-minute timer exists, is persistent, and does not share a minute with another data job', () => {
  const timer = read('deploy/vps/blogspro-data@markets-extended.timer');
  const minute = timer.match(/OnCalendar=\*:(\d+)\/15/)?.[1];
  assert.ok(minute, 'runs every 15 minutes');
  assert.match(timer, /Persistent=true/);
  for (const other of ['wickline', 'stocks', 'intraday', 'movers']) {
    assert.doesNotMatch(read(`deploy/vps/blogspro-data@${other}.timer`), new RegExp(`OnCalendar=\\*:0*${Number(minute)}/15`), other);
  }
});

test('the README documents the job and the exact install command', () => {
  const readme = read('deploy/vps/README.md');
  assert.match(readme, /blogspro-data@markets-extended\.timer/);
  assert.match(readme, /systemctl enable --now[^\n]*[\s\S]*blogspro-data@markets-extended\.timer/);
});
