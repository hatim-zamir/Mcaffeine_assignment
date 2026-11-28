const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../src/config/env');
const { ShopifyGraphQLClient } = require('../src/shopify/client');
const { ProductService } = require('../src/services/productService');
const { redactObject } = require('../src/utils/logger');

function makeConfig() {
  return loadConfig({
    storeDomain: 'test-store.myshopify.com',
    adminAccessToken: 'shpat_test_secret_token',
    apiVersion: '2026-10',
    webhookSecret: 'whsec_test_secret',
    maxRetries: 2,
    requestTimeoutMs: 5000,
  });
}

test('ShopifyGraphQLClient retries on HTTP 429 and succeeds', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        ok: false,
        status: 429,
        headers: new Map([['retry-after', '0.01']]),
        json: async () => ({}),
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Map(),
      json: async () => ({
        data: { shop: { name: 'Test Store' } },
        extensions: { cost: { throttleStatus: { currentlyAvailable: 950, maximumAvailable: 1000, restoreRate: 50 } } },
      }),
    };
  };

  const client = new ShopifyGraphQLClient(makeConfig(), mockFetch);
  const data = await client.request('query { shop { name } }', {}, 'ShopName');
  assert.equal(calls, 2);
  assert.equal(data.shop.name, 'Test Store');
});

test('ShopifyGraphQLClient retries on GraphQL THROTTLED error', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Map(),
      json: async () => ({ data: { ok: true } }),
    };
  };

  const client = new ShopifyGraphQLClient(makeConfig(), mockFetch);
  const data = await client.request('query { ok }', {}, 'ThrottleTest');
  assert.equal(calls, 2);
  assert.equal(data.ok, true);
});

test('ProductService.listProducts handles cursor pagination and status query', async () => {
  const recordedVars = [];
  const mockClient = {
    async request(_query, variables) {
      recordedVars.push(variables);
      return {
        products: {
          edges: [
            {
              cursor: 'cursor_1',
              node: {
                id: 'gid://shopify/Product/101',
                legacyResourceId: '101',
                title: 'Espresso Scrub',
                handle: 'espresso-scrub',
                description: 'Coffee scrub',
                descriptionHtml: '<p>Coffee scrub</p>',
                status: 'ACTIVE',
                vendor: 'Demo',
                productType: 'Skincare',
                tags: ['coffee'],
                options: [],
                variants: {
                  edges: [
                    {
                      node: {
                        id: 'gid://shopify/ProductVariant/201',
                        legacyResourceId: '201',
                        title: 'Default Title',
                        sku: 'SCRUB-01',
                        price: '449.00',
                        compareAtPrice: '549.00',
                        inventoryQuantity: 25,
                        selectedOptions: [],
                        inventoryItem: {
                          id: 'gid://shopify/InventoryItem/301',
                          tracked: true,
                          inventoryLevels: { edges: [] },
                        },
                      },
                    },
                  ],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
                createdAt: '2026-10-01T00:00:00Z',
                updatedAt: '2026-10-02T00:00:00Z',
              },
            },
          ],
          pageInfo: {
            hasNextPage: true,
            hasPreviousPage: false,
            startCursor: 'cursor_1',
            endCursor: 'cursor_1',
          },
        },
      };
    },
  };

  const service = new ProductService(mockClient, makeConfig());
  const result = await service.listProducts({ limit: 10, after: 'prev_cursor', status: 'ACTIVE' });

  assert.equal(recordedVars[0].first, 10);
  assert.equal(recordedVars[0].after, 'prev_cursor');
  assert.equal(recordedVars[0].query, 'status:ACTIVE');
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].variants[0].price, '449.00');
  assert.equal(result.pagination.hasNextPage, true);
  assert.equal(result.pagination.endCursor, 'cursor_1');
});

