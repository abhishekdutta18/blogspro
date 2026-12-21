/**
 * The VPS pulse runs scripts/generate-sitemap.js inside the deployed web root, which only holds what
 * .github/workflows/deploy.yml copies there. A source file the script reads but CI never sends fails
 * every pulse run with ENOENT and leaves sitemap.xml stale.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectEntries } from '../scripts/generate-sitemap.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Repo paths the deploy job copies to the web root with their folders kept (`rsync -azR`). */
function relativeSyncPaths(workflow) {
  const env = Object.fromEntries([...workflow.matchAll(/^  ([A-Z_]+): (.+)$/gm)].map(([, key, value]) => [key, value]));
  return [...workflow.matchAll(/^\s*rsync -azR -e "\$SSH" (.+?) "\$VPS_USER@\$VPS_HOST:\$WEB_ROOT\/"$/gm)]
    .flatMap(([, sources]) => sources.split(/\s+/))
    .flatMap((source) => (source.startsWith('$') ? (env[source.slice(1)] ?? '').split(/\s+/) : [source]))
    .filter(Boolean);
}

test('the deploy job sends the web root every source file the sitemap needs', (t) => {
  const workflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/deploy.yml'), 'utf8');
  const webRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-webroot-'));
  t.after(() => fs.rmSync(webRoot, { recursive: true, force: true }));
  for (const source of relativeSyncPaths(workflow)) {
    fs.cpSync(path.join(repoRoot, source), path.join(webRoot, source), { recursive: true });
  }

  const curated = collectEntries(webRoot).filter(({ loc }) => loc.startsWith('/p/'));
  assert.ok(curated.length > 0, 'no curated article reached the sitemap');
});
