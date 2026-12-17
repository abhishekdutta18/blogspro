import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import vm from 'vm';

// Objects made inside the vm context are from another realm; compare them as plain JSON.
const plain = (value) => JSON.parse(JSON.stringify(value));

const SOURCE = fs.readFileSync(new URL('../js/site-analytics.js', import.meta.url), 'utf8');

/** Runs js/site-analytics.js against a minimal fake browser and returns what it recorded. */
function load({ pathname = '/', scrollHeight = 4000, innerHeight = 800 } = {}) {
  const calls = { gtag: [], clarity: [] };
  const listeners = {};
  const timers = [];
  const document = {
    readyState: 'complete',
    visibilityState: 'visible',
    documentElement: { scrollHeight, scrollTop: 0 },
    addEventListener: (type, fn) => { listeners[`doc:${type}`] = fn; },
  };
  const window = {
    location: { pathname },
    innerHeight,
    pageYOffset: 0,
    dataLayer: [],
    gtag: (...args) => calls.gtag.push(args),
    clarity: (...args) => calls.clarity.push(args),
    addEventListener: (type, fn) => { listeners[`win:${type}`] = fn; },
  };
  const context = vm.createContext({ window, document, setInterval: (fn) => timers.push(fn), Object, Math, String });
  vm.runInContext(SOURCE, context);
  return {
    window, calls, listeners,
    scrollTo(y) { window.pageYOffset = y; listeners['win:scroll'](); },
    tick(seconds) { for (let i = 0; i < seconds; i++) timers.forEach(fn => fn()); },
    events: (name) => calls.gtag.filter(args => args[0] === 'event' && args[1] === name).map(args => args[2]),
  };
}

test('pageContext names each kind of page', () => {
  const { pageContext } = load().window.bpAnalytics;
  assert.deepEqual(plain(pageContext('/briefings/hourly/swarm-hourly-1.html')), { page_type: 'briefing', frequency: 'hourly' });
  assert.deepEqual(plain(pageContext('/briefings/daily/x.html')), { page_type: 'briefing', frequency: 'daily' });
  assert.deepEqual(plain(pageContext('/articles/weekly/x.html')), { page_type: 'article', frequency: 'weekly' });
  assert.deepEqual(plain(pageContext('/')), { page_type: 'home' });
  assert.deepEqual(plain(pageContext('/index.html')), { page_type: 'home' });
  assert.deepEqual(plain(pageContext('/p/rtgs-liquidity.html')), { page_type: 'post' });
  assert.deepEqual(plain(pageContext('/post.html')), { page_type: 'post' });
  assert.deepEqual(plain(pageContext('/briefings.html')), { page_type: 'briefings' });
  assert.deepEqual(plain(pageContext('/stock.html')), { page_type: 'stock' });
});

test('page context is set on GA4 and as Clarity tags', () => {
  const { calls } = load({ pathname: '/briefings/daily/a.html' });
  assert.deepEqual(plain(calls.gtag[0]), ['set', { page_type: 'briefing', frequency: 'daily' }]);
  assert.ok(calls.clarity.some(c => c[0] === 'set' && c[1] === 'page_type' && c[2] === 'briefing'));
  assert.ok(calls.clarity.some(c => c[0] === 'set' && c[1] === 'frequency' && c[2] === 'daily'));
});

test('bpTrack sends to GA4, Tag Manager and Clarity with the page context', () => {
  const page = load({ pathname: '/' });
  page.window.bpTrack('sign_up', { method: 'newsletter' });
  assert.deepEqual(plain(page.events('sign_up')), [{ page_type: 'home', method: 'newsletter' }]);
  assert.deepEqual(plain(page.window.dataLayer.at(-1)), { event: 'bp_sign_up', page_type: 'home', method: 'newsletter' });
  assert.deepEqual(plain(page.calls.clarity.at(-1)), ['event', 'sign_up']);
});

test('reading depth fires each milestone once on a briefing', () => {
  const page = load({ pathname: '/briefings/hourly/a.html', scrollHeight: 4000, innerHeight: 800 });
  page.scrollTo(1600); // 50%
  page.scrollTo(1600);
  page.scrollTo(3200); // 100%
  assert.deepEqual(page.events('read_progress').map(e => e.percent), [25, 50, 75, 100]);
});

test('content_read needs 30 visible seconds and half the page', () => {
  const page = load({ pathname: '/articles/weekly/a.html' });
  page.tick(40);
  assert.equal(page.events('content_read').length, 0, 'time alone is not a read');
  page.scrollTo(1700);
  assert.equal(page.events('content_read').length, 1);
  page.tick(40);
  assert.equal(page.events('content_read').length, 1, 'sent once');
});

test('no reading events on pages that are not content', () => {
  const page = load({ pathname: '/stock.html' });
  assert.equal(page.listeners['win:scroll'], undefined);
});

test('share and copy-link clicks are tracked', () => {
  const page = load({ pathname: '/p/x.html' });
  const click = page.listeners['doc:click'];
  click({ target: { closest: () => ({ id: 'copyLinkBtn' }) } });
  click({ target: { closest: () => ({ id: '' }) } });
  click({ target: { closest: () => null } });
  assert.deepEqual(page.events('share').map(e => e.method), ['copy_link', 'share_button']);
});

test('loading the script twice binds once', () => {
  const page = load();
  const before = page.calls.gtag.length;
  const context = vm.createContext({ window: page.window, document: {}, setInterval() {}, Object, Math, String });
  vm.runInContext(SOURCE, context);
  assert.equal(page.calls.gtag.length, before);
});
