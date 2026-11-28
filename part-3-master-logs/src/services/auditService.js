const crypto = require('crypto');
const { encryptSecretObject, decryptSecretObject } = require('../utils/crypto');
const { formatIst, toIsoUtc } = require('../utils/time');
const {
  normalizeWebhookActivity,
  normalizeGraphQLEvent,
  normalizeDeploymentActivity,
} = require('./normalizerService');
const { fetchStoreEvents } = require('./shopifyEventsClient');

function normalizeDomain(domain) {
  return String(domain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function safeJsonParse(str, fallback = null) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function formatActivityRow(row) {
  if (!row) return null;
  const changedFields = safeJsonParse(row.changed_fields_json, []);
  const previousValues = safeJsonParse(row.previous_values_json, null);
  const updatedValues = safeJsonParse(row.updated_values_json, null);
  const metadata = safeJsonParse(row.metadata_json, {});

  const eventMs = new Date(row.event_timestamp_utc).getTime();
  const receivedMs = new Date(row.received_at_utc).getTime();
  const ingestionLagMs =
    !Number.isNaN(eventMs) && !Number.isNaN(receivedMs)
      ? Math.max(0, receivedMs - eventMs)
      : null;

  return {
    id: row.id,
    storeId: row.store_id,
    storeName: row.store_name,
    shopDomain: row.shop_domain,
    sourceEventId: row.source_event_id,
    resourceType: row.resource_type,
    category: row.category,
    resourceId: row.resource_id,
    resourceName: row.resource_name,
    action: row.action,
    description: row.description,
    actorId: row.actor_id,
    actorName: row.actor_name,
    actorType: row.actor_type,
    attributionStatus: row.attribution_status,
    source: row.source,
    changedFields,
    previousValues,
    updatedValues,
    diffStatus: row.diff_status,
    diffNote: row.diff_note,
    outsideDeploymentWindow: Boolean(row.outside_deployment_window),
    eventTimestampUtc: row.event_timestamp_utc,
    eventTimestampIst: formatIst(row.event_timestamp_utc),
    receivedAtUtc: row.received_at_utc,
    receivedAtIst: formatIst(row.received_at_utc),
    ingestionLagMs,
    metadata,
  };
}

class AuditService {
  constructor({ db, config, queue, sseBroadcast = null, fetchImpl = globalThis.fetch }) {
    this.db = db;
    this.config = config;
    this.queue = queue;
    this.sseBroadcast = sseBroadcast || (() => {});
    this.fetch = fetchImpl;
  }

  connectStore(payload) {
    const shopDomain = normalizeDomain(payload.shopDomain);
    if (!shopDomain) {
      const err = new Error('shopDomain is required (e.g. my-store.myshopify.com).');
      err.statusCode = 400;
      throw err;
    }

    const existing = this.db.get(`SELECT * FROM stores WHERE shop_domain = ?`, [shopDomain]);
    const id = existing ? existing.id : crypto.randomUUID();
    const nowUtc = new Date().toISOString();

    const credentialsObj = {
      clientId: payload.clientId || '',
      clientSecret: payload.clientSecret || '',
      adminAccessToken: payload.adminAccessToken || '',
      webhookSecret: payload.webhookSecret || payload.clientSecret || '',
    };

    const encrypted = encryptSecretObject(credentialsObj, this.config.encryptionKey);
    const authMode = credentialsObj.adminAccessToken ? 'static_token' : 'client_credentials';
    const tokenRef = `enc:aes-256-gcm:${id.slice(0, 8)}`;

    const storeName = payload.storeName || shopDomain.replace('.myshopify.com', '');
    const winStart = payload.approvedWindowStartIst || this.config.approvedWindowStartIst;
    const winEnd = payload.approvedWindowEndIst || this.config.approvedWindowEndIst;

    if (existing) {
      this.db.run(
        `UPDATE stores
         SET store_name = ?, installation_status = 'connected', auth_mode = ?,
             encrypted_credentials = ?, token_reference = ?,
             approved_window_start_ist = ?, approved_window_end_ist = ?
         WHERE id = ?`,
        [storeName, authMode, encrypted, tokenRef, winStart, winEnd, id]
      );
    } else {
      this.db.run(
        `INSERT INTO stores (
          id, store_name, shop_domain, installation_status, auth_mode,
          encrypted_credentials, token_reference, approved_window_start_ist,
          approved_window_end_ist, connected_at_utc
        ) VALUES (?, ?, ?, 'connected', ?, ?, ?, ?, ?, ?)`,
        [id, storeName, shopDomain, authMode, encrypted, tokenRef, winStart, winEnd, nowUtc]
      );
    }

    return this.getStoreSummaryById(id);
  }

  getStoreSummaryById(id) {
    const row = this.db.get(`SELECT * FROM stores WHERE id = ?`, [id]);
    if (!row) return null;
    return this._formatStoreRow(row);
  }

  getStoreByDomain(domain) {
    return this.db.get(`SELECT * FROM stores WHERE shop_domain = ?`, [normalizeDomain(domain)]);
  }

  getStoreCredentials(storeRow) {
    return decryptSecretObject(storeRow.encrypted_credentials, this.config.encryptionKey);
  }

  listStores() {
    const rows = this.db.all(`SELECT * FROM stores ORDER BY connected_at_utc DESC`);
    return rows.map((r) => this._formatStoreRow(r));
  }

  disconnectStore(id) {
    const row = this.db.get(`SELECT * FROM stores WHERE id = ?`, [id]);
    if (!row) {
      const err = new Error('Store not found.');
      err.statusCode = 404;
      throw err;
    }
    this.db.run(
      `UPDATE stores SET installation_status = 'disconnected' WHERE id = ?`,
      [id]
    );
    return this.getStoreSummaryById(id);
  }

  _formatStoreRow(row) {
    const counts = this.db.get(
      `SELECT COUNT(*) AS activity_count FROM activities WHERE store_id = ?`,
      [row.id]
    );
    return {
      id: row.id,
      storeName: row.store_name,
      shopDomain: row.shop_domain,
      installationStatus: row.installation_status,
      authMode: row.auth_mode,
      tokenReference: row.token_reference,
      approvedWindowStartIst: row.approved_window_start_ist,
      approvedWindowEndIst: row.approved_window_end_ist,
      connectedAtUtc: row.connected_at_utc,
      connectedAtIst: formatIst(row.connected_at_utc),
      lastSyncedAtUtc: row.last_synced_at_utc,
      lastSyncedAtIst: row.last_synced_at_utc ? formatIst(row.last_synced_at_utc) : null,
      activityCount: Number(counts?.activity_count || 0),
    };
  }

  _upsertActor(activity) {
    if (!activity.actorName || activity.actorType === 'unknown') return;
    const now = activity.receivedAtUtc;
    const existing = this.db.get(
      `SELECT id FROM actors WHERE store_id = ? AND display_name = ? AND actor_type = ?`,
      [activity.storeId, activity.actorName, activity.actorType]
    );
    if (existing) {
      this.db.run(`UPDATE actors SET last_seen_utc = ? WHERE id = ?`, [now, existing.id]);
      return;
    }
    this.db.run(
      `INSERT INTO actors (id, store_id, external_actor_id, display_name, actor_type, metadata_json, first_seen_utc, last_seen_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        crypto.randomUUID(),
        activity.storeId,
        activity.actorId || null,
        activity.actorName,
        activity.actorType,
        JSON.stringify({ source: activity.source }),
        now,
        now,
      ]
    );
  }

  saveActivity(activity, currentSnapshot = null) {
    const existing = this.db.get(
      `SELECT * FROM activities WHERE store_id = ? AND source_event_id = ?`,
      [activity.storeId, activity.sourceEventId]
    );
    if (existing) {
      return { created: false, activity: formatActivityRow(existing) };
    }

    const id = crypto.randomUUID();
    this.db.run(
      `INSERT INTO activities (
        id, store_id, shop_domain, store_name, source_event_id,
        resource_type, category, resource_id, resource_name, action, description,
        actor_id, actor_name, actor_type, attribution_status, source,
        changed_fields_json, previous_values_json, updated_values_json,
        diff_status, diff_note, outside_deployment_window,
        event_timestamp_utc, received_at_utc, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        activity.storeId,
        activity.shopDomain,
        activity.storeName,
        activity.sourceEventId,
        activity.resourceType,
        activity.category,
        activity.resourceId,
        activity.resourceName,
        activity.action,
        activity.description,
        activity.actorId || null,
        activity.actorName,
        activity.actorType,
        activity.attributionStatus,
        activity.source,
        JSON.stringify(activity.changedFields || []),
        activity.previousValues ? JSON.stringify(activity.previousValues) : null,
        activity.updatedValues ? JSON.stringify(activity.updatedValues) : null,
        activity.diffStatus,
        activity.diffNote || null,
        activity.outsideDeploymentWindow ? 1 : 0,
        activity.eventTimestampUtc,
        activity.receivedAtUtc,
        JSON.stringify(activity.metadata || {}),
      ]
    );

    this._upsertActor(activity);

    // Out-of-order guard: only advance snapshot if this event is newer than stored snapshot
    if (currentSnapshot && activity.action !== 'deleted') {
      const existingSnap = this.db.get(
        `SELECT updated_at_utc FROM resource_snapshots WHERE store_id = ? AND resource_type = ? AND resource_id = ?`,
        [activity.storeId, activity.resourceType, activity.resourceId]
      );
      if (!existingSnap || activity.eventTimestampUtc >= existingSnap.updated_at_utc) {
        this.db.run(
          `INSERT INTO resource_snapshots (store_id, resource_type, resource_id, snapshot_json, updated_at_utc)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (store_id, resource_type, resource_id) DO UPDATE SET
             snapshot_json = excluded.snapshot_json,
             updated_at_utc = excluded.updated_at_utc`,
          [
            activity.storeId,
            activity.resourceType,
            activity.resourceId,
            JSON.stringify(currentSnapshot),
            activity.eventTimestampUtc,
          ]
        );
      }
    } else if (activity.action === 'deleted') {
      this.db.run(
        `DELETE FROM resource_snapshots WHERE store_id = ? AND resource_type = ? AND resource_id = ?`,
        [activity.storeId, activity.resourceType, activity.resourceId]
      );
    }

    const inserted = formatActivityRow(
      this.db.get(`SELECT * FROM activities WHERE id = ?`, [id])
    );
    this.sseBroadcast({ type: 'activity_created', activity: inserted });
    return { created: true, activity: inserted };
  }

  enqueueDelivery({ store, topic, deliveryId, payload, kind }) {
    const existing = this.db.get(
      `SELECT id, processing_status FROM webhook_deliveries
       WHERE shop_domain = ? AND topic = ? AND delivery_id = ?`,
      [store.shop_domain, topic, deliveryId]
    );
    if (existing) {
      return { duplicate: true, deliveryId, processingStatus: existing.processing_status };
    }

    const rowId = crypto.randomUUID();
    const receivedAtUtc = new Date().toISOString();

    this.db.run(
      `INSERT INTO webhook_deliveries (
        id, store_id, shop_domain, topic, delivery_id, received_at_utc,
        processing_status, retry_count, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?)`,
      [rowId, store.id, store.shop_domain, topic, deliveryId, receivedAtUtc, JSON.stringify(payload)]
    );

    this.queue.enqueue({
      deliveryRowId: rowId,
      kind,
      storeId: store.id,
      topic,
      deliveryId,
      payload,
      receivedAtUtc,
    });

    return { duplicate: false, deliveryId, deliveryRowId: rowId, processingStatus: 'queued' };
  }

  processQueuedJob(job) {
    if (job.payload?._simulateFailure) {
      throw new Error('Simulated downstream transient processing failure for DLQ testing');
    }

    const store = this.db.get(`SELECT * FROM stores WHERE id = ?`, [job.storeId]);
    if (!store) {
      throw new Error(`Store ${job.storeId} not found`);
    }

    if (job.kind === 'deployment') {
      const activity = normalizeDeploymentActivity({
        store,
        payload: job.payload,
        deliveryId: job.deliveryId,
        receivedAtUtc: job.receivedAtUtc,
      });
      const res = this.saveActivity(activity, null);
      return res.activity;
    }

    const resourceId = String(
      job.payload.admin_graphql_api_id || job.payload.id || job.payload.inventory_item_id || 'unknown'
    );
    const resourceType = String(job.topic).split('/')[0]?.replace(/s$/, '') || 'resource';
    const snapRow = this.db.get(
      `SELECT snapshot_json FROM resource_snapshots WHERE store_id = ? AND resource_type = ? AND resource_id = ?`,
      [store.id, resourceType, resourceId]
    );
    const previousSnapshot = snapRow ? safeJsonParse(snapRow.snapshot_json, null) : null;

    const { activity, currentSnapshot } = normalizeWebhookActivity({
      store,
      topic: job.topic,
      deliveryId: job.deliveryId,
      payload: job.payload,
      receivedAtUtc: job.receivedAtUtc,
      previousSnapshot,
    });

    const res = this.saveActivity(activity, currentSnapshot);
    return res.activity;
  }

  async syncStoreEvents(storeId, limit = 25) {
    const store = this.db.get(`SELECT * FROM stores WHERE id = ?`, [storeId]);
    if (!store) {
      const err = new Error('Store not found.');
      err.statusCode = 404;
      throw err;
    }

    const credentials = this.getStoreCredentials(store);
    if (!credentials.adminAccessToken && (!credentials.clientId || !credentials.clientSecret)) {
      const err = new Error('Store does not have API credentials configured for GraphQL sync.');
      err.statusCode = 400;
      throw err;
    }

    const eventNodes = await fetchStoreEvents({
      shopDomain: store.shop_domain,
      apiVersion: this.config.shopifyApiVersion,
      credentials,
      limit,
      fetchImpl: this.fetch,
    });

    const receivedAtUtc = new Date().toISOString();
    let importedCount = 0;

    for (const node of eventNodes) {
      const normalized = normalizeGraphQLEvent({ store, eventNode: node, receivedAtUtc });
      const saved = this.saveActivity(normalized, null);
      if (saved.created) importedCount += 1;
    }

    this.db.run(`UPDATE stores SET last_synced_at_utc = ? WHERE id = ?`, [
      receivedAtUtc,
      store.id,
    ]);

    return {
      storeId: store.id,
      shopDomain: store.shop_domain,
      fetchedCount: eventNodes.length,
      importedCount,
      syncedAtIst: formatIst(receivedAtUtc),
    };
  }

  _buildActivityWhere(filters = {}) {
    const clauses = [];
    const params = [];

    if (filters.storeId) {
      clauses.push(`store_id = ?`);
      params.push(filters.storeId);
    }
    if (filters.category) {
      clauses.push(`category = ?`);
      params.push(filters.category);
    }
    if (filters.action) {
      clauses.push(`action = ?`);
      params.push(filters.action);
    }
    if (filters.actorType) {
      clauses.push(`actor_type = ?`);
      params.push(filters.actorType);
    }
    if (filters.onlyUnknownActor === true || filters.onlyUnknownActor === 'true') {
      clauses.push(`actor_type = 'unknown'`);
    }
    if (filters.outsideWindow === true || filters.outsideWindow === 'true') {
      clauses.push(`outside_deployment_window = 1`);
    }
    if (filters.from) {
      clauses.push(`event_timestamp_utc >= ?`);
      params.push(toIsoUtc(filters.from));
    }
    if (filters.to) {
      clauses.push(`event_timestamp_utc <= ?`);
      params.push(toIsoUtc(filters.to));
    }
    if (filters.search) {
      const term = `%${String(filters.search).trim()}%`;
      clauses.push(`(resource_name LIKE ? OR resource_id LIKE ? OR description LIKE ? OR actor_name LIKE ?)`);
      params.push(term, term, term, term);
    }

    return {
      whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
      params,
    };
  }

  queryActivities(filters = {}) {
    const page = Math.max(1, Number(filters.page || 1));
    const limit = Math.max(1, Math.min(100, Number(filters.limit || 25)));
    const offset = (page - 1) * limit;

    const { whereSql, params } = this._buildActivityWhere(filters);

    const totalRow = this.db.get(`SELECT COUNT(*) AS total FROM activities ${whereSql}`, params);
    const total = Number(totalRow?.total || 0);

    const rows = this.db.all(
      `SELECT * FROM activities ${whereSql}
       ORDER BY event_timestamp_utc DESC, received_at_utc DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return {
      activities: rows.map(formatActivityRow),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  getActivityById(id) {
    const row = this.db.get(`SELECT * FROM activities WHERE id = ?`, [id]);
    return formatActivityRow(row);
  }

  getSummary() {
    const totalActivities = Number(
      this.db.get(`SELECT COUNT(*) AS c FROM activities`)?.c || 0
    );
    const connectedStores = Number(
      this.db.get(`SELECT COUNT(*) AS c FROM stores WHERE installation_status = 'connected'`)?.c || 0
    );
    const unknownActorCount = Number(
      this.db.get(`SELECT COUNT(*) AS c FROM activities WHERE actor_type = 'unknown'`)?.c || 0
    );
    const outsideWindowCount = Number(
      this.db.get(`SELECT COUNT(*) AS c FROM activities WHERE outside_deployment_window = 1`)?.c || 0
    );
    const dlqCount = Number(
      this.db.get(`SELECT COUNT(*) AS c FROM webhook_deliveries WHERE processing_status = 'dead_letter'`)?.c || 0
    );

    const byCategory = this.db.all(
      `SELECT category, COUNT(*) AS count FROM activities GROUP BY category ORDER BY count DESC`
    );
    const byStore = this.db.all(
      `SELECT store_id AS storeId, store_name AS storeName, shop_domain AS shopDomain, COUNT(*) AS count
       FROM activities GROUP BY store_id ORDER BY count DESC`
    );

    return {
      totalActivities,
      connectedStores,
      unknownActorCount,
      outsideWindowCount,
      dlqCount,
      byCategory,
      byStore,
    };
  }

  exportCsv(filters = {}) {
    const { whereSql, params } = this._buildActivityWhere(filters);
    const rows = this.db.all(
      `SELECT * FROM activities ${whereSql} ORDER BY event_timestamp_utc DESC LIMIT 2000`,
      params
    );

    const escapeCsv = (val) => {
      const str = String(val ?? '');
      if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const headers = [
      'ID',
      'Store Name',
      'Shop Domain',
      'Category',
      'Action',
      'Resource Type',
      'Resource ID',
      'Resource Name',
      'Description',
      'Actor Name',
      'Actor Type',
      'Attribution Status',
      'Source',
      'Changed Fields',
      'Outside Window',
      'Event Timestamp (IST)',
      'Event Timestamp (UTC)',
      'Received At (IST)',
    ];

    const lines = [headers.join(',')];
    for (const r of rows) {
      const item = formatActivityRow(r);
      lines.push(
        [
          item.id,
          item.storeName,
          item.shopDomain,
          item.category,
          item.action,
          item.resourceType,
          item.resourceId,
          item.resourceName,
          item.description,
          item.actorName,
          item.actorType,
          item.attributionStatus,
          item.source,
          item.changedFields.join('|'),
          item.outsideDeploymentWindow ? 'YES' : 'NO',
          item.eventTimestampIst,
          item.eventTimestampUtc,
          item.receivedAtIst,
        ]
          .map(escapeCsv)
          .join(',')
      );
    }

    return lines.join('\r\n');
  }

  listDlq() {
    return this.db.all(
      `SELECT id, store_id, shop_domain, topic, delivery_id, received_at_utc, processing_status, retry_count, error_summary
       FROM webhook_deliveries
       WHERE processing_status = 'dead_letter'
       ORDER BY received_at_utc DESC LIMIT 100`
    );
  }

  retryDlq(deliveryRowId) {
    const row = this.db.get(`SELECT * FROM webhook_deliveries WHERE id = ?`, [deliveryRowId]);
    if (!row) {
      const err = new Error('Dead-letter record not found.');
      err.statusCode = 404;
      throw err;
    }
    const payload = safeJsonParse(row.payload_json, {});
    delete payload._simulateFailure;

    this.db.run(
      `UPDATE webhook_deliveries SET processing_status = 'queued', error_summary = NULL WHERE id = ?`,
      [row.id]
    );

    this.queue.enqueue({
      deliveryRowId: row.id,
      kind: row.topic === 'theme/deployment' ? 'deployment' : 'shopify',
      storeId: row.store_id,
      topic: row.topic,
      deliveryId: row.delivery_id,
      payload,
      receivedAtUtc: row.received_at_utc,
      attempt: 0,
    });

    return { requeued: true, deliveryRowId: row.id };
  }

  async simulateMultiStoreDemo() {
    const storeA = this.connectStore({
      storeName: 'Mcaffeine Flagship IN',
      shopDomain: 'mcaffeine-flagship-demo.myshopify.com',
      webhookSecret: 'demo_secret_a',
      approvedWindowStartIst: '09:00',
      approvedWindowEndIst: '21:00',
    });
    const storeB = this.connectStore({
      storeName: 'Mcaffeine Global Test',
      shopDomain: 'mcaffeine-global-demo.myshopify.com',
      webhookSecret: 'demo_secret_b',
      approvedWindowStartIst: '09:00',
      approvedWindowEndIst: '21:00',
    });

    const rowA = this.getStoreByDomain(storeA.shopDomain);
    const rowB = this.getStoreByDomain(storeB.shopDomain);

    const now = Date.now();
    const isoOffset = (minsAgo) => new Date(now - minsAgo * 60_000).toISOString();

    // 1. Product created (captures initial snapshot)
    this.enqueueDelivery({
      store: rowA,
      topic: 'products/create',
      deliveryId: `sim-prod-create-${now}`,
      kind: 'shopify',
      payload: {
        id: 77001,
        title: 'Naked & Raw Coffee Body Scrub',
        status: 'active',
        vendor: 'mCaffeine',
        product_type: 'Body Care',
        handle: 'coffee-body-scrub',
        tags: 'coffee, body-care',
        variants: [{ id: 88001, title: '100g', price: '449.00', compare_at_price: '499.00', sku: 'MC-SCRUB-100', inventory_quantity: 120 }],
        created_at: isoOffset(45),
        updated_at: isoOffset(45),
        _actor: { name: 'Riya Sharma (Merchandiser)', type: 'staff', id: 'staff_104' },
      },
    });
    await this.queue.flush();

    // 2. Product updated via webhook (computes before/after diff against snapshot; unknown actor!)
    this.enqueueDelivery({
      store: rowA,
      topic: 'products/update',
      deliveryId: `sim-prod-update-${now}`,
      kind: 'shopify',
      payload: {
        id: 77001,
        title: 'Naked & Raw Coffee Body Scrub (Value Pack)',
        status: 'active',
        vendor: 'mCaffeine',
        product_type: 'Body Care',
        handle: 'coffee-body-scrub',
        tags: 'coffee, body-care, bestseller',
        variants: [{ id: 88001, title: '100g', price: '399.00', compare_at_price: '499.00', sku: 'MC-SCRUB-100', inventory_quantity: 95 }],
        updated_at: isoOffset(25),
      },
    });

    // 3. Collection created on Store B
    this.enqueueDelivery({
      store: rowB,
      topic: 'collections/create',
      deliveryId: `sim-col-create-${now}`,
      kind: 'shopify',
      payload: {
        id: 55010,
        title: 'Monsoon Glow Routine',
        handle: 'monsoon-glow',
        sort_order: 'best-selling',
        updated_at: isoOffset(18),
        _actor: { name: 'Merchandising Sync App', type: 'app', id: 'app_merch_sync' },
      },
    });

    // 4. Discount updated on Store A (unknown actor from webhook)
    this.enqueueDelivery({
      store: rowA,
      topic: 'discounts/update',
      deliveryId: `sim-disc-upd-${now}`,
      kind: 'shopify',
      payload: {
        id: 33022,
        title: 'CAFFEINE20',
        status: 'ACTIVE',
        value: '-20.0%',
        updated_at: isoOffset(12),
      },
    });

    // 5. CI/CD theme deployment at the most recent 02:30 AM IST (outside 09:00-21:00 IST window)
    const lateIstUtc = new Date(now);
    lateIstUtc.setUTCHours(21, 0, 0, 0); // 21:00 UTC = 02:30 AM IST
    if (lateIstUtc.getTime() > now) {
      lateIstUtc.setUTCDate(lateIstUtc.getUTCDate() - 1);
    }
    this.enqueueDelivery({
      store: rowB,
      topic: 'theme/deployment',
      deliveryId: `sim-deploy-${now}`,
      kind: 'deployment',
      payload: {
        commit_sha: 'a94f12e8b4c9d1122',
        previous_commit: '7c10be39a001',
        branch: 'main',
        author: 'hatim-dev (via GitHub Actions)',
        target_theme: 'Horizon Production v2',
        theme_id: '192837465',
        changed_files: [
          'sections/multipurpose-listing.liquid',
          'assets/section-multipurpose-listing.css',
        ],
        ci_provider: 'GitHub Actions',
        commit_message: 'feat: deploy multipurpose listing carousel section',
        timestamp: lateIstUtc.toISOString(),
      },
    });

    await this.queue.flush();
    return { simulated: true, stores: [storeA.shopDomain, storeB.shopDomain], eventsQueued: 5 };
  }
}

module.exports = { AuditService, formatActivityRow, normalizeDomain };
