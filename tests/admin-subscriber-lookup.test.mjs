import test from 'node:test';
import assert from 'node:assert/strict';
import { isSubscribed } from '../js/subscriber-lookup.js';

const notFound = async () => { throw new Error('Not found'); };

test('finds an address that the capped list leaves out', async () => {
  const data = { get: async () => ({ email: 'old@example.com', status: 'unsubscribed' }), getAll: async () => [] };
  assert.equal(await isSubscribed(data, 'old@example.com'), true);
});

test('finds an address stored under another record id', async () => {
  const data = { get: notFound, getAll: async () => [{ id: 'x1', email: 'Legacy@Example.com' }] };
  assert.equal(await isSubscribed(data, 'legacy@example.com'), true);
});

test('reports a new address as not subscribed', async () => {
  const data = { get: notFound, getAll: async () => [] };
  assert.equal(await isSubscribed(data, 'new@example.com'), false);
});

test('passes on a lookup error other than not found', async () => {
  const data = { get: async () => { throw new Error('Forbidden'); }, getAll: async () => [] };
  await assert.rejects(isSubscribed(data, 'new@example.com'), /Forbidden/);
});
