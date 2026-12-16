/**
 * generate-sitemap.js — writes <site>/sitemap.xml (and <site>/public/sitemap.xml when that folder exists).
 *
 * The VPS pulse (deploy/vps/run-pulse.sh) runs this after every content update, so this script — not the
 * frontend deploy — decides what Google is told about. It lists only pages meant for search:
 *  - the home, about and briefings pages (never login/register);
 *  - the curated research articles, read from frontend/src/data/articles.ts, with their publish dates;
 *  - post pages build-static.js generated (they carry the blogspro-ssg marker), dated from their JSON-LD;
 *  - briefings and reviews listed in each folder's index.json, dated from the index timestamp.
 *    Hourly briefings count only when they are a titled edition (morning, close, evening);
 *    older untitled hourly runs are thin and are left out.
 * Old copies under p/ that are neither curated nor generated (early briefing pages) are left out.
 * Any page that asks search engines not to index it (a robots noindex meta) is left out too.
 * Drafts never reach p/: build-static.js renders only posts the BlogsPro API marks published.
 * EXCLUDED_PAGES names the few published pages that are test content, not articles, so they stay out too.
 *
 * Fails without writing when no article is found, so a parsing slip cannot publish a sitemap without the archive.
 * Env: BP_SITE_DIR overrides the site root (default: the folder above scripts/).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DOMAIN = 'https://blogspro.in';
const GENERATOR_MARKER = 'content="blogspro-ssg"';
const STATIC_PAGES = Object.freeze(['/', '/about.html', '/briefings.html']);
/**
 * Published pages that are test content, not articles. The live site renders them like any post, so only
 * this list keeps them out. institutional-verification-draft is a pipeline mock from Apr 13, 2026.
 */
export const EXCLUDED_PAGES = Object.freeze(new Set(['/p/institutional-verification-draft.html']));
const HOURLY_EDITIONS = new Set(['morning', 'close', 'evening']);
const SAFE_FILE_NAME = /^[a-z0-9][a-z0-9-]*\.html$/i;
const SAFE_SLUG = /^[a-z0-9][a-z0-9-]*$/;
const ROBOTS_META = /<meta\b[^>]*>/gi;

/** Folders whose index.json lists published briefings and reviews. */
const INDEXED_FOLDERS = Object.freeze([
  { dir: 'briefings/daily' },
  { dir: 'briefings/hourly', editionsOnly: true },
  { dir: 'briefings/weekly' },
  { dir: 'briefings/monthly' },
  { dir: 'articles/weekly' },
  { dir: 'articles/monthly' },
]);

/** "2026-10-20" for a parseable date or epoch-ms value; null otherwise. */
export function toLastmod(value) {
  const time = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(time) || time <= 0) return null;
  const date = new Date(time);
  // "Oct 20, 2026" is parsed as local midnight, so its day is read in local time; the rest are already UTC.
  const isLocalLabel = typeof value === 'string' && !/:|^\d{4}-\d{2}-\d{2}$/.test(value);
  const utc = isLocalLabel ? new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) : date;
  return utc.toISOString().slice(0, 10);
}

function escapeXml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Curated articles as { slug, date } from the source of articles.ts. Each record lists "slug" before "date",
 * so a slug takes the first date that follows it before the next slug.
 */
export function parseCuratedArticles(source) {
  const articles = [];
  const slugPattern = /"slug":\s*"([^"]+)"/g;
  const slugs = [...source.matchAll(slugPattern)];
  slugs.forEach((match, i) => {
    const end = i + 1 < slugs.length ? slugs[i + 1].index : source.length;
    const date = /"date":\s*"([^"]+)"/.exec(source.slice(match.index, end));
    if (SAFE_SLUG.test(match[1])) articles.push({ slug: match[1], date: date ? date[1] : null });
  });
  return articles;
}