test('ProductService.updateProduct executes distinct product, variant, and inventory mutations', async () => {
  const operations = [];
  const mockClient = {
    async request(_query, variables, operationName) {
      operations.push({ operationName, variables });
      if (operationName === 'GetProductById') {
        return {
          product: {
            id: 'gid://shopify/Product/101',
            legacyResourceId: '101',
            title: 'Coffee Scrub',
            handle: 'coffee-scrub',
            description: 'Desc',
            descriptionHtml: '<p>Desc</p>',
            status: 'ACTIVE',
            vendor: 'Demo',
            productType: 'Skincare',
            tags: [],
            options: [],
            variants: {
              edges: [
                {
                  node: {
                    id: 'gid://shopify/ProductVariant/201',
                    legacyResourceId: '201',
                    title: 'Default Title',
                    sku: 'SCRUB-01',
                    price: '449.00',
                    compareAtPrice: null,
                    inventoryQuantity: 10,
                    selectedOptions: [],
                    inventoryItem: {
                      id: 'gid://shopify/InventoryItem/301',
                      tracked: false,
                      inventoryLevels: { edges: [] },
                    },
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
            createdAt: '2026-10-01T00:00:00Z',
            updatedAt: '2026-10-02T00:00:00Z',
          },
        };
      }
      if (operationName === 'UpdateProduct') {
        return { productUpdate: { product: { id: 'gid://shopify/Product/101' }, userErrors: [] } };
      }
      if (operationName === 'UpdateProductVariantsBulk') {
        return { productVariantsBulkUpdate: { productVariants: [], userErrors: [] } };
      }
      if (operationName === 'GetLocations') {
        return {
          locations: {
            edges: [{ node: { id: 'gid://shopify/Location/901', name: 'Main Warehouse', isActive: true, fulfillsOnlineOrders: true } }],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        };
      }
      if (operationName === 'UpdateInventoryItem') {
        return { inventoryItemUpdate: { inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true }, userErrors: [] } };
      }
      if (operationName === 'ActivateInventoryAtLocation') {
        return { inventoryActivate: { inventoryLevel: { id: 'lvl_1' }, userErrors: [] } };
      }
      if (operationName === 'SetInventoryQuantities') {
        return {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: {
              reason: 'correction',
              changes: [{ name: 'available', delta: 40, quantityAfterChange: 50 }],
            },
            userErrors: [],
          },
        };
      }
      throw new Error(`Unexpected operation: ${operationName}`);
    },
  };

  const service = new ProductService(mockClient, makeConfig());
  const result = await service.updateProduct('101', {
    title: 'Coffee Scrub Pro',
    price: '499.00',
    inventory: { quantity: 50, changeFromQuantity: 10 },
  });

  const opNames = operations.map((o) => o.operationName);
  assert.deepEqual(opNames, [
    'GetProductById',
    'UpdateProduct',
    'UpdateProductVariantsBulk',
    'GetLocations',
    'UpdateInventoryItem',
    'ActivateInventoryAtLocation',
    'SetInventoryQuantities',
    'GetProductById',
  ]);

  const activateOp = operations.find((o) => o.operationName === 'ActivateInventoryAtLocation');
  assert.ok(activateOp.variables.idempotencyKey);
  const setOp = operations.find((o) => o.operationName === 'SetInventoryQuantities');
  assert.equal(setOp.variables.input.quantities[0].quantity, 50);
  assert.equal(setOp.variables.input.quantities[0].changeFromQuantity, 10);
  assert.ok(setOp.variables.idempotencyKey);
  assert.equal(result.inventoryUpdates.length, 1);
});

test('redactObject hides sensitive Shopify tokens and secrets', () => {
  const redacted = redactObject({
    adminAccessToken: 'shpat_123456',
    webhookSecret: 'supersecret',
    nested: { authorization: 'Bearer abc', safe: 'visible', raw: 'shpat_inline' },
  });

  assert.equal(redacted.adminAccessToken, '[REDACTED]');
  assert.equal(redacted.webhookSecret, '[REDACTED]');
  assert.equal(redacted.nested.authorization, '[REDACTED]');
  assert.equal(redacted.nested.raw, '[REDACTED_SHOPIFY_TOKEN]');
  assert.equal(redacted.nested.safe, 'visible');
});

test('ShopifyGraphQLClient exchanges client_credentials and caches token', async () => {
  let tokenCalls = 0;
  let graphqlCalls = 0;

  const mockFetch = async (url) => {
    if (url.endsWith('/admin/oauth/access_token')) {
      tokenCalls += 1;
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({ access_token: 'shpat_exchanged_token', expires_in: 86400 }),
      };
    }
    graphqlCalls += 1;
    return {
      ok: true,
      status: 200,
      headers: new Map(),
      json: async () => ({ data: { shop: { name: 'Dev Dashboard Store' } } }),
    };
  };

  const config = loadConfig({
    storeDomain: 'test-store.myshopify.com',
    clientId: 'client_123',
    clientSecret: 'secret_456',
    adminAccessToken: '',
  });

  const client = new ShopifyGraphQLClient(config, mockFetch);
  await client.request('query { shop { name } }', {}, 'First');
  await client.request('query { shop { name } }', {}, 'Second');

  assert.equal(tokenCalls, 1);
  assert.equal(graphqlCalls, 2);
});
