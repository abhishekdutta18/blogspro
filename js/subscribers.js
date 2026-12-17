// ═══════════════════════════════════════════════
// subscribers.js — Subscriber list management (Proxy-based)
// ═══════════════════════════════════════════════
import { api } from './services/api.js?v=vps1';
import { showToast } from './config.js';
import { state } from './state.js';
import { subscriberRowsHtml, subscribersCsv } from './subscribers-view.js';
import { bindRowActions } from './row-actions.js';
import { isSubscribed } from './subscriber-lookup.js';

export async function loadSubscribers() {
  const tbody = document.getElementById('subsTableBody');
  if (!tbody) return;
  try {
    const subs = await api.data.getAll('subscribers');
    state.allSubs = (subs || []).sort((a, b) => {
        const aMs = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const bMs = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return bMs - aMs;
    });
    const label = document.getElementById('subCountLabel');
    if (label) label.textContent = `${state.allSubs.length} subscriber${state.allSubs.length!==1?'s':''}`;
    renderSubs(state.allSubs);
  } catch(e) {
    console.error('[Subscribers] Load failed:', e);
    tbody.innerHTML = `<tr><td colspan="4"><div class="table-empty">Subscribers unavailable. Please retry.</div></td></tr>`;
  }
}

function renderSubs(subs) {
  const tbody = document.getElementById('subsTableBody');
  if (!tbody) return;
  if (!subs.length) { tbody.innerHTML=`<tr><td colspan="4"><div class="table-empty">No subscribers yet.</div></td></tr>`; return; }
  tbody.innerHTML = subscriberRowsHtml(subs);
  bindRowActions(tbody, { remove: deleteSub });
}

window.filterSubs  = (q) => renderSubs(state.allSubs.filter(s=>s.email?.toLowerCase().includes(q.toLowerCase())));
async function deleteSub(id) {
  if (!confirm('Remove this subscriber?')) return;
  try {
    await api.data.delete('subscribers', id);
    state.allSubs = state.allSubs.filter(s=>s.id!==id);
    renderSubs(state.allSubs);
    const label = document.getElementById('subCountLabel');
    if (label) label.textContent = `${state.allSubs.length} subscriber${state.allSubs.length!==1?'s':''}`;
    showToast('Subscriber removed.','success');
  } catch(e) { showToast('Failed: '+e.message,'error'); }
}
window.addSubscriberManual = async () => {
  const input = document.getElementById('addSubEmail');
  const status = document.getElementById('addSubStatus');
  const email = input?.value.trim().toLowerCase();
  if (!email || !input.checkValidity() || !email.includes('@')) {
    showToast('Please enter a valid email.', 'error');
    return;
  }
  try {
    if (await isSubscribed(api.data, email)) {
      showToast('That address is already subscribed.', 'error');
      return;
    }
    await api.data.save('subscribers', email, { email, source: 'admin', status: 'active', createdAt: new Date().toISOString() });
    input.value = '';
    if (status) status.textContent = `✓ Added ${email}`;
    showToast('Subscriber added.', 'success');
    await loadSubscribers();
  } catch (e) {
    showToast('Failed to add subscriber: ' + e.message, 'error');
  }
};

window.loadSubscriberAnalytics = async () => {
  try {
    const all = await api.data.getAll('subscribers');
    const active = (all || []).filter(s => s.status !== 'unsubscribed');
    const totalEl = document.getElementById('totalSubscribers');
    const activeEl = document.getElementById('activeSubscribers');
    const lastEl = document.getElementById('statsLastUpdated');
    if (totalEl) totalEl.textContent = (all || []).length;
    if (activeEl) activeEl.textContent = active.length;
    if (lastEl) lastEl.textContent = new Date().toLocaleTimeString('en-IN');
  } catch (e) {
    showToast('Failed to load stats: ' + e.message, 'error');
  }
};

window.exportSubscribers = () => {
  if (!state.allSubs?.length) { showToast('No subscribers to export.','error'); return; }
  const csv  = subscribersCsv(state.allSubs);
  const blob = new Blob([csv],{type:'text/csv'});
  const a    = Object.assign(document.createElement('a'),{href:URL.createObjectURL(blob),download:'subscribers.csv'});
  a.click(); URL.revokeObjectURL(a.href);
  showToast('CSV downloaded!','success');
};
