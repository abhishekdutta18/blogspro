import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  ANALYTICS_MARKER, CLARITY_PROJECT_ID, GA_MEASUREMENT_ID, GTM_CONTAINER_ID, SITE_ANALYTICS_VERSION, injectAnalytics
} from '../scripts/lib/analytics-tags.js';
import { backfillAnalytics } from '../scripts/backfill-analytics.mjs';

const PAGE = '<!DOCTYPE html><html><head><title>Briefing</title></head><body><p>Body</p></body></html>';
const count = (text, needle) => text.split(needle).length - 1;

test('injectAnalytics adds GA, Tag Manager and Clarity inside <head>', () => {
  const html = injectAnalytics(PAGE);
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.includes(`gtag/js?id=${GA_MEASUREMENT_ID}`));
  assert.ok(head.includes(`gtag('config', '${GA_MEASUREMENT_ID}')`));
  assert.ok(head.includes('https://www.clarity.ms/tag/'));
  assert.ok(head.includes(`'${CLARITY_PROJECT_ID}'`));
  assert.ok(head.includes('googletagmanager.com/gtm.js?id='));
  assert.ok(head.includes(`'${GTM_CONTAINER_ID}'`));
  assert.ok(head.includes('<script src="/js/site-analytics.js?v='));
  assert.ok(html.endsWith('</head><body><p>Body</p></body></html>'));
});

test('injectAnalytics is idempotent', () => {
  const once = injectAnalytics(PAGE);
  assert.equal(injectAnalytics(once), once);
  assert.equal(count(once, ANALYTICS_MARKER), 1);
});

test('injectAnalytics adds only the tag a page is missing', () => {
  const withGa = PAGE.replace('</head>',
    `<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}"></script></head>`);
  const html = injectAnalytics(withGa);
  assert.equal(count(html, `gtag/js?id=${GA_MEASUREMENT_ID}`), 1);
  assert.ok(html.includes('clarity.ms/tag/'));
  assert.ok(html.includes(`'${GTM_CONTAINER_ID}'`));
});

test('injectAnalytics adds Tag Manager to a page tagged before it was configured', () => {
  const gaAndClarity = injectAnalytics(PAGE).replace(/<script>\s*\(function \(w, d, s, l, i\)[\s\S]*?<\/script>\n/, '');
  assert.ok(!gaAndClarity.includes(GTM_CONTAINER_ID));
  const html = injectAnalytics(gaAndClarity);
  assert.equal(count(html, `'${GTM_CONTAINER_ID}'`), 1);
  assert.equal(count(html, ANALYTICS_MARKER), 1);
  assert.equal(count(html, `gtag/js?id=${GA_MEASUREMENT_ID}`), 1);
});

test('injectAnalytics leaves fragments and non-strings alone', () => {
  assert.equal(injectAnalytics('<p>no head</p>'), '<p>no head</p>');
  assert.equal(injectAnalytics(undefined), undefined);
});

test('injectAnalytics finds an upper-case </HEAD>', () => {
  const html = injectAnalytics('<html><HEAD></HEAD><body></body></html>');
  assert.ok(html.indexOf('clarity.ms') < html.indexOf('</HEAD>'));
});

test('backfillAnalytics tags existing briefing and article pages once', () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-analytics-'));
  try {
    fs.mkdirSync(path.join(site, 'briefings', 'hourly'), { recursive: true });
    fs.mkdirSync(path.join(site, 'articles', 'weekly'), { recursive: true });
    fs.writeFileSync(path.join(site, 'briefings', 'hourly', 'a.html'), PAGE);
    fs.writeFileSync(path.join(site, 'articles', 'weekly', 'b.html'), PAGE);
    fs.writeFileSync(path.join(site, 'briefings', 'hourly', 'a.json'), '{}');
    fs.writeFileSync(path.join(site, 'index.html'), PAGE);

    assert.deepEqual(backfillAnalytics(site), { updated: 2, unchanged: 0 });
    assert.deepEqual(backfillAnalytics(site), { updated: 0, unchanged: 2 });
    assert.ok(fs.readFileSync(path.join(site, 'briefings', 'hourly', 'a.html'), 'utf8').includes('clarity.ms'));
    assert.equal(fs.readFileSync(path.join(site, 'index.html'), 'utf8'), PAGE, 'pages outside the folders are untouched');
    assert.equal(fs.readFileSync(path.join(site, 'briefings', 'hourly', 'a.json'), 'utf8'), '{}');
  } finally {
    fs.rmSync(site, { recursive: true, force: true });
  }
});

test('backfillAnalytics is fine when the folders do not exist', () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-analytics-'));
  try {
    assert.deepEqual(backfillAnalytics(site), { updated: 0, unchanged: 0 });
  } finally {
    fs.rmSync(site, { recursive: true, force: true });
  }
});

test('the Astro layout uses the same GA, Tag Manager and Clarity IDs', () => {
  const layout = fs.readFileSync(new URL('../frontend/src/layouts/BaseLayout.astro', import.meta.url), 'utf8');
  assert.ok(layout.includes(`gtag('config', '${GA_MEASUREMENT_ID}')`));
  assert.ok(layout.includes('https://www.clarity.ms/tag/'));
  assert.ok(layout.includes(`'${CLARITY_PROJECT_ID}'`));
  assert.ok(layout.includes(`'${GTM_CONTAINER_ID}'`));
  assert.ok(layout.includes(`/js/site-analytics.js?v=${SITE_ANALYTICS_VERSION}`));
});
