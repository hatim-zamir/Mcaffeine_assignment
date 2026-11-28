const crypto = require('crypto');
const express = require('express');
const { verifyHmacBase64, verifyGitHubSha256 } = require('../utils/crypto');

function createWebhooksRouter(auditService, config) {
  const router = express.Router();

  router.post(
    '/shopify',
    express.raw({ type: 'application/json', limit: '2mb' }),
    (req, res, next) => {
      try {
        if (!Buffer.isBuffer(req.body)) {
          const err = new Error('Expected raw JSON payload.');
          err.statusCode = 400;
          throw err;
        }

        const shopDomain = req.headers['x-shopify-shop-domain'];
        const topic = req.headers['x-shopify-topic'] || 'products/update';
        const hmacHeader = req.headers['x-shopify-hmac-sha256'];

        if (!shopDomain) {
          const err = new Error('Missing X-Shopify-Shop-Domain header.');
          err.statusCode = 400;
          throw err;
        }

        const store = auditService.getStoreByDomain(shopDomain);
        if (!store || store.installation_status !== 'connected') {
          const err = new Error(`Connected store not found for domain: ${shopDomain}`);
          err.statusCode = 404;
          throw err;
        }

        const creds = auditService.getStoreCredentials(store);
        const secret = creds.webhookSecret || creds.clientSecret;
        if (!verifyHmacBase64(req.body, hmacHeader, secret)) {
          const err = new Error('Invalid or missing X-Shopify-Hmac-Sha256 signature.');
          err.statusCode = 401;
          throw err;
        }

        let payload;
        try {
          payload = JSON.parse(req.body.toString('utf8'));
        } catch {
          const err = new Error('Malformed JSON webhook body.');
          err.statusCode = 400;
          throw err;
        }

        const deliveryId =
          req.headers['x-shopify-webhook-id'] ||
          req.headers['x-shopify-event-id'] ||
          crypto.createHash('sha256').update(req.body).digest('hex').slice(0, 24);

        const result = auditService.enqueueDelivery({
          store,
          topic: String(topic),
          deliveryId: String(deliveryId),
          payload,
          kind: 'shopify',
        });

        return res.status(result.duplicate ? 200 : 202).json(result);
      } catch (err) {
        return next(err);
      }
    }
  );

  router.post(
    '/deployments',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req, res, next) => {
      try {
        if (!Buffer.isBuffer(req.body)) {
          const err = new Error('Expected raw JSON payload.');
          err.statusCode = 400;
          throw err;
        }

        const signature = req.headers['x-hub-signature-256'];
        if (!verifyGitHubSha256(req.body, signature, config.ciWebhookSecret)) {
          const err = new Error('Invalid or missing X-Hub-Signature-256 signature.');
          err.statusCode = 401;
          throw err;
        }

        let payload;
        try {
          payload = JSON.parse(req.body.toString('utf8'));
        } catch {
          const err = new Error('Malformed JSON deployment payload.');
          err.statusCode = 400;
          throw err;
        }

        if (!payload.shop_domain) {
          const err = new Error('Deployment payload must include shop_domain.');
          err.statusCode = 400;
          throw err;
        }

        const store = auditService.getStoreByDomain(payload.shop_domain);
        if (!store) {
          const err = new Error(`Store not registered for shop_domain: ${payload.shop_domain}`);
          err.statusCode = 404;
          throw err;
        }

        const deliveryId =
          req.headers['x-github-delivery'] ||
          payload.commit_sha ||
          crypto.randomUUID();

        const result = auditService.enqueueDelivery({
          store,
          topic: 'theme/deployment',
          deliveryId: String(deliveryId),
          payload,
          kind: 'deployment',
        });

        return res.status(result.duplicate ? 200 : 202).json(result);
      } catch (err) {
        return next(err);
      }
    }
  );

  return router;
}

module.exports = { createWebhooksRouter };
