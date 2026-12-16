/**
 * slug.js — the one rule that turns a post title into its /p/<slug>.html address.
 *
 * Shared by scripts/build-static.js (which writes the pages) and api/seo-worker.js
 * (which sends old post.html?id= links to them), so both always agree on the URL.
 * No Node or browser APIs: it has to run in a Cloudflare Worker too.
 */

/** Lower-cases, joins words with '-', and falls back to `fallback` when nothing is left. */
export function slugify(title, fallback) {
  const slug = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
  return slug || fallback;
}
