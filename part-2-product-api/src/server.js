const { loadConfig } = require('./config/env');
const { createApp } = require('./app');
const { logger } = require('./utils/logger');

const config = loadConfig();
const app = createApp({ config });

app.listen(config.port, () => {
  logger.info('Shopify Product Management API listening', {
    port: config.port,
    apiVersion: config.shopify.apiVersion,
    storeDomain: config.shopify.storeDomain || 'NOT_CONFIGURED',
  });
});
