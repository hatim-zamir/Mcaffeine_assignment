const path = require('path');
const dotenv = require('dotenv');

dotenv.config();

function loadConfig(overrides = {}) {
  return {
    port: Number(overrides.port ?? process.env.PORT ?? 3002),
    nodeEnv: overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development',
    encryptionKey:
      overrides.encryptionKey ??
      process.env.ENCRYPTION_KEY ??
      'dev-only-insecure-fallback-key-change-in-env',
    databasePath: path.resolve(
      process.cwd(),
      overrides.databasePath ?? process.env.DATABASE_PATH ?? './data/master-logs.sqlite'
    ),
    shopifyApiVersion: overrides.shopifyApiVersion ?? process.env.SHOPIFY_API_VERSION ?? '2026-10',
    ciWebhookSecret:
      overrides.ciWebhookSecret ?? process.env.CI_WEBHOOK_SECRET ?? 'dev_ci_webhook_secret',
    approvedWindowStartIst:
      overrides.approvedWindowStartIst ?? process.env.APPROVED_WINDOW_START_IST ?? '09:00',
    approvedWindowEndIst:
      overrides.approvedWindowEndIst ?? process.env.APPROVED_WINDOW_END_IST ?? '21:00',
  };
}

module.exports = { loadConfig };
