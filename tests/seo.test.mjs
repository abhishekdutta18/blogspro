/**
 * Search-engine fixes: the sitemap the VPS pulse writes, JSON-LD on article and home pages,
 * and the redirect from old post.html?id=<slug> addresses to /p/<slug>.html.
 * Run with: npm run test:seo
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  collectEntries,
  renderSitemap,
  parseCuratedArticles,
  toLastmod,
  isNoindex,
} from '../scripts/generate-sitemap.js';
import {
  articleStructuredData,
  siteStructuredData,
  serializeJsonLd,
  toIsoDate,
} from '../frontend/src/lib/structuredData.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = {
  name: 'BlogsPro',
  url: 'https://blogspro.in',
  description: 'Sharp analysis.',
  author: { name: 'Abhishek Dutta' },
};

/** A throwaway site folder with the given files ({ relativePath: text }). */
function makeSite(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-sitemap-'));
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}

const ARTICLES_TS = `export const curated = [
  { "slug": "rtgs-explained", "title": "RTGS", "date": "Oct 20, 2026" },
  { "slug": "gift-city-boom", "title": "GIFT City", "date": "Nov 2, 2026" },
];`;

test('parseCuratedArticles pairs each slug with its own date', () => {
  assert.deepEqual(parseCuratedArticles(ARTICLES_TS), [
    { slug: 'rtgs-explained', date: 'Oct 20, 2026' },
    { slug: 'gift-city-boom', date: 'Nov 2, 2026' },
  ]);
});

test('toLastmod accepts dates and epoch milliseconds and rejects junk', () => {
  assert.equal(toLastmod(Date.UTC(2026, 11, 13, 5)), '2026-12-13');
  assert.equal(toLastmod('2026-10-20T00:00:00Z'), '2026-10-20');
  assert.equal(toLastmod('not a date'), null);
  assert.equal(toLastmod(0), null);
});

test('sitemap lists real pages only and leaves out login, register and untitled hourly runs', () => {
  const ts = Date.UTC(2026, 11, 12, 6);
  const dir = makeSite({
    'frontend/src/data/articles.ts': ARTICLES_TS,
    'p/rtgs-explained.html': '<html>legacy copy</html>',
    'p/hourly-strategic-pulse.html': '<html>early briefing</html>',
    'p/api-post.html': '<meta name="generator" content="blogspro-ssg"><script>{"datePublished":"2026-12-01T10:00:00Z"}</script>',
    'briefings/hourly/index.json': JSON.stringify([
      { fileName: 'swarm-hourly-1.html', timestamp: ts, edition: 'morning' },
      { fileName: 'swarm-hourly-2.html', timestamp: ts },
      { fileName: 'swarm-hourly-3.html', timestamp: ts, edition: 'close' },
      { fileName: '../escape.html', timestamp: ts, edition: 'close' },
    ]),
    'briefings/hourly/swarm-hourly-1.html': 'x',
    'briefings/hourly/swarm-hourly-2.html': 'x',
    'briefings/daily/index.json': JSON.stringify([{ fileName: 'swarm-daily-9.html', timestamp: ts }]),
    'briefings/daily/swarm-daily-9.html': 'x',
    'briefings/weekly/index.json': '{ not json',
  });
  const locs = collectEntries(dir).map((e) => e.loc);
  assert.deepEqual(locs, [
    '/',
    '/about.html',
    '/briefings.html',
    '/p/rtgs-explained.html',
    '/p/gift-city-boom.html',
    '/p/api-post.html',
    '/briefings/daily/swarm-daily-9.html',
    '/briefings/hourly/swarm-hourly-1.html',
  ]);
  const entries = collectEntries(dir);
  assert.equal(entries.find((e) => e.loc === '/p/rtgs-explained.html').lastmod, '2026-10-20');
  assert.equal(entries.find((e) => e.loc === '/p/api-post.html').lastmod, '2026-12-01');
  assert.equal(entries.find((e) => e.loc === '/briefings/daily/swarm-daily-9.html').lastmod, '2026-12-12');
});

test('isNoindex reads the robots meta in either attribute order and ignores other metas', () => {
  assert.equal(isNoindex('<meta name="robots" content="noindex" />'), true);
  assert.equal(isNoindex("<meta content='noindex, follow' name='robots'>"), true);
  assert.equal(isNoindex('<meta name="robots" content="index, follow">'), false);
  assert.equal(isNoindex('<meta name="description" content="why noindex matters">'), false);
});

test('sitemap leaves out noindex pages, generated and curated alike', () => {
  const ssg = (date, extra = '') =>
    `<meta name="generator" content="blogspro-ssg">${extra}<script>{"datePublished":"${date}"}</script>`;
  const dir = makeSite({
    'frontend/src/data/articles.ts': ARTICLES_TS,
    'p/gift-city-boom.html': '<meta name="robots" content="noindex">',
    'p/api-post.html': ssg('2026-12-01T10:00:00Z'),
    'p/hidden-post.html': ssg('2026-12-02T10:00:00Z', '<meta name="robots" content="noindex, nofollow">'),
    'p/rbi-draft-guidelines-explained.html': ssg('2026-12-03T10:00:00Z'),
  });
  const locs = collectEntries(dir).map((e) => e.loc);
  assert.deepEqual(locs, [
    '/',
    '/about.html',
    '/briefings.html',
    '/p/rtgs-explained.html',
    '/p/api-post.html',
    '/p/rbi-draft-guidelines-explained.html',
  ]);
});

