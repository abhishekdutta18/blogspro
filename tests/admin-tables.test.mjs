/**
 * Tests for the admin tables: stored values are rendered as data (never as script), row buttons act
 * through one delegated listener, record ids stay one URL segment, and the CSV export is inert in a
 * spreadsheet. Run: node --test tests/admin-tables.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subscriberRowsHtml, subscribersCsv } from '../js/subscribers-view.js';
import { postRowsHtml } from '../js/posts-view.js';
import { bindRowActions } from '../js/row-actions.js';
import { api } from '../js/services/api.js';

// The API client reads browser storage; Node's own global is absent or unusable depending on version.
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, removeItem() {} } });

const HOSTILE = `o'brien');alert(1);//"><img src=x onerror=alert(2)>@example.com`;

const unescapeHtml = (value) => value
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const attributeValues = (html, name) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => unescapeHtml(m[1]));
const tagNames = (html) => new Set([...html.matchAll(/<([a-z0-9]+)/gi)].map((m) => m[1]));

test('subscriber rows carry the id as escaped data, with no inline script', () => {
  const html = subscriberRowsHtml([{ id: HOSTILE, email: HOSTILE }]);
  assert.doesNotMatch(html, /\son\w+="/i);
  assert.deepEqual([...tagNames(html)].sort(), ['button', 'strong', 'td', 'tr']);
  assert.deepEqual(attributeValues(html, 'data-id'), [HOSTILE]);
  assert.deepEqual(attributeValues(html, 'data-action'), ['remove']);
});

test('post rows carry ids as data and escape every stored field', () => {
  const html = postRowsHtml([{ id: HOSTILE, title: HOSTILE, category: HOSTILE, authorName: HOSTILE, stage: HOSTILE, views: HOSTILE, published: true }]);
  assert.doesNotMatch(html.replace(/>[^<]*</g, '><'), /\son\w+="/i);
  assert.deepEqual([...tagNames(html)].sort(), ['button', 'span', 'strong', 'td', 'tr']);
  assert.deepEqual(attributeValues(html, 'data-action'), ['edit', 'toggle', 'archive', 'delete']);
  assert.deepEqual(attributeValues(html, 'data-id'), Array(4).fill(HOSTILE));
  assert.deepEqual(attributeValues(html, 'data-published'), ['true']);
});

test('an archived post has no archive button', () => {
  const html = postRowsHtml([{ id: 'p1', stage: 'archived' }]);
  assert.deepEqual(attributeValues(html, 'data-action'), ['edit', 'toggle', 'delete']);
});

/** Minimal delegation target: records listeners and answers contains(). */
function fakeContainer() {
  const listeners = [];
  const children = new Set();
  return {
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    contains: (node) => children.has(node),
    button(dataset) {
      const node = { dataset };
      children.add(node);
      return node;
    },
    click: (node) => listeners.forEach(({ fn }) => fn({ target: { closest: () => node } })),
    listeners
  };
}

test('one delegated listener passes the exact id to the matching action', () => {
  const container = fakeContainer();
  const calls = [];
  bindRowActions(container, { remove: (id) => calls.push(['stale', id]) });
  bindRowActions(container, { remove: (id) => calls.push(['remove', id]) });
  container.click(container.button({ action: 'remove', id: "o'brien@example.com" }));
  assert.equal(container.listeners.length, 1);
  assert.deepEqual(calls, [['remove', "o'brien@example.com"]]);
});

test('clicks outside a known row button do nothing', () => {
  const container = fakeContainer();
  const calls = [];
  bindRowActions(container, { remove: (id) => calls.push(id) });
  container.click(null);
  container.click(container.button({ action: 'toString', id: 'a' }));
  container.click({ dataset: { action: 'remove', id: 'outside' } });
  assert.deepEqual(calls, []);
});

test('CSV cells are quoted and formulas are neutralised', () => {
  const emails = ['=cmd|calc@x.co', '+1@x.co', '-2@x.co', '@sum@x.co', 'a,=1+1@x.co', 'q"uote@x.co', "o'brien@x.co"];
  const lines = subscribersCsv(emails.map((email) => ({ email }))).split('\n');
  assert.deepEqual(lines, [
    'Email,Date',
    `"'=cmd|calc@x.co",""`,
    `"'+1@x.co",""`,
    `"'-2@x.co",""`,
    `"'@sum@x.co",""`,
    '"a,=1+1@x.co",""',
    '"q""uote@x.co",""',
    `"o'brien@x.co",""`
  ]);
});

/** Run one API call against a stubbed fetch and return the path it requested. */
async function requestedPath(call) {
  const realFetch = globalThis.fetch;
  let url;
  globalThis.fetch = async (target) => {
    url = String(target);
    return { ok: true, status: 204 };
  };
  try {
    await call();
  } finally {
    globalThis.fetch = realFetch;
  }
  return new URL(url, 'https://site.test').pathname;
}

test('an id with path characters stays one segment of its own collection', async () => {
  const id = 'x@y.z/../../users/42?a#b%';
  const expected = `/api/data/subscribers/${encodeURIComponent(id)}`;
  assert.equal(await requestedPath(() => api.data.delete('subscribers', id)), expected);
  assert.equal(await requestedPath(() => api.data.get('subscribers', id)), expected);
  assert.equal(await requestedPath(() => api.data.update('subscribers', id, {})), expected);
  assert.equal(await requestedPath(() => api.data.subscribers.get(id)), expected);
  assert.equal(await requestedPath(() => api.data.subscribers.save(id, {})), expected);
});

test('a dot segment is refused as an id', async () => {
  for (const id of ['.', '..']) {
    await assert.rejects(async () => api.data.delete('posts', id), /Invalid id/);
  }
});
