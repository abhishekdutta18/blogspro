import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const RELAY = path.resolve('deploy/vps/relay-to-web.sh');
const DEPLOY_API = path.resolve('deploy/vps/deploy-api.sh');

function sandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), 'deploy-vps-'));
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  const shim = (name, body) => { const file = path.join(bin, name); writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`); chmodSync(file, 0o755); };
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  return { dir, shim, env };
}

const run = (script, args, options) => spawnSync('bash', [script, ...args], { encoding: 'utf8', ...options });

test('relay-to-web copies the named paths with the credential and server-owned exclusions', () => {
  const { dir, shim, env } = sandbox();
  const webRoot = path.join(dir, 'www');
  mkdirSync(path.join(webRoot, 'js'), { recursive: true });
  writeFileSync(path.join(webRoot, 'version.json'), '{}');
  shim('rsync', `printf '%s\\n' "$@" > "${dir}/rsync.args"`);

  const result = run(RELAY, ['version.json', 'js'], { env: { ...env, WEB_ROOT: webRoot, WEB_VPS: 'ubuntu@10.0.0.159' } });

  assert.equal(result.status, 0, result.stderr);
  const args = readFileSync(path.join(dir, 'rsync.args'), 'utf8').trim().split('\n');
  assert.equal(args[0], '-azR');
  for (const excluded of ['.env', '.env.*', '*.pem', '*.key', '*adminsdk*.json', '*service-account*.json', 'sitemap.xml', 'robots.txt']) {
    assert.ok(args.includes(`--exclude=${excluded}`), `missing exclude ${excluded}`);
  }
  assert.deepEqual(args.slice(-4), ['--', 'version.json', 'js', `ubuntu@10.0.0.159:${webRoot}/`]);
});

test('relay-to-web refuses option-like, escaping and shell-laden paths without running rsync', () => {
  const { dir, shim, env } = sandbox();
  const webRoot = path.join(dir, 'www');
  mkdirSync(webRoot);
  shim('rsync', `touch "${dir}/rsync.ran"`);
  for (const bad of ['--delete', '../etc', 'js/../../etc', 'a b', 'x;rm', '$(id)', '/etc/passwd']) {
    const result = run(RELAY, [bad], { env: { ...env, WEB_ROOT: webRoot } });
    assert.equal(result.status, 64, `${bad} should be refused`);
  }
  assert.equal(existsSync(path.join(dir, 'rsync.ran')), false);
});

test('relay-to-web fails when a path was never synced to the pulse host, and when rsync fails', () => {
  const { dir, shim, env } = sandbox();
  const webRoot = path.join(dir, 'www');
  mkdirSync(webRoot);
  shim('rsync', 'exit 23');
  const missing = run(RELAY, ['js'], { env: { ...env, WEB_ROOT: webRoot } });
  assert.equal(missing.status, 66);
  assert.match(missing.stderr, /missing in/);

  mkdirSync(path.join(webRoot, 'js'));
  const failed = run(RELAY, ['js'], { env: { ...env, WEB_ROOT: webRoot } });
  assert.equal(failed.status, 23);
  assert.equal(run(RELAY, [], { env }).status, 64);
});

function apiSandbox({ healthy }) {
  const box = sandbox();
  const appDir = path.join(box.dir, 'opt', 'blogspro-api');
  mkdirSync(appDir, { recursive: true });
  writeFileSync(path.join(appDir, 'index.js'), '// old');
  writeFileSync(path.join(appDir, 'REVISION'), 'old-release');
  const envFile = path.join(box.dir, 'api.env');
  writeFileSync(envFile, 'SECRET_THING=do-not-print\nPORT=9911\n');
  box.shim('systemctl', `echo "$@" >> "${box.dir}/systemctl.log"`);
  // The new release is healthy only when the test says so; the old one (restored by a rollback) always is.
  box.shim('curl', `echo "$@" >> "${box.dir}/curl.log"
if grep -q old-release "${appDir}/REVISION"; then echo '{"ok":true}'; elif [ "${healthy}" = yes ]; then echo '{"ok":true}'; else exit 22; fi`);
  const tarball = path.join(box.dir, 'release.tgz');
  const stage = path.join(box.dir, 'stage');
  mkdirSync(stage);
  writeFileSync(path.join(stage, 'index.js'), '// new');
  writeFileSync(path.join(stage, 'package.json'), '{}');
  writeFileSync(path.join(stage, 'REVISION'), 'new-release');
  spawnSync('tar', ['-czf', tarball, '-C', stage, '.']);
  const env = { ...box.env, APP_DIR: appDir, ENV_FILE: envFile, HEALTH_ATTEMPTS: '2', HEALTH_WAIT: '0' };
  return { ...box, appDir, tarball, env };
}

const deploy = (box, input) => spawnSync('bash', [DEPLOY_API], { encoding: 'utf8', env: box.env, input: input ?? readFileSync(box.tarball) });

test('deploy-api installs the tarball, restarts the service and checks health on the configured port', () => {
  const box = apiSandbox({ healthy: 'yes' });
  const result = deploy(box);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(path.join(box.appDir, 'REVISION'), 'utf8'), 'new-release');
  assert.match(readFileSync(path.join(box.dir, 'systemctl.log'), 'utf8'), /restart blogspro-api/);
  assert.match(readFileSync(path.join(box.dir, 'curl.log'), 'utf8'), /http:\/\/127\.0\.0\.1:9911\/api\/health/);
  assert.doesNotMatch(result.stdout + result.stderr, /do-not-print/);
  assert.ok(existsSync(`${box.appDir}.prev`), 'previous release kept for rollback');
});

test('deploy-api rolls back and fails when the new release is unhealthy', () => {
  const box = apiSandbox({ healthy: 'no' });
  const result = deploy(box);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /rolling back/);
  assert.equal(readFileSync(path.join(box.appDir, 'REVISION'), 'utf8'), 'old-release');
  assert.equal(readFileSync(path.join(`${box.appDir}.failed`, 'REVISION'), 'utf8'), 'new-release');
  const restarts = readFileSync(path.join(box.dir, 'systemctl.log'), 'utf8').split('\n').filter((l) => l.startsWith('restart'));
  assert.equal(restarts.length, 2);
});

test('deploy-api rejects a tarball that is not a server build and leaves the running release alone', () => {
  const box = apiSandbox({ healthy: 'yes' });
  const bad = spawnSync('bash', ['-c', `cd "${box.dir}" && mkdir -p junk && echo x > junk/a && tar -czf - -C junk .`], { encoding: 'buffer' }).stdout;
  const result = deploy(box, bad);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /not a server\/ build/);
  assert.equal(readFileSync(path.join(box.appDir, 'REVISION'), 'utf8'), 'old-release');
  assert.equal(existsSync(path.join(box.dir, 'systemctl.log')), false);
});
