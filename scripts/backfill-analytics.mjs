/**
 * backfill-analytics.mjs — adds the analytics tags (GA4, Tag Manager and Clarity, see lib/analytics-tags.js) to the
 * briefing and article pages already in the web root, which were written before the pulse added them.
 *
 * Walks <site>/briefings and <site>/articles for .html files and rewrites only the pages that lack the tags,
 * so after the first pass each run reads the files and writes nothing. build-static.js runs it on every pulse,
 * which keeps it working with no change to the hand-installed run-pulse.sh.
 *
 * Usage: node scripts/backfill-analytics.mjs   (BP_SITE_DIR overrides the site root, default: the repo root)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { injectAnalytics } from './lib/analytics-tags.js';

const __filename = fileURLToPath(import.meta.url);

/** Folders the pulse writes pages into (generate-institutional-tome.js). */
export const PAGE_DIRS = ['briefings', 'articles'];

function* htmlFiles(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* htmlFiles(full);
    else if (entry.isFile() && entry.name.endsWith('.html')) yield full;
  }
}

/** Adds the tags to every page under siteDir's page folders that lacks them. Returns the counts. */
export function backfillAnalytics(siteDir) {
  let updated = 0;
  let unchanged = 0;
  for (const folder of PAGE_DIRS) {
    for (const file of htmlFiles(path.join(siteDir, folder))) {
      const html = fs.readFileSync(file, 'utf8');
      const tagged = injectAnalytics(html);
      if (tagged === html) {
        unchanged += 1;
        continue;
      }
      fs.writeFileSync(file, tagged);
      updated += 1;
    }
  }
  return { updated, unchanged };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const siteDir = process.env.BP_SITE_DIR || path.join(path.dirname(__filename), '..');
  const { updated, unchanged } = backfillAnalytics(siteDir);
  console.log(`Analytics: tagged ${updated} page(s), ${unchanged} already had the tags or are not full pages.`);
}
