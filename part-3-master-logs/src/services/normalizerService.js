const { extractResourceSnapshot, computeSnapshotDiff } = require('./diffService');
const { toIsoUtc, isOutsideApprovedWindowIst } = require('../utils/time');

const TOPIC_MAP = {
  'products/create': { category: 'products', resourceType: 'product', action: 'created' },
  'products/update': { category: 'products', resourceType: 'product', action: 'updated' },
  'products/delete': { category: 'products', resourceType: 'product', action: 'deleted' },
  'inventory_levels/update': { category: 'products', resourceType: 'inventory_level', action: 'updated' },
  'collections/create': { category: 'collections', resourceType: 'collection', action: 'created' },
  'collections/update': { category: 'collections', resourceType: 'collection', action: 'updated' },
  'collections/delete': { category: 'collections', resourceType: 'collection', action: 'deleted' },
  'discounts/create': { category: 'discounts', resourceType: 'discount', action: 'created' },
  'discounts/update': { category: 'discounts', resourceType: 'discount', action: 'updated' },
  'discounts/delete': { category: 'discounts', resourceType: 'discount', action: 'deleted' },
  'themes/create': { category: 'themes_and_code', resourceType: 'theme', action: 'created' },
  'themes/publish': { category: 'themes_and_code', resourceType: 'theme', action: 'published' },
  'themes/update': { category: 'themes_and_code', resourceType: 'theme', action: 'updated' },
  'themes/delete': { category: 'themes_and_code', resourceType: 'theme', action: 'deleted' },
  'pages/create': { category: 'pages', resourceType: 'page', action: 'created' },
  'pages/update': { category: 'pages', resourceType: 'page', action: 'updated' },
  'articles/create': { category: 'blogs_and_articles', resourceType: 'article', action: 'created' },
  'articles/update': { category: 'blogs_and_articles', resourceType: 'article', action: 'updated' },
};

function mapSubjectTypeToCategory(subjectType = '') {
  const upper = String(subjectType).toUpperCase();
  if (upper.includes('PRODUCT') || upper.includes('INVENTORY')) {
    return { category: 'products', resourceType: 'product' };
  }
  if (upper.includes('COLLECTION')) {
    return { category: 'collections', resourceType: 'collection' };
  }
  if (upper.includes('DISCOUNT') || upper.includes('PRICE_RULE')) {
    return { category: 'discounts', resourceType: 'discount' };
  }
  if (upper.includes('THEME')) {
    return { category: 'themes_and_code', resourceType: 'theme' };
  }
  if (upper.includes('PAGE')) {
    return { category: 'pages', resourceType: 'page' };
  }
  if (upper.includes('ARTICLE') || upper.includes('BLOG')) {
    return { category: 'blogs_and_articles', resourceType: 'article' };
  }
  return { category: 'store_settings', resourceType: upper.toLowerCase() || 'store' };
}

function normalizeWebhookActivity({ store, topic, deliveryId, payload, receivedAtUtc, previousSnapshot }) {
  const mapping = TOPIC_MAP[topic] || {
    category: 'store_settings',
    resourceType: String(topic).split('/')[0] || 'resource',
    action: String(topic).split('/')[1] || 'updated',
  };

  const resourceId = String(
    payload.admin_graphql_api_id || payload.id || payload.inventory_item_id || 'unknown'
  );
  const resourceName = String(
    payload.title || payload.name || payload.code || `${mapping.resourceType} #${resourceId}`
  );

  const currentSnapshot =
    mapping.action === 'deleted'
      ? null
      : extractResourceSnapshot(mapping.resourceType, payload);

  const diff = computeSnapshotDiff({
    action: mapping.action,
    previousSnapshot,
    currentSnapshot,
  });

  const eventTimestampUtc = toIsoUtc(payload.updated_at || payload.created_at || receivedAtUtc);

  // Key Part 3.5 requirement: never fabricate actor attribution when webhook omits it
  const hasExplicitActor = Boolean(payload._actor?.name);
  const actorName = hasExplicitActor
    ? payload._actor.name
    : 'Unknown / not supplied by webhook';
  const actorType = hasExplicitActor ? payload._actor.type || 'staff' : 'unknown';
  const actorId = hasExplicitActor ? payload._actor.id || null : null;
  const attributionStatus = hasExplicitActor ? 'verified' : 'missing';

  const description =
    diff.changedFields.length > 0 && mapping.action === 'updated'
      ? `${mapping.resourceType} "${resourceName}" updated (${diff.changedFields.join(', ')})`
      : `${mapping.resourceType} "${resourceName}" ${mapping.action}`;

  return {
    activity: {
      storeId: store.id,
      shopDomain: store.shop_domain,
      storeName: store.store_name,
      sourceEventId: `webhook:${deliveryId}`,
      resourceType: mapping.resourceType,
      category: mapping.category,
      resourceId,
      resourceName,
      action: mapping.action,
      description,
      actorId,
      actorName,
      actorType,
      attributionStatus,
      source: 'Shopify Webhook',
      changedFields: diff.changedFields,
      previousValues: diff.previousValues,
      updatedValues: diff.updatedValues,
      diffStatus: diff.diffStatus,
      diffNote: diff.diffNote,
      outsideDeploymentWindow: isOutsideApprovedWindowIst(
        eventTimestampUtc,
        store.approved_window_start_ist,
        store.approved_window_end_ist
      ),
      eventTimestampUtc,
      receivedAtUtc,
      metadata: { topic, deliveryId },
    },
    currentSnapshot,
  };
}

