const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config/env');

function signShopify(bodyStr, secret) {
  return crypto.createHmac('sha256', secret).update(Buffer.from(bodyStr, 'utf8')).digest('base64');
}

function signGitHub(bodyStr, secret) {
  return `sha256=${crypto.createHmac('sha256', secret).update(Buffer.from(bodyStr, 'utf8')).digest('hex')}`;
}

async function withApp(options = {}, fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopify-part3-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const config = loadConfig({
    databasePath: dbPath,
    encryptionKey: 'unit-test-encryption-key-32-bytes!',
    ciWebhookSecret: 'ci_test_secret',
    ...options.configOverrides,
  });

  const instance = await createApp({
    config,
    maxRetries: options.maxRetries ?? 1,
    baseDelayMs: 10,
    fetchImpl: options.fetchImpl,
  });

  const server = await new Promise((resolve) => {
    const s = instance.app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await fn({ baseUrl, ...instance });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    instance.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('Multi-store onboarding masks secrets and rejects tampered Shopify webhooks', async () => {
  await withApp({}, async ({ baseUrl }) => {
    const connectRes = await fetch(`${baseUrl}/api/stores/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storeName: 'Store Alpha',
        shopDomain: 'alpha-store.myshopify.com',
        clientId: 'cid_123',
        clientSecret: 'csec_super_secret',
        webhookSecret: 'wh_alpha_secret',
      }),
    });
    assert.equal(connectRes.status, 201);
    const { store } = await connectRes.json();
    assert.equal(store.shopDomain, 'alpha-store.myshopify.com');
    assert.equal(store.clientSecret, undefined);
    assert.equal(store.webhookSecret, undefined);

    const badWebhook = await fetch(`${baseUrl}/api/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Shop-Domain': 'alpha-store.myshopify.com',
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Hmac-Sha256': 'tampered',
      },
      body: JSON.stringify({ id: 1, title: 'Test' }),
    });
    assert.equal(badWebhook.status, 401);
  });
});

test('Webhook ingestion computes snapshot before/after diff, flags unknown actors, and deduplicates replays', async () => {
  await withApp({}, async ({ baseUrl, queue }) => {
    await fetch(`${baseUrl}/api/stores/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storeName: 'Store One',
        shopDomain: 'store-one.myshopify.com',
        webhookSecret: 'secret_one',
      }),
    });

    const createPayload = JSON.stringify({
      id: 5001,
      title: 'Coffee Face Wash',
      status: 'active',
      vendor: 'BrandA',
      variants: [{ id: 1, price: '299.00', sku: 'CFW-1', inventory_quantity: 50 }],
      updated_at: '2026-11-28T05:00:00Z',
    });

    const res1 = await fetch(`${baseUrl}/api/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Shop-Domain': 'store-one.myshopify.com',
        'X-Shopify-Topic': 'products/create',
        'X-Shopify-Webhook-Id': 'del-create-1',
        'X-Shopify-Hmac-Sha256': signShopify(createPayload, 'secret_one'),
      },
      body: createPayload,
    });
    assert.equal(res1.status, 202);
    await queue.flush();

    const updatePayload = JSON.stringify({
      id: 5001,
      title: 'Coffee Face Wash (New Formula)',
      status: 'active',
      vendor: 'BrandA',
      variants: [{ id: 1, price: '349.00', sku: 'CFW-1', inventory_quantity: 45 }],
      updated_at: '2026-11-28T06:00:00Z',
    });

    const res2 = await fetch(`${baseUrl}/api/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Shop-Domain': 'store-one.myshopify.com',
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Webhook-Id': 'del-update-1',
        'X-Shopify-Hmac-Sha256': signShopify(updatePayload, 'secret_one'),
      },
      body: updatePayload,
    });
    assert.equal(res2.status, 202);

    // Replay same delivery ID -> 200 duplicate
    const replayRes = await fetch(`${baseUrl}/api/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Shop-Domain': 'store-one.myshopify.com',
        'X-Shopify-Topic': 'products/update',
        'X-Shopify-Webhook-Id': 'del-update-1',
        'X-Shopify-Hmac-Sha256': signShopify(updatePayload, 'secret_one'),
      },
      body: updatePayload,
    });
    assert.equal(replayRes.status, 200);
    const replayBody = await replayRes.json();
    assert.equal(replayBody.duplicate, true);

    await queue.flush();

    const actRes = await fetch(`${baseUrl}/api/activities?onlyUnknownActor=true`);
    const actJson = await actRes.json();
    assert.equal(actJson.activities.length, 2);

    const latest = actJson.activities[0];
    assert.equal(latest.action, 'updated');
    assert.equal(latest.actorType, 'unknown');
    assert.match(latest.actorName, /Unknown/i);
    assert.ok(latest.eventTimestampIst.includes('IST'));
    assert.equal(latest.diffStatus, 'captured');
    assert.equal(latest.previousValues.title, 'Coffee Face Wash');
    assert.equal(latest.updatedValues.title, 'Coffee Face Wash (New Formula)');
  });
});

