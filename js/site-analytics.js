/**
 * Site analytics events for blogspro.in. Loaded on every page: the Astro layout (BaseLayout.astro) and the
 * pages the pulse writes (scripts/lib/analytics-tags.js) both include /js/site-analytics.js.
 *
 * The GA4, Tag Manager and Clarity loaders themselves are in the page <head>. This script adds what they do
 * not capture on their own:
 *  - Page context: page_type (home, briefing, article, post, ...) and, for briefings and articles, frequency
 *    (hourly, daily, weekly, monthly). Sent with every GA4 event and set as Clarity tags, so recordings and
 *    reports can be filtered by them. GA4 shows them in reports once page_type and frequency are registered
 *    as event-scoped custom dimensions (Admin > Custom definitions).
 *  - read_progress at 25/50/75/100% of a briefing, article or post, and one content_read when a reader spends 30 seconds of
 *    visible time on a briefing or article and gets halfway down it.
 *  - share when a share or copy-link button is pressed.
 *  - window.bpTrack(name, params) for other scripts (the newsletter form sends sign_up through it).
 *
 * Every event goes to GA4 (gtag), to Tag Manager (dataLayer, as event "bp_<name>") and to Clarity.
 * GA4's enhanced measurement already records outbound clicks, file downloads, site search and 90% scroll,
 * so those are not repeated here. Plain ES5 on purpose: no build step, runs as-is on every page, and loading
 * it twice does nothing the second time.
 */
(function (window, document) {
  if (window.bpAnalytics) return;

  var READ_MILESTONES = [25, 50, 75, 100];
  var ENGAGED_SECONDS = 30;
  var ENGAGED_DEPTH = 50;

  /** What kind of page a path is: { page_type, frequency } (frequency only for briefings and articles). */
  function pageContext(pathname) {
    var path = String(pathname || '/').toLowerCase();
    var feed = path.match(/^\/(briefings|articles)\/(hourly|daily|weekly|monthly)\//);
    if (feed) return { page_type: feed[1] === 'briefings' ? 'briefing' : 'article', frequency: feed[2] };
    if (path === '/' || path === '/index.html') return { page_type: 'home' };
    if (/^\/p\//.test(path) || /^\/post(-template)?\.html/.test(path)) return { page_type: 'post' };
    var name = path.replace(/^\/+/, '').replace(/\.html$/, '').split('/')[0];
    return { page_type: name || 'home' };
  }

  var context = pageContext(window.location && window.location.pathname);

  function extend(target, source) {
    for (var key in source) if (Object.prototype.hasOwnProperty.call(source, key)) target[key] = source[key];
    return target;
  }

  /** Sends one event to GA4, Tag Manager and Clarity, with the page context attached. */
  function track(name, params) {
    var data = extend(extend({}, context), params || {});
    if (typeof window.gtag === 'function') window.gtag('event', name, data);
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(extend({ event: 'bp_' + name }, data));
    if (typeof window.clarity === 'function') window.clarity('event', name);
  }

  function tagSession() {
    if (typeof window.gtag === 'function') window.gtag('set', context);
    if (typeof window.clarity !== 'function') return;
    window.clarity('set', 'page_type', context.page_type);
    if (context.frequency) window.clarity('set', 'frequency', context.frequency);
  }

  function scrollPercent() {
    var doc = document.documentElement;
    var scrollable = doc.scrollHeight - window.innerHeight;
    if (scrollable <= 0) return 100; // the whole page fits on screen
    return Math.min(100, Math.round(((window.pageYOffset || doc.scrollTop) / scrollable) * 100));
  }

  function watchReading() {
    var sent = {};
    var deepest = 0;
    var visibleSeconds = 0;
    var readSent = false;
    var isFeedPage = context.page_type === 'briefing' || context.page_type === 'article';
    if (!isFeedPage && context.page_type !== 'post') return; // reading depth only matters on content pages

    function checkRead() {
      if (readSent || !isFeedPage) return;
      if (visibleSeconds >= ENGAGED_SECONDS && deepest >= ENGAGED_DEPTH) {
        readSent = true;
        track('content_read', { seconds: visibleSeconds, percent: deepest });
      }
    }

    function onScroll() {
      deepest = Math.max(deepest, scrollPercent());
      for (var i = 0; i < READ_MILESTONES.length; i++) {
        var mark = READ_MILESTONES[i];
        if (deepest >= mark && !sent[mark]) {
          sent[mark] = true;
          track('read_progress', { percent: mark });
        }
      }
      checkRead();
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    setInterval(function () {
      if (document.visibilityState === 'visible') visibleSeconds += 1;
      checkRead();
    }, 1000);
    onScroll();
  }

  function watchShares() {
    document.addEventListener('click', function (event) {
      var target = event.target && event.target.closest && event.target.closest('.bp-share-btn, #copyLinkBtn');
      if (target) track('share', { method: target.id === 'copyLinkBtn' ? 'copy_link' : 'share_button', content_type: context.page_type });
    }, true);
  }

  window.bpAnalytics = { pageContext: pageContext, track: track, context: context };
  window.bpTrack = track;

  tagSession();
  watchShares();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchReading);
  else watchReading();
})(window, document);
