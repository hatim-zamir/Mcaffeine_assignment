const state = {
  page: 1,
  limit: 20,
  totalPages: 1,
};

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildFilterParams() {
  const params = new URLSearchParams();
  const storeId = document.getElementById('FilterStore').value;
  const category = document.getElementById('FilterCategory').value;
  const action = document.getElementById('FilterAction').value;
  const actorType = document.getElementById('FilterActorType').value;
  const search = document.getElementById('FilterSearch').value.trim();
  const from = document.getElementById('FilterFrom').value;
  const to = document.getElementById('FilterTo').value;
  const onlyUnknown = document.getElementById('FilterUnknownOnly').checked;
  const outsideOnly = document.getElementById('FilterOutsideOnly').checked;

  if (storeId) params.set('storeId', storeId);
  if (category) params.set('category', category);
  if (action) params.set('action', action);
  if (actorType) params.set('actorType', actorType);
  if (search) params.set('search', search);
  if (from) params.set('from', new Date(from).toISOString());
  if (to) params.set('to', new Date(to).toISOString());
  if (onlyUnknown) params.set('onlyUnknownActor', 'true');
  if (outsideOnly) params.set('outsideWindow', 'true');
  return params;
}

function updateExportLink() {
  const params = buildFilterParams();
  const qs = params.toString();
  document.getElementById('BtnExportCsv').href = qs
    ? `/api/activities/export?${qs}`
    : '/api/activities/export';
}

async function loadSummary() {
  const res = await fetch('/api/activities/summary');
  const data = await res.json();
  document.getElementById('KpiTotal').textContent = data.totalActivities;
  document.getElementById('KpiStores').textContent = data.connectedStores;
  document.getElementById('KpiUnknown').textContent = data.unknownActorCount;
  document.getElementById('KpiOutside').textContent = data.outsideWindowCount;
  document.getElementById('KpiDlq').textContent = data.dlqCount;
}