function normalizeGraphQLEvent({ store, eventNode, receivedAtUtc }) {
  const { category, resourceType } = mapSubjectTypeToCategory(eventNode.subjectType);
  const rawAction = String(eventNode.action || 'updated').toLowerCase();
  const action =
    rawAction === 'create'
      ? 'created'
      : rawAction === 'destroy'
        ? 'deleted'
        : rawAction === 'publish'
          ? 'published'
          : rawAction;

  let actorType = 'unknown';
  let actorName = 'Unknown / not supplied by Shopify Event';
  let attributionStatus = 'missing';

  if (eventNode.attributeToApp && eventNode.appTitle) {
    actorType = 'app';
    actorName = eventNode.appTitle;
    attributionStatus = 'verified';
  } else if (eventNode.attributeToUser) {
    actorType = 'staff';
    actorName = eventNode.author || 'Shopify Admin Staff (name redacted by API)';
    attributionStatus = eventNode.author ? 'verified' : 'partial';
  } else if (eventNode.author) {
    actorType = 'api_integration';
    actorName = eventNode.author;
    attributionStatus = 'partial';
  }

  const subjectId = eventNode.subject?.id || eventNode.id;
  const subjectTitle = eventNode.subject?.title || eventNode.message || `${resourceType} ${subjectId}`;
  const eventTimestampUtc = toIsoUtc(eventNode.createdAt);

  return {
    storeId: store.id,
    shopDomain: store.shop_domain,
    storeName: store.store_name,
    sourceEventId: `graphql_event:${eventNode.id}`,
    resourceType,
    category,
    resourceId: String(subjectId),
    resourceName: String(subjectTitle).slice(0, 140),
    action,
    description: eventNode.message || `${resourceType} ${action}`,
    actorId: null,
    actorName,
    actorType,
    attributionStatus,
    source: eventNode.attributeToApp ? 'Shopify App / API' : 'Shopify Admin Events API',
    changedFields: [],
    previousValues: null,
    updatedValues: null,
    diffStatus: 'unavailable',
    diffNote:
      'Shopify Admin BasicEvent supplies action/actor summary but does not include full before/after field payloads.',
    outsideDeploymentWindow: isOutsideApprovedWindowIst(
      eventTimestampUtc,
      store.approved_window_start_ist,
      store.approved_window_end_ist
    ),
    eventTimestampUtc,
    receivedAtUtc,
    metadata: {
      shopifyEventId: eventNode.id,
      subjectType: eventNode.subjectType,
      appTitle: eventNode.appTitle || null,
      attributeToUser: Boolean(eventNode.attributeToUser),
      attributeToApp: Boolean(eventNode.attributeToApp),
    },
  };
}

function normalizeDeploymentActivity({ store, payload, deliveryId, receivedAtUtc }) {
  const commitSha = payload.commit_sha || payload.after || 'unknown-sha';
  const shortSha = String(commitSha).slice(0, 7);
  const branch = payload.branch || String(payload.ref || 'main').replace(/^refs\/heads\//, '');
  const author = payload.author || payload.pusher?.name || 'CI/CD Pipeline';
  const targetTheme = payload.target_theme || payload.theme_name || 'Live Theme';
  const changedFiles = Array.isArray(payload.changed_files) ? payload.changed_files : [];
  const eventTimestampUtc = toIsoUtc(payload.timestamp || receivedAtUtc);

  return {
    storeId: store.id,
    shopDomain: store.shop_domain,
    storeName: store.store_name,
    sourceEventId: `deployment:${deliveryId || commitSha}`,
    resourceType: 'theme_code',
    category: 'themes_and_code',
    resourceId: String(payload.theme_id || targetTheme),
    resourceName: `${targetTheme} (${branch}@${shortSha})`,
    action: 'deployed',
    description: `CI/CD deployed ${changedFiles.length || 'theme'} file(s) on branch "${branch}" (${shortSha}) to ${targetTheme}`,
    actorId: payload.author_email || null,
    actorName: author,
    actorType: 'deployment_pipeline',
    attributionStatus: 'verified',
    source: payload.ci_provider || 'CI/CD Pipeline',
    changedFields: changedFiles,
    previousValues: payload.previous_commit ? { commit_sha: payload.previous_commit } : null,
    updatedValues: {
      commit_sha: commitSha,
      branch,
      target_theme: targetTheme,
      changed_files: changedFiles,
    },
    diffStatus: 'captured',
    diffNote: 'Deployment commit metadata and changed file list supplied by CI/CD webhook.',
    outsideDeploymentWindow: isOutsideApprovedWindowIst(
      eventTimestampUtc,
      store.approved_window_start_ist,
      store.approved_window_end_ist
    ),
    eventTimestampUtc,
    receivedAtUtc,
    metadata: {
      repository: payload.repository || null,
      workflowUrl: payload.workflow_url || null,
      commitMessage: payload.commit_message || null,
    },
  };
}

module.exports = {
  TOPIC_MAP,
  normalizeWebhookActivity,
  normalizeGraphQLEvent,
  normalizeDeploymentActivity,
};
