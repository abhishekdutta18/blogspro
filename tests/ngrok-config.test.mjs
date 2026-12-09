// ngrok is retired (public access goes through Pangolin behind Authentik), and the repo is public:
// an ngrok authtoken committed here once was usable by anyone. These tests fail if a tracked
// ngrok config or a tracked authtoken comes back. Failures name files only, never their contents,
// so a leaked token cannot be echoed into the public CI log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const CONFIG_GLOBS = ['*.yml', '*.yaml', '*.toml'];
const NGROK_CONFIG_NAME = /(^|\/)ngrok[^/]*\.ya?ml$/i;
const AUTHTOKEN_KEY = /^\s*authtoken\s*[:=]\s*["']?\S/m;

function trackedConfigFiles() {
  const out = execFileSync('git', ['ls-files', '-z', '--', ...CONFIG_GLOBS], { cwd: REPO_ROOT });
  return out.toString('utf8').split('\0').filter(Boolean);
}

test('no ngrok config file is tracked', () => {
  const ngrokConfigs = trackedConfigFiles().filter((path) => NGROK_CONFIG_NAME.test(path));
  assert.deepEqual(ngrokConfigs, [], 'ngrok is retired; use a Pangolin resource behind Authentik');
});

test('no tracked YAML or TOML file carries an authtoken', () => {
  const offenders = trackedConfigFiles().filter((path) =>
    AUTHTOKEN_KEY.test(readFileSync(new URL(path, `file://${REPO_ROOT}`), 'utf8')));
  assert.deepEqual(offenders, [], 'authtoken keys found; keep tokens out of the public repo');
});
