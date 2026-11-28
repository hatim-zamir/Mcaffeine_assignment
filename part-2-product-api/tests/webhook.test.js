const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config/env');

function signBody(bodyString, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(Buffer.from(bodyString, 'utf8'))
    .digest('base64');
}

async function withServer(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopify-part2-'));
  const storePath = path.join(tmpDir, 'webhooks.json');
  const webhookSecret = 'test_webhook_secret_key';

  const config = loadConfig({
    storeDomain: 'test-store.myshopify.com',
    adminAccessToken: 'shpat_test_token',
    webhookSecret,
    webhookStorePath: storePath,
  });

  const app = createApp({ config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await fn({ baseUrl, webhookSecret, storePath });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('POST /api/webhooks/products-update verifies HMAC and handles duplicates idempotently', async () => {
  await withServer(async ({ baseUrl, webhookSecret }) => {
    const payload = JSON.stringify({
      id: 987654321,
      admin_graphql_api_id: 'gid://shopify/Product/987654321',
      title: 'Espresso Scrub',
      status: 'active',
      vendor: 'Demo Store',
      variants: [{ id: 111 }],
      updated_at: '2026-11-28T00:00:00Z',
    });

    // 1. Reject invalid HMAC
    const invalidRes = await fetch(`${baseUrl}/api/webhooks/products-update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Hmac-Sha256': 'invalid_signature',
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Shop-Domain': 'test-store.myshopify.com',
        'X-Shopify-Webhook-Id': 'delivery-001',
      },
      body: payload,
    });
    assert.equal(invalidRes.status, 401);

    // 2. Accept valid HMAC on raw bytes
    const hmac = signBody(payload, webhookSecret);
    const okRes = await fetch(`${baseUrl}/api/webhooks/products-update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Hmac-Sha256': hmac,
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Shop-Domain': 'test-store.myshopify.com',
        'X-Shopify-Webhook-Id': 'delivery-001',
      },
      body: payload,
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.status, 'processed');
    assert.equal(okBody.duplicate, false);

    // 3. Duplicate delivery with same X-Shopify-Webhook-Id returns already_processed
    const dupRes = await fetch(`${baseUrl}/api/webhooks/products-update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Hmac-Sha256': hmac,
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Shop-Domain': 'test-store.myshopify.com',
        'X-Shopify-Webhook-Id': 'delivery-001',
      },
      body: payload,
    });
    assert.equal(dupRes.status, 200);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.status, 'already_processed');
    assert.equal(dupBody.duplicate, true);

    // 4. Only 1 recorded event exists
    const listRes = await fetch(`${baseUrl}/api/webhooks/events`);
    const listBody = await listRes.json();
    assert.equal(listBody.count, 1);
  });
});

test('Product validation middleware returns 400 for invalid payloads and query params', async () => {
  await withServer(async ({ baseUrl }) => {
    const badList = await fetch(`${baseUrl}/api/products?status=INVALID&limit=99`);
    assert.equal(badList.status, 400);

    const badCreate = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: '-5' }),
    });
    assert.equal(badCreate.status, 400);
    const errJson = await badCreate.json();
    assert.equal(errJson.error.code, 'VALIDATION_ERROR');

    const badUpdate = await fetch(`${baseUrl}/api/products/not-a-valid-id`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(badUpdate.status, 400);
  });
});
