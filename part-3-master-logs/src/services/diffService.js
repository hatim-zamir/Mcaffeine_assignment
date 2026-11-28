function extractResourceSnapshot(resourceType, payload) {
  if (!payload || typeof payload !== 'object') return null;

  switch (resourceType) {
    case 'product':
      return {
        title: payload.title ?? null,
        status: payload.status ?? null,
        vendor: payload.vendor ?? null,
        product_type: payload.product_type ?? null,
        handle: payload.handle ?? null,
        tags: payload.tags ?? null,
        variants: Array.isArray(payload.variants)
          ? payload.variants.map((v) => ({
              id: v.id ? String(v.id) : null,
              title: v.title ?? null,
              price: v.price ?? null,
              compare_at_price: v.compare_at_price ?? null,
              sku: v.sku ?? null,
              inventory_quantity: v.inventory_quantity ?? null,
            }))
          : [],
      };
    case 'collection':
      return {
        title: payload.title ?? null,
        handle: payload.handle ?? null,
        published_at: payload.published_at ?? null,
        sort_order: payload.sort_order ?? null,
        rules_count: Array.isArray(payload.rules) ? payload.rules.length : null,
      };
    case 'discount':
      return {
        title: payload.title ?? payload.code ?? null,
        status: payload.status ?? null,
        value: payload.value ?? null,
        starts_at: payload.starts_at ?? null,
        ends_at: payload.ends_at ?? null,
      };
    case 'theme':
      return {
        name: payload.name ?? null,
        role: payload.role ?? null,
        theme_store_id: payload.theme_store_id ?? null,
        processing: payload.processing ?? null,
      };
    case 'page':
    case 'article':
      return {
        title: payload.title ?? null,
        handle: payload.handle ?? null,
        published_at: payload.published_at ?? null,
      };
    default:
      return payload;
  }
}

function computeSnapshotDiff({ action, previousSnapshot, currentSnapshot }) {
  if (action === 'created') {
    return {
      changedFields: currentSnapshot ? Object.keys(currentSnapshot) : [],
      previousValues: null,
      updatedValues: currentSnapshot || null,
      diffStatus: currentSnapshot ? 'captured' : 'unavailable',
      diffNote: currentSnapshot
        ? 'Initial state captured upon creation.'
        : 'Source did not include field values.',
    };
  }

  if (action === 'deleted') {
    return {
      changedFields: previousSnapshot ? Object.keys(previousSnapshot) : [],
      previousValues: previousSnapshot || null,
      updatedValues: null,
      diffStatus: previousSnapshot ? 'partial' : 'unavailable',
      diffNote: previousSnapshot
        ? 'Previous state recovered from last stored snapshot before deletion.'
        : 'Unavailable — Shopify delete webhooks provide only the deleted resource ID and no prior snapshot existed.',
    };
  }

  if (!previousSnapshot || !currentSnapshot) {
    return {
      changedFields: [],
      previousValues: null,
      updatedValues: currentSnapshot || null,
      diffStatus: 'unavailable',
      diffNote:
        'Unavailable — ordinary Shopify update webhooks omit prior values and no previous snapshot existed in the audit store.',
    };
  }

  const keys = new Set([
    ...Object.keys(previousSnapshot),
    ...Object.keys(currentSnapshot),
  ]);
  const changedFields = [];
  const previousValues = {};
  const updatedValues = {};

  for (const key of keys) {
    const prevVal = previousSnapshot[key] ?? null;
    const nextVal = currentSnapshot[key] ?? null;
    if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
      changedFields.push(key);
      previousValues[key] = prevVal;
      updatedValues[key] = nextVal;
    }
  }

  if (changedFields.length === 0) {
    return {
      changedFields: [],
      previousValues: {},
      updatedValues: {},
      diffStatus: 'captured',
      diffNote: 'No tracked snapshot fields differed from prior snapshot (change may be in untracked fields such as metafields or media).',
    };
  }

  return {
    changedFields,
    previousValues,
    updatedValues,
    diffStatus: 'captured',
    diffNote: 'Before/after values computed by comparing against prior stored resource snapshot.',
  };
}

module.exports = {
  extractResourceSnapshot,
  computeSnapshotDiff,
};
