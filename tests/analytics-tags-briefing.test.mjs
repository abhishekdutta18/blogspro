import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GA_MEASUREMENT_ID, GTM_CONTAINER_ID, injectAnalytics } from '../scripts/lib/analytics-tags.js';
import { getBriefingTemplate } from '../scripts/lib/briefing-template.js';

// Kept apart from analytics-tags.test.mjs: the briefing template pulls in the pipeline's npm dependencies.
test('a generated daily briefing page gets the tags', () => {
  const page = getBriefingTemplate({
    title: 'Test', excerpt: 'x', content: 'Body', dateLabel: '17 Dec 2026', freq: 'daily', fileName: 't.html'
  });
  assert.ok(!page.includes('clarity.ms'), 'template itself has no tags (the pulse injects them)');
  const tagged = injectAnalytics(page);
  assert.ok(tagged.includes('clarity.ms/tag/') && tagged.includes(`gtag/js?id=${GA_MEASUREMENT_ID}`));
  assert.ok(tagged.includes(`'${GTM_CONTAINER_ID}'`));
});

