# BlogsPro analytics

Every page loads GA4 (`G-DED9GTRR3E`), Google Tag Manager (`GTM-PD4ZWFM7`) and Microsoft Clarity
(`w1simalsnj`): Astro pages from `frontend/src/layouts/BaseLayout.astro`, pulse pages (briefings and
articles) from `scripts/lib/analytics-tags.js`. `js/site-analytics.js` adds the events below.

## Tag Manager events

Each is pushed to the `dataLayer` with its parameters as top-level keys, so every parameter can be read
with a Data Layer Variable.

| Event | When | Parameters |
| --- | --- | --- |
| `bp_page_context` | every page load | `page_type`; on briefings/articles also `frequency`, `briefing_id`, `briefing_date` |
| `bp_read_progress` | 25/50/75/100% of a briefing, article or post | `percent` |
| `bp_content_read` | 30 s visible and half of a briefing or article | `seconds`, `percent` |
| `bp_share` | share or copy-link button | `method`, `content_type` |
| `bp_download` | file link clicked (briefing PDFs) | `file_name`, `file_extension`, `link_url` |
| `bp_sign_up` | newsletter sign-up succeeded | `method` |
| `bp_newsletter_error` | newsletter sign-up failed | |

The page context keys (`page_type` and, on briefings, `frequency`, `briefing_id`, `briefing_date`) ride on
every event. GA4 gets the same events through gtag, except `download`, which GA4's enhanced measurement
already records as `file_download`.

## Importing the triggers and variables

`gtm-container-blogspro.json` holds a Custom Event trigger for each event, briefing-only versions of the
page view, read progress, full read, download and share triggers, one trigger for any `bp_*` event, and a
Data Layer Variable for each parameter. It has no tags.

In Tag Manager: Admin > Import Container, choose this file, pick a workspace, choose **Merge** and
**Rename conflicting tags, triggers, and variables**, then review and publish.

Keep GA4 out of the container: GA4 already loads straight from the site, so a GA4 configuration tag for
`G-DED9GTRR3E` in Tag Manager would count every page view twice. Use these triggers for other tags
(ad pixels, GA4 event tags with a different measurement ID, and so on).
