/**
 * analytics-tags.js — the site's analytics tags (Google Analytics 4, Google Tag Manager, Microsoft Clarity)
 * for pipeline pages.
 *
 * The Astro pages get the same tags from frontend/src/layouts/BaseLayout.astro. The pages the pulse writes
 * (briefings/<freq>/*.html, articles/<freq>/*.html) come from string templates instead, so they get the tags
 * here: injectAnalytics() runs on every new page before it is saved, and backfill-analytics.mjs adds them to
 * pages already in the web root. Both are idempotent: each tag is added only when the page lacks it.
 *
 * Keep the IDs in step with BaseLayout.astro (tests/analytics-tags.test.mjs checks that they match).
 */

export const GA_MEASUREMENT_ID = 'G-DED9GTRR3E';
export const GTM_CONTAINER_ID = 'GTM-PD4ZWFM7';
export const CLARITY_PROJECT_ID = 'w1simalsnj';

/** Comment in front of the tags this module adds, so they are easy to find in a page. */
export const ANALYTICS_MARKER = '<!-- blogspro-analytics -->';

// GA4 runs through gtag.js directly. GTM's container script shares the same dataLayer, so a GA4 tag added
// inside the GTM container for this same measurement ID would count every page view twice.
const GA_TAGS = `<script async src="https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  gtag('js', new Date());
  gtag('config', '${GA_MEASUREMENT_ID}');
</script>
`;

// Google's standard Tag Manager head snippet.
const GTM_TAG = `<script>
  (function (w, d, s, l, i) {
    w[l] = w[l] || []; w[l].push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
    var f = d.getElementsByTagName(s)[0], j = d.createElement(s), dl = l != 'dataLayer' ? '&l=' + l : '';
    j.async = true; j.src = 'https://www.googletagmanager.com/gtm.js?id=' + i + dl; f.parentNode.insertBefore(j, f);
  })(window, document, 'script', 'dataLayer', '${GTM_CONTAINER_ID}');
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

// Page context and event tracking (newsletter sign-ups, reading depth, shares): js/site-analytics.js,
// deployed with the site's js/ folder. Bump the version when that file changes, so cached copies are refetched.
export const SITE_ANALYTICS_VERSION = 2;
const SITE_ANALYTICS_TAG = `<script src="/js/site-analytics.js?v=${SITE_ANALYTICS_VERSION}" defer></script>
`;

/** Each tag, with how to tell that a page already loads it (by this module or a hand-added snippet). */
const TAGS = [
  { html: GA_TAGS, present: (page) => page.includes(`gtag/js?id=${GA_MEASUREMENT_ID}`) },
  { html: GTM_TAG, present: (page) => page.includes(`'${GTM_CONTAINER_ID}'`) || page.includes(`gtm.js?id=${GTM_CONTAINER_ID}`) },
  { html: CLARITY_TAG, present: (page) => page.includes('clarity.ms/tag/') || page.includes('js/clarity-init.js') },
  { html: SITE_ANALYTICS_TAG, present: (page) => page.includes('/js/site-analytics.js') },
];

/** The full <head> block: GA4, Tag Manager, Clarity and the site's event tracking. */
export function analyticsHeadTags() {
  return `${ANALYTICS_MARKER}\n${TAGS.map(tag => tag.html).join('')}`;
}

/** True when the page already loads every tag. */
export function hasAnalytics(html) {
  return TAGS.every(tag => tag.present(html));
}

/**
 * Returns `html` with whichever tags it lacks inserted just before its first </head>.
 * Leaves the page unchanged when it already has them all, or has no </head> (a fragment, not a page).
 */
export function injectAnalytics(html) {
  if (typeof html !== 'string') return html;
  const missing = TAGS.filter(tag => !tag.present(html));
  if (missing.length === 0) return html;
  const headEnd = html.search(/<\/head\s*>/i);
  if (headEnd === -1) return html;
  const marker = html.includes(ANALYTICS_MARKER) ? '' : `${ANALYTICS_MARKER}\n`;
  return html.slice(0, headEnd) + marker + missing.map(tag => tag.html).join('') + html.slice(headEnd);
}
