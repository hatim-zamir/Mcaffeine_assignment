const EVENTS_QUERY = `
  query GetStoreEvents($first: Int!) {
    events(first: $first, reverse: true) {
      edges {
        node {
          id
          createdAt
          ... on BasicEvent {
            action
            appTitle
            author
            attributeToApp
            attributeToUser
            message
            subjectType
            subject {
              __typename
              ... on Product {
                id
                title
              }
              ... on Collection {
                id
                title
              }
            }
          }
        }
      }
    }
  }
`;

async function resolveShopifyToken(shopDomain, credentials, fetchImpl = globalThis.fetch) {
  if (credentials.adminAccessToken) {
    return credentials.adminAccessToken;
  }

  const res = await fetchImpl(`https://${shopDomain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
    }),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    throw new Error(`Shopify token exchange failed (HTTP ${res.status})`);
  }
  return data.access_token;
}

async function fetchStoreEvents({
  shopDomain,
  apiVersion,
  credentials,
  limit = 25,
  fetchImpl = globalThis.fetch,
}) {
  const token = await resolveShopifyToken(shopDomain, credentials, fetchImpl);
  const res = await fetchImpl(`https://${shopDomain}/admin/api/${apiVersion}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': token,
    },
    body: JSON.stringify({ query: EVENTS_QUERY, variables: { first: limit } }),
  });

  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || (Array.isArray(payload.errors) && payload.errors.length > 0)) {
    const msg = payload?.errors?.map((e) => e.message).join('; ') || `HTTP ${res.status}`;
    throw new Error(`Shopify GraphQL events query failed: ${msg}`);
  }

  return (payload.data?.events?.edges || []).map((e) => e.node);
}

module.exports = {
  EVENTS_QUERY,
  fetchStoreEvents,
};
