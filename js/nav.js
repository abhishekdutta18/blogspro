// ═══════════════════════════════════════════════
// nav.js — Navigation, view switching
// ═══════════════════════════════════════════════
import { state }                   from './state.js';
import { loadAll, renderPostsTable, loadIntelligence } from './posts.js';
import { loadUsers }               from './users.js?v=vps1';
import { loadSubscribers }         from './subscribers.js?v=vps2';
import { populateAnalyzeSelect }   from './seo-page.js';
import { clearEditor }             from './editor.js';
import { closeAIDrawer }           from './ai-drawer.js';
import { loadAdminAccount }        from './admin-account.js';
import { loadProfile }             from './profile.js?v=vps2';

export function showView(name) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const viewEl = document.getElementById(`view-${name}`);
  if (viewEl) viewEl.classList.add('active');

  document.querySelectorAll('.nav-item[data-view]').forEach(i => {
    if (i.dataset.view === name) i.classList.add('active');
  });

  // Per-view load hooks
  if (name === 'posts')        renderPostsTable(state.allPosts, 'allPostsBody');
  if (name === 'intelligence') { loadIntelligence(); if (window.updateSwarmTelemetry) window.updateSwarmTelemetry(); }
  if (name === 'users')        loadUsers();
  if (name === 'account')      loadAdminAccount();
  if (name === 'profile')      loadProfile();
  if (name === 'subscribers-list') loadSubscribers();
  if (name === 'seotools')     populateAnalyzeSelect();

  // Float button + drawer: only show on editor view
  const floatBtn = document.getElementById('aiFloatBtn');
  if (floatBtn) {
    if (name === 'editor') {
      floatBtn.classList.remove('hidden');
    } else {
      floatBtn.classList.add('hidden');
      const drawer = document.getElementById('aiDrawer');
      if (drawer?.classList.contains('open')) closeAIDrawer();
    }
  }
}

export function initNav() {
  // Expose globally for inline onclick handlers
  window.showView = showView;

  document.getElementById('sidebar')?.addEventListener('click', e => {
    const item = e.target.closest('.nav-item[data-view]');
    if (!item) return;
    if (item.dataset.clear) clearEditor();
    showView(item.dataset.view);
    if (window.innerWidth < 900) toggleSidebar();
  });
}

export function toggleSidebar() {
  document.getElementById('sidebar')?.classList.toggle('open');
  document.getElementById('sideOverlay')?.classList.toggle('open');
}
window.toggleSidebar = toggleSidebar;
