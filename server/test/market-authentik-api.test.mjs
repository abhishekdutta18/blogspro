import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

const TOKEN = 'secret-analytics-token';
const PROXY_SECRET = 'p'.repeat(40);
const OWNER = 'owner@example.com';
const ROWS = [['2026-11-26T00:00:00+05:30', 100, 110, 90, 105, 500, 0]];
const candles = () => ({ ok: true, status: 200, json: async () => ({ status: 'success', data: { candles: ROWS } }) });

const servers = [];
after(() => servers.forEach(s => s.close()));

async function start({ env = {} } = {}) {
  const calls = [];
  const fetchImpl = async url => { calls.push(new URL(url)); return candles(); };
  const config = loadConfig({
    DB_PATH: ':memory:', ADMIN_EMAILS: OWNER, UPSTOX_ANALYTICS_TOKEN: TOKEN, AUTHENTIK_PROXY_SECRET: PROXY_SECRET, ...env
  });
  const app = createApp(config, { fetchImpl, now: () => Date.parse('2026-11-27T04:00:00Z') });
  const server = createServer(app.handle);
  servers.push(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, headers = {}) => {
    const res = await fetch(base + path, { headers });
    return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
  };
  return { app, call, calls };
}

// What nginx forwards once the Authentik outpost has accepted the request.
const viaAuthentik = (groups, secret = PROXY_SECRET) => ({
  'X-Authentik-Proxy-Secret': secret, 'X-authentik-groups': groups
});
const HISTORY = '/api/market/history?symbol=TCS';

test('a request Authentik vouched for as an admin gets candles, with no app session at all', async () => {
  const { call, calls } = await start();
  const res = await call(HISTORY, viaAuthentik('staff|authentik Admins'));
  assert.equal(res.status, 200);
  assert.equal(res.cache, 'private, no-store');
  assert.equal(calls.length, 1);
});

test('an Authentik user outside the admin group is refused', async () => {
  const { call, calls } = await start();
  const res = await call(HISTORY, viaAuthentik('staff|readers'));
  assert.equal(res.status, 403);
  assert.equal(res.body.data, null);
  assert.equal(calls.length, 0);
});

test('the admin group must match a whole group name', async () => {
  const { call } = await start();
  for (const groups of ['authentik Admins extra', 'not authentik Admins', 'authentik admins', '']) {
    assert.equal((await call(HISTORY, viaAuthentik(groups))).status, 403, groups);
  }
});

test('AUTHENTIK_ADMIN_GROUP names the group that may see charts', async () => {
  const { call } = await start({ env: { AUTHENTIK_ADMIN_GROUP: 'quant-desk' } });
  assert.equal((await call(HISTORY, viaAuthentik('quant-desk'))).status, 200);
  assert.equal((await call(HISTORY, viaAuthentik('authentik Admins'))).status, 403);
});

test('admin headers without the proxy secret are not believed', async () => {
  const { call, calls } = await start();
  for (const headers of [
    { 'X-authentik-groups': 'authentik Admins' },
    viaAuthentik('authentik Admins', 'wrong'),
    viaAuthentik('authentik Admins', PROXY_SECRET.slice(0, -1))
  ]) {
    const res = await call(HISTORY, headers);
    assert.equal(res.status, 401);
    assert.equal(res.cache, 'no-store');
  }
  assert.equal(calls.length, 0);
});

test('with Authentik on, an app admin session alone opens nothing', async () => {
  const { app, call, calls } = await start();
  const { user } = app.users.upsertVerifiedUser({ email: OWNER, name: 'Owner', provider: 'google' });
  const cookie = `bp_sid=${app.sessions.create(user.id)}`;
  assert.equal((await call(HISTORY, { Cookie: cookie })).status, 401);
  assert.equal(calls.length, 0);
});

test('the access check answers 200, 401 or 403 and never asks Upstox', async () => {
  const { call, calls } = await start({ env: { UPSTOX_ANALYTICS_TOKEN: '' } });
  const ok = await call('/api/market/access', viaAuthentik('authentik Admins'));
  assert.equal(ok.status, 200);
  assert.equal(ok.cache, 'private, no-store');
  assert.deepEqual(ok.body.data, { admin: true });
  assert.equal((await call('/api/market/access', viaAuthentik('readers'))).status, 403);
  assert.equal((await call('/api/market/access')).status, 401);
  assert.equal(calls.length, 0);
});

test('quotes and search stay open without Authentik', async () => {
  const { call } = await start();
  assert.equal((await call('/api/market/search?q=tcs')).status, 200);
});

test('a proxy secret under 32 characters stops the service starting', () => {
  assert.throws(() => loadConfig({ AUTHENTIK_PROXY_SECRET: 'short' }), /AUTHENTIK_PROXY_SECRET/);
});

test('without a proxy secret the app session keeps guarding charts', async () => {
  const { call } = await start({ env: { AUTHENTIK_PROXY_SECRET: '' } });
  assert.equal((await call(HISTORY, viaAuthentik('authentik Admins'))).status, 401);
});