async function loadStores() {
  const res = await fetch('/api/stores');
  const data = await res.json();
  const container = document.getElementById('StoresList');
  const select = document.getElementById('FilterStore');
  const currentSelected = select.value;

  select.innerHTML = '<option value="">All stores</option>';
  for (const s of data.stores) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = `${s.storeName} (${s.shopDomain})`;
    select.appendChild(opt);
  }
  select.value = currentSelected;

  if (data.stores.length === 0) {
    container.innerHTML =
      '<p class="muted">No stores connected yet. Click <strong>+ Connect Store</strong> or <strong>Simulate Multi-Store Demo</strong>.</p>';
    return;
  }

  container.innerHTML = data.stores
    .map(
      (s) => `
      <div class="store-card">
        <div class="store-card__top">
          <div>
            <strong>${escapeHtml(s.storeName)}</strong>
            <span class="subline">${escapeHtml(s.shopDomain)}</span>
          </div>
          <span class="pill ${s.installationStatus === 'connected' ? 'pill--ok' : 'pill--warn'}">
            ${escapeHtml(s.installationStatus)}
          </span>
        </div>
        <div class="muted">
          Activities: <strong>${s.activityCount}</strong> &middot;
          Window: ${escapeHtml(s.approvedWindowStartIst)}–${escapeHtml(s.approvedWindowEndIst)} IST
          ${s.lastSyncedAtIst ? `<br/>Last synced: ${escapeHtml(s.lastSyncedAtIst)}` : ''}
        </div>
        <div class="store-card__actions">
          <button class="btn btn--outline btn--sm" data-sync-store="${escapeHtml(s.id)}">
            Sync Live Shopify Events
          </button>
        </div>
      </div>`
    )
    .join('');

  container.querySelectorAll('[data-sync-store]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Syncing...';
      try {
        const syncRes = await fetch(`/api/stores/${btn.dataset.syncStore}/sync-events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ limit: 25 }),
        });
        const syncJson = await syncRes.json();
        if (!syncRes.ok) {
          alert(`Sync failed: ${syncJson.error?.message || syncRes.statusText}`);
        } else {
          await refreshAll();
          alert(`Synced ${syncJson.fetchedCount} Shopify events (${syncJson.importedCount} new).`);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sync Live Shopify Events';
      }
    });
  });
}

function renderActorBadge(item) {
  if (item.actorType === 'unknown' || item.attributionStatus === 'missing') {
    return `<span class="pill pill--warn">Unknown / Missing</span><span class="subline">${escapeHtml(item.actorName)}</span>`;
  }
  const badgeClass =
    item.actorType === 'staff'
      ? 'pill--ok'
      : item.actorType === 'deployment_pipeline'
        ? 'pill--info'
        : '';
  return `<span class="pill ${badgeClass}">${escapeHtml(item.actorType)}</span><span class="subline">${escapeHtml(item.actorName)}</span>`;
}

async function loadActivities() {
  updateExportLink();
  const params = buildFilterParams();
  params.set('page', String(state.page));
  params.set('limit', String(state.limit));

  const res = await fetch(`/api/activities?${params.toString()}`);
  const data = await res.json();
  const tbody = document.getElementById('ActivitiesBody');

  state.totalPages = data.pagination.totalPages;
  document.getElementById('PageIndicator').textContent = `Page ${data.pagination.page} of ${data.pagination.totalPages}`;
  document.getElementById('PaginationSummary').textContent = `${data.pagination.total} total record(s)`;
  document.getElementById('BtnPrevPage').disabled = data.pagination.page <= 1;
  document.getElementById('BtnNextPage').disabled = data.pagination.page >= data.pagination.totalPages;

  if (data.activities.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">No activity logs match the current filters.</td></tr>';
    return;
  }

  tbody.innerHTML = data.activities
    .map(
      (item) => `
      <tr data-activity-id="${escapeHtml(item.id)}">
        <td>
          <strong>${escapeHtml(item.eventTimestampIst)}</strong>
          ${item.ingestionLagMs !== null ? `<span class="subline">Lag: ${Math.round(item.ingestionLagMs / 1000)}s</span>` : ''}
        </td>
        <td>
          <strong>${escapeHtml(item.storeName)}</strong>
          <span class="subline">${escapeHtml(item.shopDomain)}</span>
        </td>
        <td>
          <span class="pill">${escapeHtml(item.category)}</span>
          <span class="subline">${escapeHtml(item.action)}</span>
        </td>
        <td>
          <strong>${escapeHtml(item.resourceName)}</strong>
          <span class="subline">${escapeHtml(item.description)}</span>
        </td>
        <td>${renderActorBadge(item)}</td>
        <td><span class="pill">${escapeHtml(item.source)}</span></td>
        <td>
          <span class="pill ${item.diffStatus === 'captured' ? 'pill--ok' : ''}">Diff: ${escapeHtml(item.diffStatus)}</span>
          ${item.outsideDeploymentWindow ? '<span class="pill pill--alert">Outside Window</span>' : ''}
        </td>
      </tr>`
    )
    .join('');

  tbody.querySelectorAll('[data-activity-id]').forEach((row) => {
    row.addEventListener('click', () => openDetailDrawer(row.dataset.activityId));
  });
}

function buildDiffHtml(item) {
  if (item.changedFields.length === 0 && !item.previousValues && !item.updatedValues) {
    return `<p class="muted">${escapeHtml(item.diffNote || 'Before/after values unavailable from event source.')}</p>`;
  }

  const keys = new Set([
    ...(item.changedFields || []),
    ...Object.keys(item.previousValues || {}),
    ...Object.keys(item.updatedValues || {}),
  ]);

  if (keys.size === 0) {
    return `<p class="muted">${escapeHtml(item.diffNote || 'No field changes recorded.')}</p>`;
  }

  const rows = Array.from(keys)
    .map((key) => {
      const prev = item.previousValues ? item.previousValues[key] : undefined;
      const next = item.updatedValues ? item.updatedValues[key] : undefined;
      return `
        <tr>
          <td><strong>${escapeHtml(key)}</strong></td>
          <td class="diff-before">${prev !== undefined ? escapeHtml(typeof prev === 'object' ? JSON.stringify(prev) : prev) : '<em>N/A</em>'}</td>
          <td class="diff-after">${next !== undefined ? escapeHtml(typeof next === 'object' ? JSON.stringify(next) : next) : '<em>N/A</em>'}</td>
        </tr>`;
    })
    .join('');

  return `
    <p class="muted">${escapeHtml(item.diffNote || '')}</p>
    <table class="diff-table">
      <thead><tr><th>Field</th><th>Previous Value</th><th>Updated Value</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

async function openDetailDrawer(id) {
  const res = await fetch(`/api/activities/${encodeURIComponent(id)}`);
  const { activity: item } = await res.json();
  const drawer = document.getElementById('DetailDrawer');
  const content = document.getElementById('DrawerContent');

  content.innerHTML = `
    <div class="meta-grid">
      <div><strong>Store:</strong><br/>${escapeHtml(item.storeName)} (${escapeHtml(item.shopDomain)})</div>
      <div><strong>Category / Action:</strong><br/>${escapeHtml(item.category)} / ${escapeHtml(item.action)}</div>
      <div><strong>Resource:</strong><br/>${escapeHtml(item.resourceName)} (${escapeHtml(item.resourceId)})</div>
      <div><strong>Source / Surface:</strong><br/>${escapeHtml(item.source)}</div>
      <div><strong>Actor:</strong><br/>${escapeHtml(item.actorName)} (${escapeHtml(item.actorType)} — ${escapeHtml(item.attributionStatus)})</div>
      <div><strong>Deployment Window:</strong><br/>${item.outsideDeploymentWindow ? '<span class="pill pill--alert">Outside Approved IST Window</span>' : '<span class="pill pill--ok">Within Window</span>'}</div>
      <div><strong>Event Time (IST):</strong><br/>${escapeHtml(item.eventTimestampIst)}</div>
      <div><strong>Event Time (UTC):</strong><br/>${escapeHtml(item.eventTimestampUtc)}</div>
      <div><strong>Ingested At (IST):</strong><br/>${escapeHtml(item.receivedAtIst)}</div>
      <div><strong>Ingestion Lag:</strong><br/>${item.ingestionLagMs !== null ? `${item.ingestionLagMs} ms` : 'N/A'}</div>
    </div>
    <div>
      <h3>Before / After Field Diff</h3>
      ${buildDiffHtml(item)}
    </div>
    <div>
      <h3>Normalized Metadata</h3>
      <pre class="json-box">${escapeHtml(JSON.stringify(item.metadata, null, 2))}</pre>
    </div>
  `;

  drawer.hidden = false;
}

async function refreshAll() {
  await Promise.all([loadSummary(), loadStores(), loadActivities()]);
}

function initSse() {
  const badge = document.getElementById('SseStatus');
  const es = new EventSource('/api/events/stream');
  es.onopen = () => {
    badge.textContent = 'Live stream connected';
    badge.classList.add('sse-pill--live');
  };
  es.onmessage = (evt) => {
    const msg = JSON.parse(evt.data);
    if (msg.type === 'activity_created') {
      refreshAll();
    }
  };
  es.onerror = () => {
    badge.textContent = 'Stream reconnecting...';
    badge.classList.remove('sse-pill--live');
  };
}

document.addEventListener('DOMContentLoaded', () => {
  refreshAll();
  initSse();

  const filterIds = [
    'FilterStore',
    'FilterCategory',
    'FilterAction',
    'FilterActorType',
    'FilterSearch',
    'FilterFrom',
    'FilterTo',
    'FilterUnknownOnly',
    'FilterOutsideOnly',
  ];
  filterIds.forEach((id) => {
    const el = document.getElementById(id);
    const evt = id === 'FilterSearch' ? 'input' : 'change';
    el.addEventListener(evt, () => {
      state.page = 1;
      loadActivities();
    });
  });

  document.getElementById('BtnResetFilters').addEventListener('click', () => {
    document.getElementById('FilterForm').reset();
    state.page = 1;
    loadActivities();
  });

  document.getElementById('BtnPrevPage').addEventListener('click', () => {
    if (state.page > 1) {
      state.page -= 1;
      loadActivities();
    }
  });

  document.getElementById('BtnNextPage').addEventListener('click', () => {
    if (state.page < state.totalPages) {
      state.page += 1;
      loadActivities();
    }
  });

  document.getElementById('BtnCloseDrawer').addEventListener('click', () => {
    document.getElementById('DetailDrawer').hidden = true;
  });
  document.getElementById('DrawerBackdrop').addEventListener('click', () => {
    document.getElementById('DetailDrawer').hidden = true;
  });

  const modal = document.getElementById('ConnectModal');
  document.getElementById('BtnOpenConnect').addEventListener('click', () => {
    modal.hidden = false;
  });
  document.getElementById('BtnCloseModal').addEventListener('click', () => {
    modal.hidden = true;
  });
  document.getElementById('ModalBackdrop').addEventListener('click', () => {
    modal.hidden = true;
  });

  document.getElementById('ConnectStoreForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const payload = Object.fromEntries(formData.entries());
    const msgEl = document.getElementById('ConnectFormMsg');
    msgEl.textContent = '';

    const res = await fetch('/api/stores/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      msgEl.textContent = json.error?.message || 'Failed to connect store.';
      return;
    }
    modal.hidden = true;
    e.target.reset();
    await refreshAll();
  });

  document.getElementById('BtnSimulate').addEventListener('click', async () => {
    const btn = document.getElementById('BtnSimulate');
    btn.disabled = true;
    try {
      await fetch('/api/demo/simulate', { method: 'POST' });
      await refreshAll();
    } finally {
      btn.disabled = false;
    }
  });
});
