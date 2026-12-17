/**
 * analytics-tags.js — the site's analytics tags (Google Analytics 4 + Microsoft Clarity) for pipeline pages.
 *
 * The Astro pages get the same tags from frontend/src/layouts/BaseLayout.astro. The pages the pulse writes
 * (briefings/<freq>/*.html, articles/<freq>/*.html) come from string templates instead, so they get the tags
 * here: injectAnalytics() runs on every new page before it is saved, and backfill-analytics.mjs adds them to
 * pages already in the web root. Both are idempotent: a page that already has the tags is left as it is.
 *
 * Keep the IDs in step with BaseLayout.astro (tests/analytics-tags.test.mjs checks that they match).
 */

export const GA_MEASUREMENT_ID = 'G-DED9GTRR3E';
export const CLARITY_PROJECT_ID = 'w1simalsnj';

/** Marks pages that already carry these tags, so a second pass never adds them twice. */
export const ANALYTICS_MARKER = '<!-- blogspro-analytics -->';

const GA_TAGS = `<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  gtag('js', new Date());
  gtag('config', '${GA_MEASUREMENT_ID}');
</script>
`;

const CLARITY_TAG = `<script>
  (function (c, l, a, r, i, t, y) {
    c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
    t = l.createElement(r); t.async = 1; t.src = 'https://www.clarity.ms/tag/' + i;
    y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
  })(window, document, 'clarity', 'script', '${CLARITY_PROJECT_ID}');
</script>
`;

const hasGa = (html) => html.includes(`gtag/js?id=${GA_MEASUREMENT_ID}`);
const hasClarity = (html) => html.includes('clarity.ms/tag/') || html.includes('js/clarity-init.js');

/** The <head> block with GA4 (gtag.js) and Clarity's standard async loader. */
export function analyticsHeadTags() {
  return `${ANALYTICS_MARKER}\n${GA_TAGS}${CLARITY_TAG}`;
}

/** True when the page already loads both tags (by our marker or hand-added snippets). */
export function hasAnalytics(html) {
  return html.includes(ANALYTICS_MARKER) || (hasGa(html) && hasClarity(html));
}

/**
 * Returns `html` with whichever tags it lacks inserted just before its first </head>.
 * Leaves the page unchanged when it already has both, or has no </head> (a fragment, not a page).
 */
export function injectAnalytics(html) {
  if (typeof html !== 'string' || hasAnalytics(html)) return html;
  const headEnd = html.search(/<\/head\s*>/i);
  if (headEnd === -1) return html;
  const block = `${ANALYTICS_MARKER}\n${hasGa(html) ? '' : GA_TAGS}${hasClarity(html) ? '' : CLARITY_TAG}`;
  return html.slice(0, headEnd) + block + html.slice(headEnd);
}