/** True when the page's HTML carries <meta name="robots" content="...noindex...">, in either attribute order. */
export function isNoindex(html) {
  return (String(html).match(ROBOTS_META) || []).some(
    (tag) => /name\s*=\s*["']?robots["']?/i.test(tag) && /content\s*=\s*["'][^"']*noindex/i.test(tag),
  );
}

/** True when a page exists under siteDir and asks not to be indexed. Missing pages are not excluded here. */
function pageIsNoindex(siteDir, loc) {
  const file = path.join(siteDir, loc);
  if (!loc.endsWith('.html') || !fs.existsSync(file)) return false;
  return isNoindex(fs.readFileSync(file, 'utf8'));
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/** Entries from one folder's index.json whose page exists on disk. */
function indexedPages(siteDir, { dir, editionsOnly = false }) {
  const index = readJson(path.join(siteDir, dir, 'index.json'));
  if (!Array.isArray(index)) return [];
  return index
    .filter((entry) => entry && SAFE_FILE_NAME.test(String(entry.fileName || '')))
    .filter((entry) => !editionsOnly || HOURLY_EDITIONS.has(entry.edition))
    .filter((entry) => fs.existsSync(path.join(siteDir, dir, entry.fileName)))
    .map((entry) => ({ loc: `/${dir}/${entry.fileName}`, lastmod: toLastmod(Number(entry.timestamp)) }));
}

/** Post pages written by build-static.js, dated from their datePublished. */
function generatedPostPages(siteDir) {
  const dir = path.join(siteDir, 'p');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((file) => SAFE_FILE_NAME.test(file))
    .map((file) => ({ file, html: fs.readFileSync(path.join(dir, file), 'utf8') }))
    .filter(({ html }) => html.includes(GENERATOR_MARKER) && !isNoindex(html))
    .map(({ file, html }) => {
      const published = /"datePublished":"([^"]+)"/.exec(html);
      return { loc: `/p/${file}`, lastmod: published ? toLastmod(published[1]) : null };
    });
}

/** Every sitemap entry for the site at `siteDir`, de-duplicated, in a stable order. */
export function collectEntries(siteDir) {
  const articlesSource = fs.readFileSync(path.join(siteDir, 'frontend/src/data/articles.ts'), 'utf8');
  const articles = parseCuratedArticles(articlesSource);
  if (articles.length === 0) throw new Error('No curated articles found in frontend/src/data/articles.ts.');

  const entries = [
    ...STATIC_PAGES.map((loc) => ({ loc, lastmod: null })),
    ...articles.map(({ slug, date }) => ({ loc: `/p/${slug}.html`, lastmod: toLastmod(date) })),
    ...generatedPostPages(siteDir),
    ...INDEXED_FOLDERS.flatMap((folder) => indexedPages(siteDir, folder)),
  ];
  const seen = new Set();
  return entries
    .filter(({ loc }) => !EXCLUDED_PAGES.has(loc) && !pageIsNoindex(siteDir, loc))
    .filter(({ loc }) => !seen.has(loc) && seen.add(loc));
}

/** The sitemap XML for a list of { loc, lastmod } entries (loc is a site path). */
export function renderSitemap(entries) {
  const urls = entries.map(({ loc, lastmod }) => {
    const lines = [`    <loc>${escapeXml(DOMAIN + loc)}</loc>`];
    if (lastmod) lines.push(`    <lastmod>${lastmod}</lastmod>`);
    return `  <url>\n${lines.join('\n')}\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

function main() {
  const siteDir = process.env.BP_SITE_DIR || path.join(__dirname, '..');
  try {
    const entries = collectEntries(siteDir);
    const sitemap = renderSitemap(entries);
    fs.writeFileSync(path.join(siteDir, 'sitemap.xml'), sitemap);
    const publicDir = path.join(siteDir, 'public');
    if (fs.existsSync(publicDir)) fs.writeFileSync(path.join(publicDir, 'sitemap.xml'), sitemap);
    console.log(`✓ sitemap.xml generated with ${entries.length} URLs`);
  } catch (err) {
    console.error('Sitemap generation failed; the previous sitemap.xml was left in place:', err.message);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) main();
