const crypto = require('crypto');
const { logger } = require('../utils/logger');

function verifyShopifyWebhookHmac(rawBodyBuffer, hmacHeader, webhookSecret) {
  if (!webhookSecret || webhookSecret.includes('replace_with')) {
    const err = new Error('SHOPIFY_WEBHOOK_SECRET is not configured.');
    err.statusCode = 500;
    err.code = 'WEBHOOK_SECRET_MISSING';
    throw err;
  }

  if (!hmacHeader || typeof hmacHeader !== 'string' || !Buffer.isBuffer(rawBodyBuffer)) {
    return false;
  }

  const expectedDigest = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBodyBuffer)
    .digest('base64');

  const receivedBuf = Buffer.from(hmacHeader.trim(), 'utf8');
  const expectedBuf = Buffer.from(expectedDigest, 'utf8');

  if (receivedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

class WebhookService {
  constructor(idempotencyStore, config) {
    this.store = idempotencyStore;
    this.config = config;
  }

  processProductUpdateWebhook({ rawBody, headers }) {
    const hmacHeader = headers['x-shopify-hmac-sha256'];
    const isAuthentic = verifyShopifyWebhookHmac(
      rawBody,
      hmacHeader,
      this.config.shopify.webhookSecret
    );

    if (!isAuthentic) {
      logger.warn('Rejected webhook with invalid or missing HMAC signature', {
        topic: headers['x-shopify-topic'] || null,
        shopDomain: headers['x-shopify-shop-domain'] || null,
      });
      const err = new Error('Invalid or missing Shopify webhook HMAC signature.');
      err.statusCode = 401;
      err.code = 'INVALID_WEBHOOK_HMAC';
      throw err;
    }

    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      const err = new Error('Webhook body must be valid JSON.');
      err.statusCode = 400;
      err.code = 'INVALID_JSON_PAYLOAD';
      throw err;
    }

    if (!payload || typeof payload !== 'object' || !payload.id || !payload.title) {
      const err = new Error('Webhook payload missing required product fields (id, title).');
      err.statusCode = 400;
      err.code = 'INVALID_WEBHOOK_PAYLOAD';
      throw err;
    }

    const topic = String(headers['x-shopify-topic'] || 'products/update');
    const shopDomain = String(headers['x-shopify-shop-domain'] || 'unknown-shop');
    const deliveryId = headers['x-shopify-webhook-id'] || headers['x-shopify-event-id'] || null;

    const payloadHash = crypto
      .createHash('sha256')
      .update(rawBody)
      .digest('hex')
      .slice(0, 16);

    const idempotencyKey = deliveryId
      ? `${shopDomain}:${topic}:${deliveryId}`
      : `${shopDomain}:${topic}:${payload.id}:${payload.updated_at || payloadHash}`;

    const record = {
      idempotencyKey,
      deliveryId,
      topic,
      shopDomain,
      apiVersion: headers['x-shopify-api-version'] || null,
      productId: String(payload.id),
      adminGraphqlApiId: payload.admin_graphql_api_id || null,
      title: String(payload.title),
      status: payload.status || null,
      vendor: payload.vendor || null,
      variantCount: Array.isArray(payload.variants) ? payload.variants.length : 0,
      productUpdatedAt: payload.updated_at || null,
      receivedAt: new Date().toISOString(),
    };

    const result = this.store.save(record);

    if (!result.created) {
      logger.info('Duplicate product update webhook ignored idempotently', {
        idempotencyKey,
        productId: record.productId,
        shopDomain,
      });
      return {
        status: 'already_processed',
        duplicate: true,
        event: result.record,
      };
    }

    logger.info('Processed products/update webhook', {
      idempotencyKey,
      productId: record.productId,
      shopDomain,
    });

    return {
      status: 'processed',
      duplicate: false,
      event: result.record,
    };
  }

  listRecordedEvents(limit = 50) {
    return this.store.list(limit);
  }
}

module.exports = {
  WebhookService,
  verifyShopifyWebhookHmac,
};