test('sitemap leaves out published test pages such as the verification mock', () => {
  const dir = makeSite({
    'frontend/src/data/articles.ts': ARTICLES_TS,
    'p/institutional-verification-draft.html':
      '<meta name="generator" content="blogspro-ssg"><script>{"datePublished":"2026-04-13T10:00:00Z"}</script>',
  });
  const locs = collectEntries(dir).map((e) => e.loc);
  assert.ok(!locs.includes('/p/institutional-verification-draft.html'));
  assert.ok(locs.includes('/p/rtgs-explained.html'));
});

test('sitemap refuses to build without any articles', () => {
  const dir = makeSite({ 'frontend/src/data/articles.ts': 'export const curated = [];' });
  assert.throws(() => collectEntries(dir), /No curated articles/);
});

test('renderSitemap writes absolute, escaped locations', () => {
  const xml = renderSitemap([{ loc: '/', lastmod: null }, { loc: '/p/a&b.html', lastmod: '2026-10-20' }]);
  assert.match(xml, /<loc>https:\/\/blogspro\.in\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/blogspro\.in\/p\/a&amp;b\.html<\/loc>\n {4}<lastmod>2026-10-20<\/lastmod>/);
  assert.doesNotMatch(xml, /login|register|changefreq|priority/);
});

test('the real repo yields a sitemap with every curated article', () => {
  const locs = collectEntries(repoRoot).map((e) => e.loc);
  const slugs = parseCuratedArticles(fs.readFileSync(path.join(repoRoot, 'frontend/src/data/articles.ts'), 'utf8'));
  assert.ok(slugs.length >= 20);
  for (const { slug } of slugs) assert.ok(locs.includes(`/p/${slug}.html`), slug);
  assert.ok(!locs.some((loc) => /login|register|hourly-strategic-pulse/.test(loc)));
});

test('article JSON-LD carries headline, dates, author and publisher', () => {
  const data = articleStructuredData(site, {
    slug: 'rtgs-explained',
    title: 'RTGS Explained',
    excerpt: 'How RTGS works.',
    author: 'Abhishek Dutta',
    date: 'Oct 20, 2026',
    category: 'Payments',
    tags: ['RTGS', 'Payments'],
  });
  assert.equal(data['@type'], 'Article');
  assert.equal(data.headline, 'RTGS Explained');
  assert.equal(data.url, 'https://blogspro.in/p/rtgs-explained.html');
  assert.equal(data.datePublished, '2026-10-20');
  assert.equal(data.author.name, 'Abhishek Dutta');
  assert.equal(data.publisher.name, 'BlogsPro');
  assert.equal(data.publisher.logo.url, 'https://blogspro.in/logo.svg');
  assert.equal(data.keywords, 'RTGS, Payments');
});

test('article JSON-LD leaves out a date it cannot read', () => {
  const data = articleStructuredData(site, { slug: 'x', title: 'X', excerpt: '', date: 'soon', author: '' });
  assert.equal(data.datePublished, undefined);
  assert.equal(data.author.name, 'Abhishek Dutta');
  assert.equal(toIsoDate('Nov 2, 2026'), '2026-11-02');
});

test('site JSON-LD links WebSite to Organization', () => {
  const [org, website] = siteStructuredData(site)['@graph'];
  assert.equal(org['@type'], 'Organization');
  assert.equal(website['@type'], 'WebSite');
  assert.equal(website.publisher['@id'], org['@id']);
});

test('serialized JSON-LD cannot close its script tag', () => {
  const text = serializeJsonLd({ headline: '</script><script>alert(1)</script>\u2028' });
  assert.doesNotMatch(text, /</);
  assert.doesNotMatch(text, /\u2028/);
  assert.equal(JSON.parse(text).headline, '</script><script>alert(1)</script>\u2028');
});

test('post.html redirects exactly the curated article slugs', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'post.html'), 'utf8');
  const block = /<script id="article-redirect">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(block, 'redirect script is missing');
  const moved = /var moved = \[([\s\S]*?)\];/.exec(block[1]);
  assert.ok(moved, 'redirect list is missing');
  const redirected = [...moved[1].matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]).sort();
  const curated = parseCuratedArticles(fs.readFileSync(path.join(repoRoot, 'frontend/src/data/articles.ts'), 'utf8'))
    .map((a) => a.slug)
    .sort();
  assert.deepEqual(redirected, curated);
  assert.ok(html.indexOf('id="article-redirect"') < html.indexOf('<title'), 'redirect must run before the page loads');
});
