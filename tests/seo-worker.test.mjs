/**
 * seo-worker.test.mjs — old post.html?id= links go to the article's /p/ page (api/seo-worker.js),
 * and the static build may replace the old Firestore shells in p/ (scripts/build-static.js).
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker, { resolvePostRequest, hydratePostHtml, articlePageExists } from '../api/seo-worker.js';
import { canOverwrite, slugify } from '../scripts/build-static.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'https://blogspro.in';
const SHELL = '<html><head><title id="pageTitle">Loading… — BlogsPro</title><meta name="description" content=""><link rel="canonical" id="canonLink" href="" /></head><body>Loading</body></html>';

/**
 * Fake network: `pages` lists the /p/ slugs the origin serves, `posts` the API documents by id.
 * Records every call so tests can check nothing unexpected was fetched.
 */
function fakeFetch({ pages = [], posts = {}, apiStatus } = {}) {
  const calls = [];
  const impl = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push({ url, method: init.method || (input.method ?? 'GET') });
    const pageMatch = /^https:\/\/blogspro\.in\/p\/([^/]+)\.html$/.exec(url);
    if (pageMatch) return new Response(null, { status: pages.includes(pageMatch[1]) ? 200 : 404 });
    const apiMatch = /\/api\/public\/data\/posts\/([^/?]+)$/.exec(url);
    if (apiMatch) {
      if (apiStatus) return new Response('error', { status: apiStatus });
      const post = posts[decodeURIComponent(apiMatch[1])];
      return post ? Response.json(post) : new Response('{"error":"not found"}', { status: 404 });
    }
    if (url.startsWith(`${ORIGIN}/post.html`)) {
      return new Response(SHELL, { status: 200, headers: { 'content-type': 'text/html', 'content-length': String(SHELL.length) } });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { impl, calls };
}

const opts = (impl) => ({ origin: ORIGIN, apiUrl: ORIGIN, fetchImpl: impl });

test('a slug id goes straight to its /p/ page without asking the API', async () => {
  const net = fakeFetch({ pages: ['rtgs-explained'] });
  const decision = await resolvePostRequest('rtgs-explained', opts(net.impl));
  assert.deepEqual(decision, { kind: 'redirect', location: `${ORIGIN}/p/rtgs-explained.html` });
  assert.equal(net.calls.some((c) => c.url.includes('/api/')), false);
});

test('a document id goes to the /p/ page named after its title', async () => {
  const net = fakeFetch({
    pages: ['rtgs-liquidity-watch'],
    posts: { abc123XYZ: { id: 'abc123XYZ', title: 'RTGS Liquidity Watch', published: true } }
  });
  const decision = await resolvePostRequest('abc123XYZ', opts(net.impl));
  assert.deepEqual(decision, { kind: 'redirect', location: `${ORIGIN}/p/rtgs-liquidity-watch.html` });
  assert.equal(slugify('RTGS Liquidity Watch', 'abc123XYZ'), 'rtgs-liquidity-watch', 'same rule as build-static.js');
});

test('a post without a /p/ page yet keeps the old hydrated post.html', async () => {
  const post = { id: 'newPost1', title: 'Fresh Note', published: true };
  const net = fakeFetch({ posts: { newPost1: post } });
  assert.deepEqual(await resolvePostRequest('newPost1', opts(net.impl)), { kind: 'hydrate', post });
});

test('an id the API does not know is reported gone', async () => {
  const net = fakeFetch();
  assert.deepEqual(await resolvePostRequest('e8TQk0vOVwHFqJwWI8C1', opts(net.impl)), { kind: 'gone' });
});

test('an unpublished post is reported gone', async () => {
  const net = fakeFetch({ posts: { draft1: { title: 'Draft', published: false } } });
  assert.deepEqual(await resolvePostRequest('draft1', opts(net.impl)), { kind: 'gone' });
});

test('API errors and odd ids leave the page alone', async () => {
  assert.deepEqual(await resolvePostRequest('abc', opts(fakeFetch({ apiStatus: 503 }).impl)), { kind: 'passthrough' });
  const net = fakeFetch();
  for (const id of ['../admin', 'a/b', 'x'.repeat(129), '']) {
    assert.deepEqual(await resolvePostRequest(id, opts(net.impl)), { kind: 'passthrough' }, id);
  }
  assert.equal(net.calls.length, 0, 'unsafe ids never reach the network');
  const down = async () => { throw new Error('offline'); };
  assert.deepEqual(await resolvePostRequest('abc', opts(down)), { kind: 'passthrough' });
});

test('only a 200 counts as an existing article page', async () => {
  const status = (code) => async () => new Response(null, { status: code });
  assert.equal(await articlePageExists(ORIGIN, 'rtgs-explained', status(200)), true);
  assert.equal(await articlePageExists(ORIGIN, 'rtgs-explained', status(301)), false);
  assert.equal(await articlePageExists(ORIGIN, 'rtgs-explained', status(404)), false);
  assert.equal(await articlePageExists(ORIGIN, 'Not-A-Slug', status(200)), false);
});

test('hydration escapes the title and inserts it literally', () => {
  const html = hydratePostHtml(SHELL, { title: 'Rates $& "Risk" <b>', excerpt: 'Short' }, `${ORIGIN}/post.html?id=x`);
  assert.match(html, /<title>Rates \$&amp; &quot;Risk&quot; &lt;b&gt; — BlogsPro<\/title>/);
  assert.match(html, /<meta name="description" content="Short">/);
  assert.match(html, /og:title" content="Rates \$&amp;/);
});

// The fetch handler, end to end, with the network faked through globalThis.fetch.
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const ctx = { waitUntil() {} };

test('handler answers 301 to the /p/ page', async () => {
  globalThis.fetch = fakeFetch({ pages: ['rtgs-explained'] }).impl;
  const res = await worker.fetch(new Request(`${ORIGIN}/post.html?id=rtgs-explained`), {}, ctx);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), `${ORIGIN}/p/rtgs-explained.html`);
});

