const crypto = require('crypto');
const { ShopifyApiError, ShopifyUserError } = require('../shopify/client');
const {
  PRODUCTS_LIST_QUERY,
  PRODUCT_BY_ID_QUERY,
  PRODUCT_VARIANTS_PAGE_QUERY,
  LOCATIONS_QUERY,
} = require('../shopify/queries');
const {
  PRODUCT_CREATE_MUTATION,
  PRODUCT_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_CREATE_MUTATION,
  PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
  INVENTORY_ITEM_UPDATE_MUTATION,
  INVENTORY_ACTIVATE_MUTATION,
  INVENTORY_SET_QUANTITIES_MUTATION,
  INVENTORY_ADJUST_QUANTITIES_MUTATION,
} = require('../shopify/mutations');

function normalizeGid(id, resourceType) {
  const str = String(id).trim();
  if (str.startsWith(`gid://shopify/${resourceType}/`)) {
    return str;
  }
  if (/^\d+$/.test(str)) {
    return `gid://shopify/${resourceType}/${str}`;
  }
  return str;
}

function assertNoUserErrors(operationResult, operationName) {
  const errors = operationResult?.userErrors;
  if (Array.isArray(errors) && errors.length > 0) {
    const message = errors.map((e) => e.message).join('; ');
    throw new ShopifyUserError(`${operationName} failed: ${message}`, errors);
  }
}

function formatVariant(node) {
  const levels = (node.inventoryItem?.inventoryLevels?.edges || []).map(({ node: lvl }) => ({
    locationId: lvl.location?.id || null,
    locationName: lvl.location?.name || null,
    quantities: (lvl.quantities || []).reduce((acc, q) => {
      acc[q.name] = q.quantity;
      return acc;
    }, {}),
  }));

  return {
    id: node.id,
    legacyId: node.legacyResourceId || null,
    title: node.title,
    sku: node.sku || null,
    barcode: node.barcode || null,
    price: node.price,
    compareAtPrice: node.compareAtPrice || null,
    inventoryQuantity: node.inventoryQuantity,
    selectedOptions: node.selectedOptions || [],
    inventoryItem: node.inventoryItem
      ? {
          id: node.inventoryItem.id,
          tracked: Boolean(node.inventoryItem.tracked),
          levels,
        }
      : null,
  };
}

function formatProduct(node, extraVariants = null) {
  const variantNodes = extraVariants || (node.variants?.edges || []).map((e) => e.node);
  return {
    id: node.id,
    legacyId: node.legacyResourceId || null,
    title: node.title,
    handle: node.handle,
    description: node.description,
    descriptionHtml: node.descriptionHtml,
    status: node.status,
    vendor: node.vendor,
    productType: node.productType,
    tags: node.tags || [],
    options: node.options || [],
    variants: variantNodes.map(formatVariant),
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
  };
}

function buildProductOptionsFromVariants(variants) {
  const optionMap = new Map();
  for (const variant of variants) {
    if (!Array.isArray(variant.optionValues)) continue;
    for (const opt of variant.optionValues) {
      if (!opt.optionName || !opt.name) continue;
      if (!optionMap.has(opt.optionName)) {
        optionMap.set(opt.optionName, new Set());
      }
      optionMap.get(opt.optionName).add(String(opt.name));
    }
  }
  return Array.from(optionMap.entries()).map(([name, valuesSet]) => ({
    name,
    values: Array.from(valuesSet).map((v) => ({ name: v })),
  }));
}

class ProductService {
  constructor(shopifyClient, config) {
    this.client = shopifyClient;
    this.config = config;
  }

  async _fetchRemainingVariants(productId, initialVariantsConn) {
    const nodes = (initialVariantsConn?.edges || []).map((e) => e.node);
    let hasNextPage = Boolean(initialVariantsConn?.pageInfo?.hasNextPage);
    let after = initialVariantsConn?.pageInfo?.endCursor || null;

    while (hasNextPage) {
      const data = await this.client.request(
        PRODUCT_VARIANTS_PAGE_QUERY,
        { id: productId, first: 100, after },
        'GetProductVariantsPage'
      );
      const conn = data?.product?.variants;
      if (!conn) break;
      for (const edge of conn.edges || []) {
        nodes.push(edge.node);
      }
      hasNextPage = Boolean(conn.pageInfo?.hasNextPage);
      after = conn.pageInfo?.endCursor || null;
    }

    return nodes;
  }

