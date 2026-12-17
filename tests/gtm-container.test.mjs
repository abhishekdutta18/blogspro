import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';

const container = JSON.parse(fs.readFileSync(new URL('../docs/analytics/gtm-container-blogspro.json', import.meta.url), 'utf8'));
const source = fs.readFileSync(new URL('../js/site-analytics.js', import.meta.url), 'utf8');
const { trigger, variable, tag } = container.containerVersion;

test('every event the site sends has a Tag Manager trigger', () => {
  const sent = new Set(['bp_page_context']);
  for (const [, name] of source.matchAll(/track\('([a-z_]+)'/g)) sent.add(`bp_${name}`);
  sent.add('bp_sign_up').add('bp_newsletter_error'); // sent from Newsletter.astro through window.bpTrack
  const triggered = new Set(trigger.flatMap(t => t.customEventFilter.map(f => f.parameter.find(p => p.key === 'arg1').value)));
  for (const event of sent) assert.ok(triggered.has(event), `${event} has no trigger`);
});

test('every parameter the site sends has a Data Layer Variable', () => {
  const names = new Set(variable.map(v => v.parameter.find(p => p.key === 'name').value));
  for (const key of ['page_type', 'frequency', 'briefing_id', 'briefing_date', 'percent', 'seconds', 'method',
    'content_type', 'file_name', 'file_extension', 'link_url']) {
    assert.ok(names.has(key), `${key} has no variable`);
  }
});

test('the container has no tags, so it cannot add a second GA4 tag', () => {
  assert.equal(tag, undefined);
});

test('trigger and variable ids and names are unique', () => {
  for (const [list, key] of [[trigger, 'triggerId'], [variable, 'variableId']]) {
    assert.equal(new Set(list.map(x => x[key])).size, list.length);
    assert.equal(new Set(list.map(x => x.name)).size, list.length);
  }
});