test('handler answers 404 + noindex for an unknown post', async () => {
  globalThis.fetch = fakeFetch().impl;
  const res = await worker.fetch(new Request(`${ORIGIN}/post.html?id=e8TQk0vOVwHFqJwWI8C1`), {}, ctx);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('x-robots-tag'), 'noindex');
});

test('handler hydrates a post with no /p/ page and drops the stale length', async () => {
  globalThis.fetch = fakeFetch({ posts: { newPost1: { title: 'Fresh Note', published: true } } }).impl;
  const res = await worker.fetch(new Request(`${ORIGIN}/post.html?id=newPost1`), {}, ctx);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-length'), null);
  assert.match(await res.text(), /<title>Fresh Note — BlogsPro<\/title>/);
});

test('handler passes other paths straight through', async () => {
  const net = fakeFetch({ pages: ['rtgs-explained'] });
  globalThis.fetch = net.impl;
  const res = await worker.fetch(new Request(`${ORIGIN}/p/rtgs-explained.html`), {}, ctx);
  assert.equal(res.status, 200);
  assert.equal(net.calls.length, 1);
});

test('the static build may replace the old Firestore shells, never Astro pages', () => {
  const legacy = fs.readdirSync(path.join(repoRoot, 'p')).filter((f) => f.endsWith('.html'));
  assert.ok(legacy.length > 0);
  for (const file of legacy) {
    assert.equal(canOverwrite(fs.readFileSync(path.join(repoRoot, 'p', file), 'utf8')), true, file);
  }
  const astroPage = '<html><head><link rel="canonical" href="https://blogspro.in/p/rtgs-explained.html"></head><body><article>Text</article></body></html>';
  assert.equal(canOverwrite(astroPage), false);
  assert.equal(canOverwrite('<meta name="generator" content="blogspro-ssg">'), true);
  assert.equal(canOverwrite(null), true);
});

test('the worker bundle imports only relative, Worker-safe modules', () => {
  // Cloudflare refuses an upload that pulls in node: built-ins without nodejs_compat
  // (deploy-seo.yml failed on node:path from April 2026), so walk every relative import.
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const [, spec] of source.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)) {
      assert.ok(spec.startsWith('.'), `${path.relative(repoRoot, file)} imports "${spec}"`);
      visit(path.resolve(path.dirname(file), spec));
    }
  };
  visit(path.join(repoRoot, 'api/seo-worker.js'));
  assert.ok(seen.size >= 2);
});

test('the worker is routed to post.html on blogspro.in', () => {
  const toml = fs.readFileSync(path.join(repoRoot, 'wrangler-seo.toml'), 'utf8');
  assert.match(toml, /pattern\s*=\s*"blogspro\.in\/post\.html\*"/);
  assert.match(toml, /zone_name\s*=\s*"blogspro\.in"/);
});
