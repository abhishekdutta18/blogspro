/**
 * Admin HIL station, dispatch log, content calendar, clusters and SEO analysis: stored and AI-generated values are shown as text,
 * manuscript HTML goes through sanitize, and record ids are never compiled as inline script.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { renderAuditList, bindAuditActions } from '../js/hil-view.js';
import { renderCalendar } from '../js/calendar-view.js';
import { renderNewsfeedEntry, renderDispatchStatus } from '../js/dispatch-view.js';
import { renderCluster } from '../js/cluster-view.js';
import { renderAnalysisList, renderPostOptions } from '../js/analysis-view.js';

const HOSTILE = `"'><b data-x="1">`;
const ESCAPED = '&quot;&#39;&gt;&lt;b data-x=&quot;1&quot;&gt;';
const audit = (over = {}) => ({ id: 'audit_1', frequency: 'weekly', wordCount: 1200, content: '<p>Body</p>', ...over });

afterEach(() => {
  delete globalThis.DOMPurify;
});

test('audit list escapes id, frequency and word count', () => {
  const html = renderAuditList([audit({ id: HOSTILE, frequency: HOSTILE, wordCount: HOSTILE })]);

  assert.ok(!html.includes('<b data-x'), 'no stored value becomes markup');
  assert.ok(html.includes(`data-hil-id="${ESCAPED}"`));
  assert.ok(html.includes(`id="hil-preview-${ESCAPED}"`));
  assert.ok(html.includes(`<code>${ESCAPED}</code>`));
  assert.ok(html.includes('&lt;B DATA-X='), 'frequency is upper-cased, then escaped');
});

test('audit buttons carry data attributes instead of inline handlers', () => {
  const html = renderAuditList([audit()]);

  assert.doesNotMatch(html, /\son[a-z]+=/i);
  assert.match(html, /data-hil-action="preview" data-hil-id="audit_1"/);
  assert.match(html, /data-hil-action="approve" data-hil-id="audit_1"/);
});

test('manuscript content is passed through the sanitizer', () => {
  const seen = [];
  globalThis.DOMPurify = { sanitize: (dirty) => { seen.push(dirty); return '<p>clean</p>'; } };

  const html = renderAuditList([audit({ content: '<p>raw manuscript</p>' })]);

  assert.deepEqual(seen, ['<p>raw manuscript</p>']);
  assert.ok(html.includes('<p>clean</p>'));
  assert.ok(!html.includes('raw manuscript'));
});

test('audit list keeps its defaults for missing fields', () => {
  const html = renderAuditList([{ id: 'audit_2' }]);

  assert.match(html, /INSTITUTIONAL TOME/);
  assert.match(html, /0 words/);
  assert.match(html, /No content found\./);
});

/** A click target whose closest() answers like a button, optionally inside a manuscript preview. */
function click(list, { action, id, insidePreview = false }) {
  const button = {
    dataset: { hilAction: action, hilId: id },
    closest: (selector) => {
      if (selector === 'button[data-hil-action]') return button;
      return selector === '[data-hil-preview]' && insidePreview ? {} : null;
    },
  };
  list.onclick({ target: button });
}

function recorder() {
  const calls = [];
  return { calls, actions: { preview: (id) => calls.push(['preview', id]), approve: (id) => calls.push(['approve', id]) } };
}

test('audit clicks run the matching action with the stored id', () => {
  const list = {};
  const { calls, actions } = recorder();
  bindAuditActions(list, actions);

  click(list, { action: 'preview', id: HOSTILE });
  click(list, { action: 'approve', id: 'audit_1' });

  assert.deepEqual(calls, [['preview', HOSTILE], ['approve', 'audit_1']]);
});

test('audit clicks ignore manuscript content, unknown actions and plain areas', () => {
  const list = {};
  const { calls, actions } = recorder();
  bindAuditActions(list, actions);

  click(list, { action: 'approve', id: 'audit_1', insidePreview: true });
  click(list, { action: 'toString', id: 'audit_1' });
  list.onclick({ target: { closest: () => null } });

  assert.deepEqual(calls, []);
});

test('audit list marks every preview so its clicks can be ignored', () => {
  assert.match(renderAuditList([audit()]), /<div id="hil-preview-audit_1" data-hil-preview /);
});

