const { assertShopifyApiConfigured, isPlaceholder } = require('../config/env');
const { logger } = require('../utils/logger');

class ShopifyApiError extends Error {
  constructor(message, { statusCode = 502, code = 'SHOPIFY_API_ERROR', details = null } = {}) {
    super(message);
    this.name = 'ShopifyApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

class ShopifyUserError extends Error {
  constructor(message, userErrors = []) {
    super(message);
    this.name = 'ShopifyUserError';
    this.statusCode = 422;
    this.code = 'SHOPIFY_USER_ERROR';
    this.details = userErrors;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function calculateBackoffMs(attempt, retryAfterHeader = null) {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (!Number.isNaN(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, 15000);
    }
  }
  const base = 400 * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(base + jitter, 10000);
}

function isThrottledGraphQLError(errors = []) {
  return errors.some(
    (e) =>
      e?.extensions?.code === 'THROTTLED' ||
      (typeof e?.message === 'string' && e.message.toLowerCase().includes('throttled'))
  );
}

class ShopifyGraphQLClient {
  constructor(config, fetchImpl = globalThis.fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this._cachedToken = null;
    this._tokenExpiresAt = 0;
  }

  get endpoint() {
    const { storeDomain, apiVersion } = this.config.shopify;
    return `https://${storeDomain}/admin/api/${apiVersion}/graphql.json`;
  }

  get oauthTokenEndpoint() {
    return `https://${this.config.shopify.storeDomain}/admin/oauth/access_token`;
  }

  async _getAccessToken(forceRefresh = false) {
    if (!isPlaceholder(this.config.shopify.adminAccessToken)) {
      return this.config.shopify.adminAccessToken;
    }

    const bufferMs = 60_000;
    if (!forceRefresh && this._cachedToken && Date.now() < this._tokenExpiresAt - bufferMs) {
      return this._cachedToken;
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.config.shopify.clientId,
      client_secret: this.config.shopify.clientSecret,
    });

    const res = await this.fetch(this.oauthTokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.access_token) {
      throw new ShopifyApiError(
        `Failed to acquire Shopify access token via client_credentials (HTTP ${res.status}). Ensure app is released and installed on ${this.config.shopify.storeDomain}.`,
        { statusCode: res.status === 401 || res.status === 403 ? res.status : 502, code: 'SHOPIFY_TOKEN_EXCHANGE_FAILED' }
      );
    }

    this._cachedToken = data.access_token;
    const expiresInSec = Number(data.expires_in || 86400);
    this._tokenExpiresAt = Date.now() + expiresInSec * 1000;

    logger.info('Acquired Shopify Admin API access token via client_credentials', {
      expiresInSec,
      scope: data.scope || null,
    });

    return this._cachedToken;
  }

  async request(query, variables = {}, operationName = 'GraphQLOperation') {
    assertShopifyApiConfigured(this.config);

    const maxRetries = Math.max(0, this.config.shopify.maxRetries);
    const timeoutMs = this.config.shopify.requestTimeoutMs;
    let refreshedAfter401 = false;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const accessToken = await this._getAccessToken(refreshedAfter401);
        const response = await this.fetch(this.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Shopify-Access-Token': accessToken,
          },
          body: JSON.stringify({ query, variables }),
          signal: controller.signal,
        });

        clearTimeout(timeoutHandle);

        if (
          response.status === 401 &&
          !refreshedAfter401 &&
          isPlaceholder(this.config.shopify.adminAccessToken)
        ) {
          refreshedAfter401 = true;
          this._cachedToken = null;
          continue;
        }

        if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
          if (attempt < maxRetries) {
            const waitMs = calculateBackoffMs(attempt, response.headers.get('retry-after'));
            logger.warn('Shopify HTTP transient error, retrying', {
              operationName,
              status: response.status,
              attempt: attempt + 1,
              waitMs,
            });
            await sleep(waitMs);
            continue;
          }

          throw new ShopifyApiError(
            `Shopify Admin API returned HTTP ${response.status} after ${attempt + 1} attempts`,
            {
              statusCode: response.status === 429 ? 429 : 502,
              code: response.status === 429 ? 'SHOPIFY_RATE_LIMITED' : 'SHOPIFY_UPSTREAM_ERROR',
            }
          );
        }

        if (response.status === 401 || response.status === 403) {
          throw new ShopifyApiError(
            `Shopify Admin API authentication/scope failure (HTTP ${response.status})`,
            { statusCode: response.status, code: 'SHOPIFY_AUTH_ERROR' }
          );
        }

        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload) {
          throw new ShopifyApiError(
            `Unexpected Shopify Admin API response (HTTP ${response.status})`,
            {
              statusCode: response.status >= 400 && response.status < 500 ? response.status : 502,
              code: 'SHOPIFY_INVALID_RESPONSE',
            }
          );
        }

        const throttleStatus = payload.extensions?.cost?.throttleStatus;
        if (throttleStatus) {
          logger.info('Shopify GraphQL cost status', {
            operationName,
            currentlyAvailable: throttleStatus.currentlyAvailable,
            maximumAvailable: throttleStatus.maximumAvailable,
            restoreRate: throttleStatus.restoreRate,
          });
        }

        if (Array.isArray(payload.errors) && payload.errors.length > 0) {
          if (isThrottledGraphQLError(payload.errors) && attempt < maxRetries) {
            const waitMs = calculateBackoffMs(attempt);
            logger.warn('Shopify GraphQL cost throttle hit, backing off', {
              operationName,
              attempt: attempt + 1,
              waitMs,
            });
            await sleep(waitMs);
            continue;
          }

          throw new ShopifyApiError(
            payload.errors.map((e) => e.message).join('; '),
            {
              statusCode: 502,
              code: 'SHOPIFY_GRAPHQL_ERROR',
              details: payload.errors.map((e) => ({
                message: e.message,
                code: e.extensions?.code,
                path: e.path,
              })),
            }
          );
        }

        return payload.data;
      } catch (err) {
        clearTimeout(timeoutHandle);

        if (err instanceof ShopifyApiError || err instanceof ShopifyUserError) {
          throw err;
        }

        const isAbortOrNetwork =
          err.name === 'AbortError' ||
          err.name === 'TypeError' ||
          err.code === 'ECONNRESET' ||
          err.code === 'ETIMEDOUT' ||
          err.code === 'ENOTFOUND';

        if (isAbortOrNetwork && attempt < maxRetries) {
          const waitMs = calculateBackoffMs(attempt);
          logger.warn('Shopify network/timeout failure, retrying', {
            operationName,
            errorName: err.name,
            attempt: attempt + 1,
            waitMs,
          });
          await sleep(waitMs);
          continue;
        }

        throw new ShopifyApiError(`Shopify network failure: ${err.message}`, {
          statusCode: 504,
          code: 'SHOPIFY_NETWORK_ERROR',
        });
      }
    }
  }
}

module.exports = {
  ShopifyGraphQLClient,
  ShopifyApiError,
  ShopifyUserError,
};
