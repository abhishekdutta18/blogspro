import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

const PROXY_SECRET = 'p'.repeat(40);
const LOGIN = '/auth/login/authentik';
const EMAIL = 'quant@example.com';

const servers = [];
after(() => servers.forEach(s => s.close()));

async function start({ env = {} } = {}) {
  const app = createApp(loadConfig({ DB_PATH: ':memory:', AUTHENTIK_PROXY_SECRET: PROXY_SECRET, ...env }));
  const server = createServer(app.handle);
  servers.push(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, headers = {}) => {
    const res = await fetch(base + path, { headers, redirect: 'manual' });
    const cookie = res.headers.getSetCookie().find(c => c.startsWith('bp_sid='))?.split(';')[0] ?? null;
    return { status: res.status, location: res.headers.get('location'), cookie };
  };
  return { app, call };
}

// What nginx forwards once the Authentik outpost has accepted the request.
const viaAuthentik = ({ groups = 'authentik Admins', email = EMAIL, secret = PROXY_SECRET } = {}) => ({
  'X-Authentik-Proxy-Secret': secret, 'X-authentik-groups': groups,
  'X-authentik-email': email, 'X-authentik-name': 'Quant'
});

test('an Authentik admin gets a site session as admin and lands on the charts', async () => {
  const { app, call } = await start();
  const res = await call(LOGIN, viaAuthentik({ email: 'Quant@Example.com' }));
  assert.equal(res.status, 303);
  assert.equal(res.location, '/stock.html');
  assert.equal(app.users.findByEmail(EMAIL).role, 'admin');
  assert.equal((await call('/api/market/access', { Cookie: res.cookie })).status, 200);
});

test('someone outside the admin group gets no session and no account', async () => {
  const { app, call } = await start();
  const res = await call(LOGIN, viaAuthentik({ groups: 'readers' }));
  assert.equal(res.location, '/login.html?error=oauth&reason=forbidden');
  assert.equal(res.cookie, null);
  assert.equal(app.users.findByEmail(EMAIL), null);
});

test('forged headers without the proxy secret sign nobody in', async () => {
  const { app, call } = await start();
  for (const headers of [viaAuthentik({ secret: 'guess' }), { 'X-authentik-groups': 'authentik Admins', 'X-authentik-email': EMAIL }]) {
    const res = await call(LOGIN, headers);
    assert.equal(res.location, '/login.html?error=oauth&reason=unavailable');
    assert.equal(res.cookie, null);
  }
  assert.equal(app.users.findByEmail(EMAIL), null);
});

test('without a proxy secret the route is off', async () => {
  const { call } = await start({ env: { AUTHENTIK_PROXY_SECRET: '' } });
  const res = await call(LOGIN, viaAuthentik());
  assert.equal(res.location, '/login.html?error=oauth&reason=unavailable');
  assert.equal(res.cookie, null);
});

test('an admin with no usable email is turned away', async () => {
  const { call } = await start();
  const res = await call(LOGIN, viaAuthentik({ email: 'not-an-address' }));
  assert.equal(res.location, '/login.html?error=oauth&reason=no_email');
  assert.equal(res.cookie, null);
});

test('an unproven password sign-up with that address loses its password and sessions', async () => {
  const { app, call } = await start();
  const squatter = app.users.createPasswordUser({ email: EMAIL, name: 'Someone', passwordHash: 'x' });
  const old = `bp_sid=${app.sessions.create(squatter.id)}`;
  await call(LOGIN, viaAuthentik());
  assert.equal(app.users.findByEmail(EMAIL).password_hash, null);
  assert.equal((await call('/api/market/access', { Cookie: old })).status, 401);
});

test('chart routes take the site session, not Authentik headers', async () => {
  const { call } = await start();
  assert.equal((await call('/api/market/access', viaAuthentik())).status, 401);
});

test('a proxy secret under 32 characters stops the service starting', () => {
  assert.throws(() => loadConfig({ AUTHENTIK_PROXY_SECRET: 'short' }), /AUTHENTIK_PROXY_SECRET/);
});

test('sign-in returns to an allowed page and ignores any other destination', async () => {
  const { call } = await start();
  assert.equal((await call(`${LOGIN}?next=/admin.html`, viaAuthentik())).location, '/admin.html');
  for (const next of ['https://evil.example/', '//evil.example', '/post.html', '']) {
    assert.equal((await call(`${LOGIN}?next=${encodeURIComponent(next)}`, viaAuthentik())).location, '/stock.html');
  }
});
