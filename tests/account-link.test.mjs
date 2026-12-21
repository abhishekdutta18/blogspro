/**
 * Tests for the header's account link: the masthead swaps "Sign in" for a link to the admin
 * portal or the reader's account once /auth/me reports a live session. The response comes from
 * the network, so anything malformed must fall back to the plain "Sign in" link.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountLinkFor } from '../frontend/src/lib/accountLink.js';

test('admins get a link to the admin portal', () => {
  assert.deepEqual(accountLinkFor({ authenticated: true, user: { role: 'admin' } }), {
    href: '/admin.html?v=vps1',
    label: 'Admin',
  });
});

test('every other signed-in role gets a link to their account', () => {
  for (const role of ['reader', 'user', 'editor', undefined]) {
    assert.deepEqual(accountLinkFor({ authenticated: true, user: { role } }), {
      href: '/account.html?v=vps1',
      label: 'Account',
    });
  }
});

test('signed-out or malformed responses keep the Sign in link', () => {
  for (const me of [null, undefined, {}, { authenticated: false }, { authenticated: 'yes', user: { role: 'admin' } }, { authenticated: true }, 'admin']) {
    assert.equal(accountLinkFor(me), null);
  }
});

test('the role must match exactly, so look-alike values are not treated as admin', () => {
  for (const role of ['Admin', 'admin ', ['admin'], { toString: () => 'admin' }]) {
    assert.equal(accountLinkFor({ authenticated: true, user: { role } }).label, 'Account');
  }
});