  async listProducts({ limit = 20, after = null, status = null, search = null } = {}) {
    const queryParts = [];
    if (status) {
      queryParts.push(`status:${status.toUpperCase()}`);
    }
    if (search) {
      const escaped = String(search).replace(/"/g, '\\"').trim();
      if (escaped) {
        queryParts.push(`title:*${escaped}*`);
      }
    }

    const variables = {
      first: limit,
      after: after || null,
      query: queryParts.length > 0 ? queryParts.join(' ') : null,
    };

    const data = await this.client.request(PRODUCTS_LIST_QUERY, variables, 'GetProducts');
    const conn = data.products;

    const products = [];
    for (const edge of conn.edges || []) {
      const node = edge.node;
      let variants = null;
      if (node.variants?.pageInfo?.hasNextPage) {
        variants = await this._fetchRemainingVariants(node.id, node.variants);
      }
      products.push(formatProduct(node, variants));
    }

    return {
      products,
      pagination: {
        limit,
        count: products.length,
        hasNextPage: Boolean(conn.pageInfo?.hasNextPage),
        hasPreviousPage: Boolean(conn.pageInfo?.hasPreviousPage),
        startCursor: conn.pageInfo?.startCursor || null,
        endCursor: conn.pageInfo?.endCursor || null,
      },
    };
  }

  async getProductById(rawId) {
    const id = normalizeGid(rawId, 'Product');
    const data = await this.client.request(PRODUCT_BY_ID_QUERY, { id }, 'GetProductById');
    if (!data?.product) {
      throw new ShopifyApiError(`Product not found: ${id}`, {
        statusCode: 404,
        code: 'PRODUCT_NOT_FOUND',
      });
    }

    let variants = null;
    if (data.product.variants?.pageInfo?.hasNextPage) {
      variants = await this._fetchRemainingVariants(data.product.id, data.product.variants);
    }
    return formatProduct(data.product, variants);
  }

  async listAllLocations() {
    const all = [];
    let hasNextPage = true;
    let after = null;

    while (hasNextPage) {
      const data = await this.client.request(
        LOCATIONS_QUERY,
        { first: 25, after },
        'GetLocations'
      );
      const conn = data.locations;
      for (const edge of conn?.edges || []) {
        all.push(edge.node);
      }
      hasNextPage = Boolean(conn?.pageInfo?.hasNextPage);
      after = conn?.pageInfo?.endCursor || null;
    }

    return all;
  }

  async resolveLocationId(requestedLocationId = null) {
    const candidate = requestedLocationId || this.config.shopify.defaultLocationId;
    if (candidate) {
      return normalizeGid(candidate, 'Location');
    }

    const locations = await this.listAllLocations();
    const preferred =
      locations.find((l) => l.isActive && l.fulfillsOnlineOrders) ||
      locations.find((l) => l.isActive) ||
      locations[0];

    if (!preferred) {
      throw new ShopifyApiError('No active Shopify inventory location found on store.', {
        statusCode: 422,
        code: 'NO_ACTIVE_LOCATION',
      });
    }

    return preferred.id;
  }

  async _ensureTrackedAndSetInventory(inventoryUpdates) {
    const applied = [];

    for (const item of inventoryUpdates) {
      const locationId = await this.resolveLocationId(item.locationId);

      if (!item.alreadyTracked) {
        const trackRes = await this.client.request(
          INVENTORY_ITEM_UPDATE_MUTATION,
          { id: item.inventoryItemId, input: { tracked: true } },
          'UpdateInventoryItem'
        );
        assertNoUserErrors(trackRes.inventoryItemUpdate, 'inventoryItemUpdate');
      }

      if (!item.alreadyStockedAtLocation) {
        const activateRes = await this.client.request(
          INVENTORY_ACTIVATE_MUTATION,
          {
            inventoryItemId: item.inventoryItemId,
            locationId,
            idempotencyKey: crypto.randomUUID(),
          },
          'ActivateInventoryAtLocation'
        );
        assertNoUserErrors(activateRes.inventoryActivate, 'inventoryActivate');
      }

      const idempotencyKey = item.idempotencyKey || crypto.randomUUID();
      if (item.mode === 'adjust') {
        const adjustRes = await this.client.request(
          INVENTORY_ADJUST_QUANTITIES_MUTATION,
          {
            idempotencyKey,
            input: {
              name: 'available',
              reason: item.reason || 'correction',
              referenceDocumentUri: item.referenceDocumentUri || 'gid://app/ProductApi/Update',
              changes: [
                {
                  inventoryItemId: item.inventoryItemId,
                  locationId,
                  delta: item.delta,
                },
              ],
            },
          },
          'AdjustInventoryQuantities'
        );
        assertNoUserErrors(adjustRes.inventoryAdjustQuantities, 'inventoryAdjustQuantities');
        applied.push({
          mode: 'adjust',
          inventoryItemId: item.inventoryItemId,
          locationId,
          idempotencyKey,
          adjustmentGroup: adjustRes.inventoryAdjustQuantities.inventoryAdjustmentGroup,
        });
      } else {
        const setRes = await this.client.request(
          INVENTORY_SET_QUANTITIES_MUTATION,
          {
            idempotencyKey,
            input: {
              name: 'available',
              reason: item.reason || 'correction',
              referenceDocumentUri: item.referenceDocumentUri || 'gid://app/ProductApi/Set',
              quantities: [
                {
                  inventoryItemId: item.inventoryItemId,
                  locationId,
                  quantity: item.quantity,
                  changeFromQuantity:
                    item.changeFromQuantity !== undefined ? item.changeFromQuantity : null,
                },
              ],
            },
          },
          'SetInventoryQuantities'
        );
        assertNoUserErrors(setRes.inventorySetQuantities, 'inventorySetQuantities');
        applied.push({
          mode: 'set',
          inventoryItemId: item.inventoryItemId,
          locationId,
          idempotencyKey,
          adjustmentGroup: setRes.inventorySetQuantities.inventoryAdjustmentGroup,
        });
      }
    }

    return applied;
  }

  async createProduct(payload) {
    const productInput = {
      title: payload.title,
      ...(payload.descriptionHtml !== undefined
        ? { descriptionHtml: payload.descriptionHtml }
        : payload.description !== undefined
          ? { descriptionHtml: payload.description }
          : {}),
      ...(payload.vendor !== undefined ? { vendor: payload.vendor } : {}),
      ...(payload.productType !== undefined ? { productType: payload.productType } : {}),
      ...(Array.isArray(payload.tags) ? { tags: payload.tags } : {}),
      ...(payload.status ? { status: payload.status.toUpperCase() } : {}),
    };

    const incomingVariants = Array.isArray(payload.variants) ? payload.variants : [];
    const hasCustomOptions = incomingVariants.some(
      (v) => Array.isArray(v.optionValues) && v.optionValues.length > 0
    );

    if (hasCustomOptions) {
      productInput.productOptions = buildProductOptionsFromVariants(incomingVariants);
    }

    const createData = await this.client.request(
      PRODUCT_CREATE_MUTATION,
      { product: productInput },
      'CreateProduct'
    );
    assertNoUserErrors(createData.productCreate, 'productCreate');

    const createdProduct = createData.productCreate.product;
    const defaultVariant = createdProduct.variants?.edges?.[0]?.node || null;

    let inventoryTargets = [];

    if (hasCustomOptions && incomingVariants.length > 0) {
      const bulkVariants = incomingVariants.map((v) => ({
        price: v.price !== undefined ? String(v.price) : undefined,
        compareAtPrice:
          v.compareAtPrice !== undefined && v.compareAtPrice !== null
            ? String(v.compareAtPrice)
            : undefined,
        barcode: v.barcode,
        optionValues: v.optionValues.map((o) => ({
          optionName: o.optionName,
          name: String(o.name),
        })),
        inventoryItem: {
          ...(v.sku ? { sku: v.sku } : {}),
          tracked: v.tracked !== undefined ? Boolean(v.tracked) : v.inventoryQuantity !== undefined,
        },
      }));

      const bulkRes = await this.client.request(
        PRODUCT_VARIANTS_BULK_CREATE_MUTATION,
        {
          productId: createdProduct.id,
          strategy: 'REMOVE_STANDALONE_VARIANT',
          variants: bulkVariants,
        },
        'CreateProductVariantsBulk'
      );
      assertNoUserErrors(bulkRes.productVariantsBulkCreate, 'productVariantsBulkCreate');

      const createdVariants = bulkRes.productVariantsBulkCreate.productVariants || [];
      createdVariants.forEach((cv, idx) => {
        const src = incomingVariants[idx];
        if (src && src.inventoryQuantity !== undefined) {
          inventoryTargets.push({
            inventoryItemId: cv.inventoryItem.id,
            alreadyTracked: Boolean(cv.inventoryItem.tracked),
            alreadyStockedAtLocation: false,
            locationId: src.locationId || payload.locationId || null,
            quantity: Number(src.inventoryQuantity),
            changeFromQuantity: null,
            mode: 'set',
            reason: 'correction',
          });
        }
      });
    } else if (defaultVariant) {
      const single = incomingVariants[0] || {
        price: payload.price,
        compareAtPrice: payload.compareAtPrice,
        sku: payload.sku,
        barcode: payload.barcode,
        tracked: payload.tracked,
        inventoryQuantity: payload.inventoryQuantity,
        locationId: payload.locationId,
      };

      const needsVariantUpdate =
        single.price !== undefined ||
        single.compareAtPrice !== undefined ||
        single.sku !== undefined ||
        single.barcode !== undefined ||
        single.tracked !== undefined ||
        single.inventoryQuantity !== undefined;

      if (needsVariantUpdate) {
        const bulkUpdateRes = await this.client.request(
          PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
          {
            productId: createdProduct.id,
            variants: [
              {
                id: defaultVariant.id,
                ...(single.price !== undefined ? { price: String(single.price) } : {}),
                ...(single.compareAtPrice !== undefined
                  ? {
                      compareAtPrice:
                        single.compareAtPrice === null ? null : String(single.compareAtPrice),
                    }
                  : {}),
                ...(single.barcode !== undefined ? { barcode: single.barcode } : {}),
                inventoryItem: {
                  ...(single.sku !== undefined ? { sku: single.sku } : {}),
                  tracked:
                    single.tracked !== undefined
                      ? Boolean(single.tracked)
                      : single.inventoryQuantity !== undefined,
                },
              },
            ],
          },
          'UpdateProductVariantsBulk'
        );
        assertNoUserErrors(bulkUpdateRes.productVariantsBulkUpdate, 'productVariantsBulkUpdate');

        const updatedVariant =
          bulkUpdateRes.productVariantsBulkUpdate.productVariants?.[0] || defaultVariant;
        if (single.inventoryQuantity !== undefined) {
          inventoryTargets.push({
            inventoryItemId: updatedVariant.inventoryItem.id,
            alreadyTracked: Boolean(updatedVariant.inventoryItem.tracked),
            alreadyStockedAtLocation: false,
            locationId: single.locationId || payload.locationId || null,
            quantity: Number(single.inventoryQuantity),
            changeFromQuantity: null,
            mode: 'set',
            reason: 'correction',
          });
        }
      }
    }

    const inventoryUpdates =
      inventoryTargets.length > 0
        ? await this._ensureTrackedAndSetInventory(inventoryTargets)
        : [];

    const finalProduct = await this.getProductById(createdProduct.id);
    return {
      product: finalProduct,
      inventoryUpdates,
    };
  }

  async updateProduct(rawId, payload) {
    const existing = await this.getProductById(rawId);

    const productFields = { id: existing.id };
    let hasProductChanges = false;

    if (payload.title !== undefined) {
      productFields.title = payload.title;
      hasProductChanges = true;
    }
    if (payload.descriptionHtml !== undefined) {
      productFields.descriptionHtml = payload.descriptionHtml;
      hasProductChanges = true;
    } else if (payload.description !== undefined) {
      productFields.descriptionHtml = payload.description;
      hasProductChanges = true;
    }
    if (payload.vendor !== undefined) {
      productFields.vendor = payload.vendor;
      hasProductChanges = true;
    }
    if (payload.productType !== undefined) {
      productFields.productType = payload.productType;
      hasProductChanges = true;
    }
    if (Array.isArray(payload.tags)) {
      productFields.tags = payload.tags;
      hasProductChanges = true;
    }
    if (payload.status !== undefined) {
      productFields.status = payload.status.toUpperCase();
      hasProductChanges = true;
    }

    if (hasProductChanges) {
      const updateRes = await this.client.request(
        PRODUCT_UPDATE_MUTATION,
        { product: productFields },
        'UpdateProduct'
      );
      assertNoUserErrors(updateRes.productUpdate, 'productUpdate');
    }

    let variantsToUpdate = [];
    if (Array.isArray(payload.variants) && payload.variants.length > 0) {
      variantsToUpdate = payload.variants.map((v) => {
        const targetId = v.id
          ? normalizeGid(v.id, 'ProductVariant')
          : existing.variants.length === 1
            ? existing.variants[0].id
            : null;
        if (!targetId) {
          throw new ShopifyApiError(
            'Variant id is required when updating a multi-variant product.',
            { statusCode: 400, code: 'VARIANT_ID_REQUIRED' }
          );
        }
        const entry = { id: targetId };
        if (v.price !== undefined) entry.price = String(v.price);
        if (v.compareAtPrice !== undefined) {
          entry.compareAtPrice = v.compareAtPrice === null ? null : String(v.compareAtPrice);
        }
        if (v.barcode !== undefined) entry.barcode = v.barcode;
        if (v.sku !== undefined || v.tracked !== undefined) {
          entry.inventoryItem = {
            ...(v.sku !== undefined ? { sku: v.sku } : {}),
            ...(v.tracked !== undefined ? { tracked: Boolean(v.tracked) } : {}),
          };
        }
        return entry;
      });
    } else if (
      payload.price !== undefined ||
      payload.compareAtPrice !== undefined ||
      payload.sku !== undefined
    ) {
      if (existing.variants.length !== 1) {
        throw new ShopifyApiError(
          'Top-level price/compareAtPrice/sku shorthand only works for single-variant products; pass variants[] with ids instead.',
          { statusCode: 400, code: 'VARIANT_ID_REQUIRED' }
        );
      }
      const entry = { id: existing.variants[0].id };
      if (payload.price !== undefined) entry.price = String(payload.price);
      if (payload.compareAtPrice !== undefined) {
        entry.compareAtPrice =
          payload.compareAtPrice === null ? null : String(payload.compareAtPrice);
      }
      if (payload.sku !== undefined) {
        entry.inventoryItem = { sku: payload.sku };
      }
      variantsToUpdate.push(entry);
    }

    if (variantsToUpdate.length > 0) {
      const varRes = await this.client.request(
        PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
        { productId: existing.id, variants: variantsToUpdate },
        'UpdateProductVariantsBulk'
      );
      assertNoUserErrors(varRes.productVariantsBulkUpdate, 'productVariantsBulkUpdate');
    }

    const rawInventoryOps = Array.isArray(payload.inventory)
      ? payload.inventory
      : payload.inventory
        ? [payload.inventory]
        : [];

    const resolvedInventoryOps = await Promise.all(
      rawInventoryOps.map(async (op) => {
        let variant = null;
        if (op.variantId) {
          const vGid = normalizeGid(op.variantId, 'ProductVariant');
          variant = existing.variants.find((v) => v.id === vGid);
          if (!variant) {
            throw new ShopifyApiError(`Variant ${vGid} does not belong to product ${existing.id}`, {
              statusCode: 404,
              code: 'VARIANT_NOT_FOUND',
            });
          }
        } else if (!op.inventoryItemId) {
          if (existing.variants.length !== 1) {
            throw new ShopifyApiError(
              'variantId or inventoryItemId is required in inventory update for multi-variant products.',
              { statusCode: 400, code: 'INVENTORY_TARGET_REQUIRED' }
            );
          }
          variant = existing.variants[0];
        } else {
          const itemGid = normalizeGid(op.inventoryItemId, 'InventoryItem');
          variant = existing.variants.find((v) => v.inventoryItem?.id === itemGid) || null;
        }

        const inventoryItemId = op.inventoryItemId
          ? normalizeGid(op.inventoryItemId, 'InventoryItem')
          : variant?.inventoryItem?.id;

        if (!inventoryItemId) {
          throw new ShopifyApiError('Unable to resolve inventoryItemId for inventory operation.', {
            statusCode: 400,
            code: 'INVENTORY_ITEM_NOT_FOUND',
          });
        }

        const locationId = await this.resolveLocationId(op.locationId || payload.locationId);
        const alreadyStockedAtLocation = Boolean(
          variant?.inventoryItem?.levels?.some((lvl) => lvl.locationId === locationId)
        );

        const mode = op.mode === 'adjust' || op.delta !== undefined ? 'adjust' : 'set';

        return {
          mode,
          inventoryItemId,
          alreadyTracked: Boolean(variant?.inventoryItem?.tracked),
          alreadyStockedAtLocation,
          locationId,
          quantity: op.quantity !== undefined ? Number(op.quantity) : undefined,
          delta: op.delta !== undefined ? Number(op.delta) : undefined,
          changeFromQuantity:
            op.changeFromQuantity !== undefined ? op.changeFromQuantity : null,
          reason: op.reason,
          referenceDocumentUri: op.referenceDocumentUri,
          idempotencyKey: op.idempotencyKey,
        };
      })
    );

    const inventoryUpdates =
      resolvedInventoryOps.length > 0
        ? await this._ensureTrackedAndSetInventory(resolvedInventoryOps)
        : [];

    const updatedProduct = await this.getProductById(existing.id);
    return {
      product: updatedProduct,
      inventoryUpdates,
    };
  }
}

module.exports = {
  ProductService,
  normalizeGid,
};
