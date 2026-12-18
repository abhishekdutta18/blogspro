import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const calls = [];
let responder;
globalThis.fetch = async (url, options = {}) => { calls.push({ url, method: options.method || 'GET' }); return responder(calls.length); };
const { api } = await import('../js/services/api.js');

const reply = (status, body) => ({
  ok: status >= 200 && status < 300, status, statusText: 'x',
  json: async () => body
});
beforeEach(() => { calls.length = 0; });

test('a 503 on a POST shows the server message and is sent once', async () => {
  responder = () => reply(503, { error: 'Dispatch is not configured on this server.' });
  await assert.rejects(api.data.swarm.dispatch({ frequency: 'daily' }), /Dispatch is not configured/);
  assert.equal(calls.length, 1);
});

test('a 429 on a POST shows the server message and is sent once', async () => {
  responder = () => reply(429, { error: 'Too many dispatches. Try again later.' });
  await assert.rejects(api.data.swarm.dispatch({ frequency: 'daily' }), /Too many dispatches/);
  assert.equal(calls.length, 1);
});

test('a 501 on a GET shows the server message without retrying', async () => {
  responder = () => reply(501, { error: 'Not on the VPS yet.' });
  await assert.rejects(api.data.get('thing', 'one'), /Not on the VPS yet/);
  assert.equal(calls.length, 1);
});

test('a GET that keeps failing with 503 retries, then shows the server message', async () => {
  responder = () => reply(503, { error: 'Service restarting.' });
  await assert.rejects(api.data.get('thing', 'one'), /Service restarting/);
  assert.equal(calls.length, 3);
});

test('a GET that recovers after one 503 returns the data', async () => {
  responder = n => (n === 1 ? reply(503, { error: 'blip' }) : reply(200, { ok: true }));
  assert.deepEqual(await api.data.get('thing', 'one'), { ok: true });
  assert.equal(calls.length, 2);
});

test('a network failure on a POST is not retried', async () => {
  responder = () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(api.data.swarm.dispatch({ frequency: 'daily' }), /Failed to fetch/);
  assert.equal(calls.length, 1);
});
