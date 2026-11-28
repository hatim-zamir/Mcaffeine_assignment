const path = require('path');
const dotenv = require('dotenv');

dotenv.config();

function normalizeShopDomain(rawDomain) {
  if (!rawDomain) return '';
  return rawDomain
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

function isPlaceholder(val) {
  return (
    !val ||
    val.includes('replace_with') ||
    val.includes('your-dev-store')
  );
}

function loadConfig(overrides = {}) {
  const storeDomain = normalizeShopDomain(
    overrides.storeDomain ?? process.env.SHOPIFY_STORE_DOMAIN ?? ''
  );

  const clientId = overrides.clientId ?? process.env.SHOPIFY_CLIENT_ID ?? '';
  const clientSecret = overrides.clientSecret ?? process.env.SHOPIFY_CLIENT_SECRET ?? '';
  const adminAccessToken =
    overrides.adminAccessToken ?? process.env.SHOPIFY_ADMIN_ACCESS_TOKEN ?? '';
  const rawWebhookSecret =
    overrides.webhookSecret ?? process.env.SHOPIFY_WEBHOOK_SECRET ?? '';

  return {
    port: Number(overrides.port ?? process.env.PORT ?? 3001),
    nodeEnv: overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development',
    shopify: {
      storeDomain,
      clientId,
      clientSecret,
      adminAccessToken,
      apiVersion: overrides.apiVersion ?? process.env.SHOPIFY_API_VERSION ?? '2026-10',
      webhookSecret: !isPlaceholder(rawWebhookSecret) ? rawWebhookSecret : clientSecret,
      defaultLocationId:
        overrides.defaultLocationId ?? process.env.SHOPIFY_DEFAULT_LOCATION_ID ?? '',
      maxRetries: Number(overrides.maxRetries ?? process.env.SHOPIFY_MAX_RETRIES ?? 3),
      requestTimeoutMs: Number(
        overrides.requestTimeoutMs ?? process.env.SHOPIFY_REQUEST_TIMEOUT_MS ?? 15000
      ),
    },
    webhookStorePath: path.resolve(
      process.cwd(),
      overrides.webhookStorePath ??
        process.env.WEBHOOK_STORE_PATH ??
        './data/webhook-events.json'
    ),
  };
}

function assertShopifyApiConfigured(config) {
  const missing = [];
  if (isPlaceholder(config.shopify.storeDomain)) {
    missing.push('SHOPIFY_STORE_DOMAIN');
  }

  const hasStaticToken = !isPlaceholder(config.shopify.adminAccessToken);
  const hasClientCredentials =
    !isPlaceholder(config.shopify.clientId) && !isPlaceholder(config.shopify.clientSecret);

  if (!hasStaticToken && !hasClientCredentials) {
    missing.push('SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET (or SHOPIFY_ADMIN_ACCESS_TOKEN)');
  }

  if (missing.length > 0) {
    const err = new Error(
      `Missing required Shopify configuration: ${missing.join(', ')}. Copy .env.example to .env and configure valid credentials.`
    );
    err.statusCode = 500;
    err.code = 'CONFIGURATION_ERROR';
    throw err;
  }
}

module.exports = {
  loadConfig,
  assertShopifyApiConfigured,
  normalizeShopDomain,
  isPlaceholder,
};