test('CI/CD deployment webhook, DLQ retry, GraphQL events sync, and CSV export work end-to-end', async () => {
  const mockFetch = async (url) => {
    if (url.endsWith('/admin/oauth/access_token')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 'shpat_mock' }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          events: {
            edges: [
              {
                node: {
                  id: 'gid://shopify/BasicEvent/9911',
                  createdAt: '2026-11-28T07:00:00Z',
                  action: 'update',
                  appTitle: 'Product Management API',
                  author: null,
                  attributeToApp: true,
                  attributeToUser: false,
                  message: 'Product Management API updated product Espresso Scrub.',
                  subjectType: 'PRODUCT',
                  subject: { __typename: 'Product', id: 'gid://shopify/Product/101', title: 'Espresso Scrub' },
                },
              },
            ],
          },
        },
      }),
    };
  };

  await withApp({ fetchImpl: mockFetch }, async ({ baseUrl, queue }) => {
    const storeRes = await fetch(`${baseUrl}/api/stores/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storeName: 'Flagship',
        shopDomain: 'flagship.myshopify.com',
        clientId: 'cid',
        clientSecret: 'csec',
        webhookSecret: 'sec_flagship',
        approvedWindowStartIst: '09:00',
        approvedWindowEndIst: '21:00',
      }),
    });
    const { store } = await storeRes.json();

    // 1. Out-of-window CI/CD deployment (20:30 UTC = 02:00 AM IST)
    const deployBody = JSON.stringify({
      shop_domain: 'flagship.myshopify.com',
      commit_sha: 'abc12345',
      branch: 'main',
      author: 'hatim',
      target_theme: 'Dawn Live',
      changed_files: ['sections/multipurpose-listing.liquid'],
      timestamp: '2026-11-28T20:30:00Z',
    });

    const deployRes = await fetch(`${baseUrl}/api/webhooks/deployments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': signGitHub(deployBody, 'ci_test_secret'),
        'X-GitHub-Delivery': 'gh-1',
      },
      body: deployBody,
    });
    assert.equal(deployRes.status, 202);
    await queue.flush();

    const outsideRes = await fetch(`${baseUrl}/api/activities?outsideWindow=true`);
    const outsideJson = await outsideRes.json();
    assert.equal(outsideJson.activities.length, 1);
    assert.equal(outsideJson.activities[0].actorType, 'deployment_pipeline');
    assert.equal(outsideJson.activities[0].outsideDeploymentWindow, true);

    // 2. DLQ failure & replay
    const failBody = JSON.stringify({ id: 88, title: 'Failing Event', _simulateFailure: true });
    await fetch(`${baseUrl}/api/webhooks/shopify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Shop-Domain': 'flagship.myshopify.com',
        'X-Shopify-Topic': 'collections/create',
        'X-Shopify-Webhook-Id': 'del-fail-1',
        'X-Shopify-Hmac-Sha256': signShopify(failBody, 'sec_flagship'),
      },
      body: failBody,
    });
    await queue.flush();

    const dlqRes = await fetch(`${baseUrl}/api/dlq`);
    const dlqJson = await dlqRes.json();
    assert.equal(dlqJson.count, 1);

    const retryRes = await fetch(`${baseUrl}/api/dlq/${dlqJson.items[0].id}/retry`, { method: 'POST' });
    assert.equal(retryRes.status, 202);
    await queue.flush();

    const dlqAfter = await (await fetch(`${baseUrl}/api/dlq`)).json();
    assert.equal(dlqAfter.count, 0);

    // 3. GraphQL live events sync
    const syncRes = await fetch(`${baseUrl}/api/stores/${store.id}/sync-events`, { method: 'POST' });
    assert.equal(syncRes.status, 200);
    const syncJson = await syncRes.json();
    assert.equal(syncJson.importedCount, 1);

    // 4. CSV export
    const csvRes = await fetch(`${baseUrl}/api/activities/export`);
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.match(csvText, /Event Timestamp \(IST\)/);
    assert.match(csvText, /flagship\.myshopify\.com/);
  });
});
