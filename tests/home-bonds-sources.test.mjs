/**
 * Bond page loading: the plain-fetch -> headless-browser ladder, and the headless renderer itself (with a fake browser).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { plainStep, renderStep, loadFirstParsed, USER_AGENT } from '../scripts/lib/home-bonds/page-source.js';
import { renderPage } from '../scripts/lib/home-bonds/headless.js';

const URL_A = 'https://example.test/yields';
const parseTable = (html) => (html.includes('<td>') ? { rows: 1 } : null);

test('plainStep sends the browser User-Agent and throws on a non-OK response', async () => {
  const seen = [];
  const ok = plainStep(async (url, init) => { seen.push(init.headers['User-Agent']); return { ok: true, text: async () => '<td>' }; });
  assert.equal(await ok.load(URL_A), '<td>');
  assert.deepEqual(seen, [USER_AGENT]);
  const refused = plainStep(async () => ({ ok: false, status: 403 }));
  await assert.rejects(() => refused.load(URL_A), /HTTP 403/);
});

test('loadFirstParsed returns the first step that parses and does not run later ones', async () => {
  let rendered = 0;
  const steps = [
    { name: 'plain fetch', load: async () => '<td>' },
    renderStep(async () => { rendered += 1; return '<td>'; }),
  ];
  const result = await loadFirstParsed(URL_A, parseTable, steps);
  assert.deepEqual(result, { data: { rows: 1 }, via: 'plain fetch' });
  assert.equal(rendered, 0);
});

test('loadFirstParsed falls through on a thrown error and on a page that has no data', async () => {
  const blocked = { name: 'plain fetch', load: async () => { throw new Error('HTTP 403'); } };
  const blockPage = { name: 'second', load: async () => '<html>Access denied</html>' };
  const browser = renderStep(async () => '<td>');
  const result = await loadFirstParsed(URL_A, parseTable, [blocked, blockPage, browser]);
  assert.equal(result.via, 'headless browser');
  assert.deepEqual(result.data, { rows: 1 });
});

test('loadFirstParsed reports every failed step when all of them fail', async () => {
  const steps = [
    { name: 'plain fetch', load: async () => { throw new Error('HTTP 403'); } },
    renderStep(async () => '<html>nothing</html>'),
  ];
  const result = await loadFirstParsed(URL_A, parseTable, steps);
  assert.equal(result.data, null);
  assert.deepEqual(result.errors, ['plain fetch: HTTP 403', 'headless browser: no data on the page']);
});

function fakeBrowser({ html = '<td>', failGoto = false, failClose = false } = {}) {
  const log = [];
  const page = {
    setRequestInterception: async () => log.push('intercept'),
    on: (event, handler) => {
      log.push(`on:${event}`);
      page.handler = handler;
    },
    goto: async (url) => { log.push(`goto:${url}`); if (failGoto) throw new Error('net::ERR_TIMED_OUT'); },
    content: async () => html,
  };
  const browser = {
    newPage: async () => page,
    close: async () => { log.push('close'); if (failClose) throw new Error('already gone'); },
  };
  return { browser, log, page };
}

test('renderPage returns the page HTML and always closes the browser', async () => {
  const { browser, log } = fakeBrowser({ html: '<html>rendered</html>' });
  const html = await renderPage(URL_A, { env: {}, launch: async () => browser });
  assert.equal(html, '<html>rendered</html>');
  assert.deepEqual(log, ['intercept', 'on:request', `goto:${URL_A}`, 'close']);
});

test('renderPage closes the browser and keeps the real error when navigation fails, even if close fails too', async () => {
  const { browser, log } = fakeBrowser({ failGoto: true, failClose: true });
  await assert.rejects(() => renderPage(URL_A, { env: {}, launch: async () => browser }), /ERR_TIMED_OUT/);
  assert.ok(log.includes('close'));
});

test('renderPage blocks images, media and fonts but lets other requests through', async () => {
  const { browser, page } = fakeBrowser();
  await renderPage(URL_A, { env: {}, launch: async () => browser });
  const decide = (resourceType) => {
    const result = {};
    page.handler({ resourceType: () => resourceType, abort: () => { result.aborted = true; }, continue: () => { result.continued = true; } });
    return result;
  };
  assert.deepEqual(['image', 'media', 'font'].map((t) => decide(t).aborted), [true, true, true]);
  assert.deepEqual(['document', 'script', 'xhr', 'fetch'].map((t) => decide(t).continued), [true, true, true, true]);
});

test('renderPage surfaces a launch failure (no browser installed) as an error', async () => {
  await assert.rejects(() => renderPage(URL_A, { env: {}, launch: async () => { throw new Error('Could not find Chrome'); } }), /Could not find Chrome/);
});
