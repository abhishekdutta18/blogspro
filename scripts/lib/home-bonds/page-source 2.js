/**
 * Ways of loading a bond page, tried in order until one yields data:
 *   plain  - an HTTP GET with a browser User-Agent (fast, no browser)
 *   render - the page loaded in headless Chrome (reads pages a plain GET is refused or that draw their data in JS)
 * A step counts as failed when it throws OR when the page it returns does not parse into data, so a block page
 * served with HTTP 200 falls through to the next step the same as an HTTP 403 does.
 */

const REQUEST_TIMEOUT_MS = 30_000;
// ccilindia.com answers HTTP 403 to bot-style User-Agents (seen from 2026-12-12) and 200 to a browser one.
export const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/** A step that GETs the page with `fetchImpl`. */
export function plainStep(fetchImpl) {
  return {
    name: 'plain fetch',
    load: async (url) => {
      const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    },
  };
}

/** A step that loads the page with `render(url)` (headless Chrome). */
export const renderStep = (render) => ({ name: 'headless browser', load: render });

/**
 * Runs the steps in order and returns { data, via } from the first one whose page `parse` accepts, or
 * { data: null, via: null, errors } when every step failed.
 * @param {string} url
 * @param {(html: string) => any} parse  returns a falsy value when the page has no usable data
 * @param {{ name: string, load: (url: string) => Promise<string> }[]} steps
 */
export async function loadFirstParsed(url, parse, steps) {
  const errors = [];
  for (const step of steps) {
    try {
      const data = parse(await step.load(url));
      if (data) return { data, via: step.name };
      errors.push(`${step.name}: no data on the page`);
    } catch (error) {
      errors.push(`${step.name}: ${error.message}`);
    }
  }
  return { data: null, via: null, errors };
}
