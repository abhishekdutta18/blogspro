import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../deploy/vps/dispatch-pulse.sh', import.meta.url));

/** Runs the forced command with a stand-in `sudo` that records what it was asked to run. */
function run(original) {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-'));
  const log = join(dir, 'sudo.log');
  // printf, not echo: dash (CI) treats a leading -n as an echo flag and drops it.
  writeFileSync(join(dir, 'sudo'), `#!/bin/sh\nprintf '%s\\n' "$*" > "${log}"\n`);
  chmodSync(join(dir, 'sudo'), 0o755);
  const env = { PATH: `${dir}:/usr/bin:/bin` };
  if (original !== undefined) env.SSH_ORIGINAL_COMMAND = original;
  const result = spawnSync('bash', [SCRIPT], { env, encoding: 'utf8' });
  return { status: result.status, stderr: result.stderr, sudo: existsSync(log) ? readFileSync(log, 'utf8').trim() : null };
}

for (const freq of ['hourly', 'daily', 'weekly']) {
  test(`${freq} queues exactly that pulse unit`, () => {
    const res = run(freq);
    assert.equal(res.status, 0);
    assert.equal(res.sudo, `-n /usr/bin/systemctl start --no-block blogspro-pulse@${freq}.service`);
  });
}

test('anything else is refused and never reaches sudo', () => {
  for (const word of ['pages', 'daily; reboot', 'daily weekly', '../daily', '$(id)', '', undefined]) {
    const res = run(word);
    assert.equal(res.status, 64, String(word));
    assert.equal(res.sudo, null, String(word));
  }
});

test('the sudo rule names the same three units the script accepts', () => {
  const rule = readFileSync(new URL('../deploy/vps/blogspro-pulse-dispatch.sudoers', import.meta.url), 'utf8');
  const units = [...rule.matchAll(/blogspro-pulse@(\w+)\.service/g)].map(m => m[1]);
  assert.deepEqual(units, ['hourly', 'daily', 'weekly']);
});
