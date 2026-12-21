import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { createPulseStarter, PULSE_FREQUENCIES } from '../src/pulse.js';

const ORIGIN = 'http://localhost:4321';
const ADMIN = 'boss@example.com';
const DAY_MS = 86_400_000;
const started = [];
let failNext = null;
let base;
let server;
let app;

const fakeGoogle = async (url, init) => {
  const email = new URLSearchParams(init.body.toString()).get('code');
  const claims = { iss: 'https://accounts.google.com', aud: 'gid', sub: `sub-${email}`, email, email_verified: true, exp: 9999999999 };
  return { ok: true, status: 200, json: async () => ({ id_token: `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s` }) };
};

const startPulse = async frequency => {
  if (failNext) { const err = failNext; failNext = null; throw err; }
  started.push(frequency);
};

before(async () => {
  const config = loadConfig({
    DB_PATH: ':memory:', SITE_ORIGIN: ORIGIN, INSECURE_COOKIES: '1', ADMIN_EMAILS: ADMIN,
    GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret'
  });
  app = createApp(config, { fetchImpl: fakeGoogle, startPulse });
  server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client() {
  const jar = new Map();
  return {
    async call(method, path, body) {
      const headers = { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), Origin: ORIGIN };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
      (res.headers.getSetCookie?.() || []).forEach(c => { const [n, v] = c.split(';')[0].split('='); jar.set(n, v); });
      const text = await res.text();
      return { status: res.status, location: res.headers.get('location'), body: text ? JSON.parse(text) : null };
    }
  };
}

async function signIn(email) {
  const browser = client();
  const start = await browser.call('GET', '/auth/login/google');
  const state = new URL(start.location).searchParams.get('state');
  await browser.call('GET', `/auth/callback/google?code=${encodeURIComponent(email)}&state=${state}`);
  return browser;
}

const dispatch = (browser, body) => browser.call('POST', '/api/data/swarm/dispatch', body);

test('dispatch starts the pulse for an admin and names the frequency', async () => {
  const admin = await signIn(ADMIN);
  const res = await dispatch(admin, { frequency: 'daily' });
  assert.equal(res.status, 200);
  assert.deepEqual({ started: res.body.started, frequency: res.body.frequency }, { started: true, frequency: 'daily' });
  assert.deepEqual(started.slice(-1), ['daily']);
});

test('dispatch refuses anyone who is not signed in or not an admin', async () => {
  const before = started.length;
  assert.equal((await dispatch(client(), { frequency: 'daily' })).status, 401);
  const editor = await signIn('writer@example.com');
  assert.equal((await dispatch(editor, { frequency: 'daily' })).status, 403);
  assert.equal(started.length, before);
});

test('dispatch accepts only the known frequencies', async () => {
  const admin = await signIn(ADMIN);
  const before = started.length;
  for (const frequency of ['manual', 'daily; reboot', '-oProxyCommand=x', '', 5, undefined]) {
    assert.equal((await dispatch(admin, { frequency })).status, 400, String(frequency));
  }
  assert.equal(started.length, before);
});

test('a failed start reports a gateway error without exposing the cause', async () => {
  const admin = await signIn(ADMIN);
  failNext = new Error('ssh: Permission denied (publickey) for ubuntu@10.0.0.9');
  const res = await dispatch(admin, { frequency: 'hourly' });
  assert.equal(res.status, 502);
  assert.doesNotMatch(JSON.stringify(res.body), /10\.0\.0\.9|publickey/);
});

test('dispatch answers 503 when no pulse host is configured', async () => {
  const bare = createApp(loadConfig({ DB_PATH: ':memory:', SITE_ORIGIN: ORIGIN, INSECURE_COOKIES: '1', ADMIN_EMAILS: ADMIN, GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret' }), { fetchImpl: fakeGoogle });
  const srv = createServer(bare.handle);
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const prior = base;
  base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const res = await dispatch(await signIn(ADMIN), { frequency: 'daily' });
    assert.equal(res.status, 503);
    assert.match(res.body.error, /not configured/i);
  } finally { base = prior; srv.close(); }
});

test('dispatch is limited to a handful of runs an hour', async () => {
  const admin = await signIn('busy@example.com');
  app.users.update(app.users.findByEmail('busy@example.com').id, { role: 'admin' });
  const statuses = [];
  for (let i = 0; i < 8; i++) statuses.push((await dispatch(admin, { frequency: 'hourly' })).status);
  assert.ok(statuses.includes(429));
  assert.equal(statuses[0], 200);
});

test('telemetry returns the history oldest first, the latest event and whether a run is active', async () => {
  const admin = await signIn(ADMIN);
  const now = Date.now();
  app.documents.create('telemetry_logs', { event: 'BRIEFING_START', status: 'processing', frequency: 'hourly', message: 'begin', timestamp: new Date(now - 120_000).toISOString() });
  app.documents.create('telemetry_logs', { event: 'RESEARCH', status: 'processing', frequency: 'hourly', message: 'reading', timestamp: new Date(now - 60_000).toISOString() });
  const res = await admin.call('POST', '/api/data/swarm/telemetry', {});
  assert.equal(res.status, 200);
  const stages = res.body.history.map(h => h.stage);
  assert.ok(stages.indexOf('BRIEFING_START') < stages.indexOf('RESEARCH'));
  assert.equal(res.body.latest.stage, 'RESEARCH');
  assert.equal(res.body.active, true);
  app.documents.create('telemetry_logs', { event: 'BRIEFING_COMPLETE', status: 'success', frequency: 'hourly', message: 'done', timestamp: new Date(now).toISOString() });
  assert.equal((await admin.call('POST', '/api/data/swarm/telemetry', {})).body.active, false);
});

test('archive moves records older than 90 days and leaves recent ones', async () => {
  const admin = await signIn(ADMIN);
  const old = new Date(Date.now() - 100 * DAY_MS).toISOString();
  const recent = new Date(Date.now() - 10 * DAY_MS).toISOString();
  app.documents.create('telemetry_logs', { event: 'OLD', timestamp: old }, 'old-1');
  app.documents.create('ai_reinforcement_ledger', { event: 'OLD', timestamp: old }, 'old-2');
  app.documents.create('telemetry_logs', { event: 'RECENT', timestamp: recent }, 'new-1');
  const res = await admin.call('POST', '/api/data/swarm/archive', {});
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.moved, 2);
  assert.equal(app.documents.get('telemetry_logs', 'old-1'), null);
  assert.equal(app.documents.get('telemetry_logs_archive', 'old-1').event, 'OLD');
  assert.equal(app.documents.get('ai_reinforcement_ledger_archive', 'old-2').event, 'OLD');
  assert.ok(app.documents.get('telemetry_logs', 'new-1'));
  assert.equal((await admin.call('POST', '/api/data/swarm/archive', {})).body.moved, 0);
});

test('the ssh starter passes only a known frequency, with strict host checking', async () => {
  const calls = [];
  const execFileImpl = (file, args, options, done) => { calls.push({ file, args, options }); done(null, '', ''); };
  const start = createPulseStarter({ host: 'ubuntu@10.0.0.9', keyPath: '/etc/k', knownHostsPath: '/etc/kh' }, { execFileImpl });
  await start('weekly');
  const { file, args, options } = calls[0];
  assert.equal(file, 'ssh');
  assert.equal(args.at(-1), 'weekly');
  assert.equal(args.at(-2), 'ubuntu@10.0.0.9');
  for (const opt of ['BatchMode=yes', 'StrictHostKeyChecking=yes', 'UserKnownHostsFile=/etc/kh', 'IdentitiesOnly=yes']) assert.ok(args.includes(opt), opt);
  assert.ok(args.includes('/etc/k'));
  assert.deepEqual(args.slice(0, 2), ['-F', '/dev/null']);
  assert.ok(options.timeout > 0);
  await assert.rejects(start('daily; reboot'), /frequency/i);
  assert.equal(calls.length, 1);
  assert.deepEqual([...PULSE_FREQUENCIES], ['hourly', 'daily', 'weekly']);
});

test('pulse settings need all three values and a plain user@host', () => {
  assert.equal(loadConfig({}).pulse, null);
  assert.equal(loadConfig({ PULSE_SSH_HOST: 'ubuntu@10.0.0.9', PULSE_SSH_KEY: '/k' }).pulse, null);
  const ok = loadConfig({ PULSE_SSH_HOST: 'ubuntu@10.0.0.9', PULSE_SSH_KEY: '/k', PULSE_SSH_KNOWN_HOSTS: '/kh' }).pulse;
  assert.deepEqual({ ...ok }, { host: 'ubuntu@10.0.0.9', keyPath: '/k', knownHostsPath: '/kh' });
  assert.throws(() => loadConfig({ PULSE_SSH_HOST: '-oProxyCommand=x', PULSE_SSH_KEY: '/k', PULSE_SSH_KNOWN_HOSTS: '/kh' }), /PULSE_SSH_HOST/);
});
