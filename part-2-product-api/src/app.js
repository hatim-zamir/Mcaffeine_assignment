const express = require('express');
const helmet = require('helmet');
const { loadConfig } = require('./config/env');
const { ShopifyGraphQLClient } = require('./shopify/client');
const { ProductService } = require('./services/productService');
const { WebhookService } = require('./services/webhookService');
const { IdempotencyStore } = require('./utils/idempotencyStore');
const { createProductsRouter } = require('./routes/products');
const { createWebhooksRouter } = require('./routes/webhooks');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

function createApp(overrides = {}) {
  const config = overrides.config || loadConfig(overrides);
  const shopifyClient = overrides.shopifyClient || new ShopifyGraphQLClient(config);
  const idempotencyStore =
    overrides.idempotencyStore || new IdempotencyStore(config.webhookStorePath);
  const productService = overrides.productService || new ProductService(shopifyClient, config);
  const webhookService = overrides.webhookService || new WebhookService(idempotencyStore, config);

  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'shopify-product-management-api',
      apiVersion: config.shopify.apiVersion,
      storeConfigured: Boolean(
        config.shopify.storeDomain && !config.shopify.storeDomain.includes('your-dev-store')
      ),
    });
  });

  // Mount webhooks BEFORE express.json() so raw request bytes stay intact for HMAC verification
  app.use('/api/webhooks', createWebhooksRouter(webhookService));

  app.use(express.json({ limit: '1mb' }));
  app.use('/api/products', createProductsRouter(productService));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
