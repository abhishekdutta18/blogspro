/**
 * Renders a page in headless Chrome and returns its HTML after scripts have run. Used for the bond sources that a
 * plain HTTP fetch cannot read: CCIL when it refuses the fetch, and worldgovernmentbonds.com, whose yield table is
 * drawn by JavaScript. The browser is found the same way as for the edition PDFs (PDF_CHROME_PATH, a system
 * Chrome, then Playwright's Chromium under ~/.cache/ms-playwright, which is what the VPS has).
 */
import { resolveBrowserPath } from '../market-edition/edition-pdf.js';

export const RENDER_TIMEOUT_MS = 45_000;
const BLOCKED_RESOURCES = Object.freeze(new Set(['image', 'media', 'font']));

async function launchPuppeteer(executablePath, timeoutMs) {
  const { default: puppeteer } = await import('puppeteer');
  return puppeteer.launch({ headless: true, executablePath, timeout: timeoutMs, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
}

/**
 * HTML of `url` once the page has settled.
 * @param {string} url
 * @param {{ env?: object, launch?: Function, timeoutMs?: number }} [options] `launch(executablePath, timeoutMs)`
 *   must return a puppeteer-style browser; tests pass a fake.
 */
export async function renderPage(url, { env = process.env, launch = launchPuppeteer, timeoutMs = RENDER_TIMEOUT_MS } = {}) {
  let browser;
  try {
    browser = await launch(resolveBrowserPath(env), timeoutMs);
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (request) => (BLOCKED_RESOURCES.has(request.resourceType()) ? request.abort() : request.continue()));
    await page.goto(url, { waitUntil: 'networkidle2', timeout: timeoutMs });
    return await page.content();
  } finally {
    // A browser that fails to close must not hide the real error, or keep the job from exiting.
    await browser?.close().catch(() => {});
  }
}