test('calendar escapes day, category, title and hook', () => {
  const item = { day: HOSTILE, category: HOSTILE, title: HOSTILE, hook: HOSTILE };

  const html = renderCalendar({ week1: [item] });

  assert.ok(!html.includes('<b data-x'));
  assert.ok(html.includes(`data-title="${ESCAPED}"`));
  assert.ok(html.includes(`Day ${ESCAPED} · ${ESCAPED}</div>`));
  assert.equal(html.split(ESCAPED).length - 1, 5, 'day, category, hook, and title twice');
});

test('calendar renders four weeks with fallbacks and keeps card clicks', () => {
  const html = renderCalendar({ week1: [{ day: 1 }], week3: [{ day: 15, title: 'Rates & Liquidity' }] });

  for (const label of ['Week 1', 'Week 2', 'Week 3', 'Week 4']) assert.ok(html.includes(label));
  assert.match(html, /Day 1 · Fintech/);
  assert.ok(html.includes('>—</div>'), 'a missing title shows a dash');
  assert.ok(html.includes('data-title="Rates &amp; Liquidity"'));
  assert.equal(html.split('onclick="quickNewPost(this)"').length - 1, 2);
});

test('newsfeed entry escapes stage and message', () => {
  const html = renderNewsfeedEntry('[10:00:00]', HOSTILE, HOSTILE);

  assert.ok(!html.includes('<b data-x'));
  assert.ok(html.includes(`<span class="newsfeed-stage">${ESCAPED}</span>`));
  assert.ok(html.includes(`<span class="newsfeed-msg">${ESCAPED}</span>`));
  assert.ok(html.includes('<span class="newsfeed-ts">[10:00:00]</span>'));
});

test('dispatch status line escapes stage and message', () => {
  const html = renderDispatchStatus(HOSTILE, HOSTILE);

  assert.ok(!html.includes('<b data-x'));
  assert.equal(html, `🛰 <span style="color:var(--gold)">${ESCAPED}</span>: ${ESCAPED}`);
});

test('cluster escapes pillar, description, titles and angles', () => {
  const html = renderCluster({ pillar: HOSTILE, pillar_desc: HOSTILE, clusters: [{ title: HOSTILE, angle: HOSTILE }] }, 'rates');

  assert.ok(!html.includes('<b data-x'));
  assert.ok(html.includes(`data-title="${ESCAPED}"`));
  assert.equal(html.split(ESCAPED).length - 1, 5, 'pillar, description, angle, and title twice');
});

test('cluster falls back to the escaped topic and keeps card clicks', () => {
  const html = renderCluster({ clusters: [{ title: 'UPI' }, { title: 'NBFC' }] }, HOSTILE);

  assert.ok(!html.includes('<b data-x'));
  assert.ok(html.includes(ESCAPED));
  assert.equal(html.split('onclick="quickNewPost(this)"').length - 1, 2);
  assert.doesNotThrow(() => renderCluster({}, 'rates'));
});

test('SEO analysis list escapes strengths and improvements', () => {
  const html = renderAnalysisList({ strengths: [HOSTILE], improvements: [HOSTILE] });

  assert.ok(!html.includes('<b data-x'));
  assert.equal(html.split(`<div class="result-item-title">${ESCAPED}</div>`).length - 1, 2);
});

test('SEO analysis list shows strengths before improvements and tolerates missing lists', () => {
  const html = renderAnalysisList({ strengths: ['Clear title'], improvements: ['Add links'] });

  assert.ok(html.indexOf('Clear title') < html.indexOf('Add links'));
  assert.ok(html.indexOf('✅') < html.indexOf('⚠️'));
  assert.equal(renderAnalysisList({}), '');
});

test('post dropdown escapes post ids and titles', () => {
  const html = renderPostOptions([{ id: HOSTILE, title: HOSTILE, published: true }]);

  assert.ok(!html.includes('<b data-x'));
  assert.ok(html.includes(`<option value="${ESCAPED}">${ESCAPED}</option>`));
});

test('post dropdown lists only published posts, after the placeholder', () => {
  const html = renderPostOptions([{ id: 'a', published: true }, { id: 'b', title: 'Draft', published: false }]);

  assert.equal(html, '<option value="">— Select a post —</option><option value="a">(Untitled)</option>');
  assert.equal(renderPostOptions(undefined), '<option value="">— Select a post —</option>');
});
