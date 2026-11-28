# Part 2 — Shopify Product Management API (Node.js + Express + GraphQL)

Backend REST API built on **Node.js**, **Express.js**, and the **Shopify Admin GraphQL API (`2026-10`)** for product, variant, location-aware inventory, and HMAC-verified webhook processing.

---

## 1. Architecture & Folder Structure

```text
part-2-product-api/
├── .env.example
├── .gitignore
├── package.json
├── README.md
├── docs/
│   └── graphql-operations.md
├── postman/
│   └── shopify-product-api.postman_collection.json
├── src/
│   ├── app.js                     # Express app (mounts webhook raw parser before express.json)
│   ├── server.js                  # HTTP server bootstrap
│   ├── config/env.js              # Env loading & credential validation
│   ├── middleware/
│   │   ├── validate.js            # Request payload/query validation (400 responses)
│   │   └── errorHandler.js        # Centralized error formatting & safe logging
│   ├── routes/
│   │   ├── products.js            # GET/POST /api/products, PUT /api/products/:id
│   │   └── webhooks.js            # POST /api/webhooks/products-update, GET /api/webhooks/events
│   ├── services/
│   │   ├── productService.js      # Product, variant, location & inventory orchestration
│   │   └── webhookService.js      # Timing-safe HMAC verification & idempotent event processing
│   ├── shopify/
│   │   ├── client.js              # GraphQL client with rate-limit/429/5xx backoff retries
│   │   ├── queries.js             # Cursor-paginated product, variant, and location queries
│   │   └── mutations.js           # Product, bulk variant, and inventory mutations (2026-10)
│   └── utils/
│       ├── idempotencyStore.js    # File-backed + in-memory bounded deduplication store
│       └── logger.js              # Structured JSON logger with token/secret/PII redaction
└── tests/
    ├── productService.test.js     # Unit tests (retry/throttle, pagination, inventory flow, redaction)
    └── webhook.test.js            # Integration tests (HMAC verification, idempotency, 400 validation)
```

---

## 2. Shopify API Version, Scopes & Version-Specific Decisions

- **Shopify Admin GraphQL API Version:** `2026-10` (stable release; configurable via `SHOPIFY_API_VERSION`).
- **Required Admin API Scopes (minimal least-privilege):**
  - `read_products` — query products, variants, and status filters (`GET /api/products`)
  - `write_products` — create and update products and variants (`POST /api/products`, `PUT /api/products/:id`)
  - `read_inventory` — read `InventoryItem` tracking status and `InventoryLevel` quantities
  - `write_inventory` — enable tracking (`inventoryItemUpdate`), activate locations (`inventoryActivate`), and set/adjust quantities (`inventorySetQuantities` / `inventoryAdjustQuantities`)
  - `read_locations` — resolve active fulfillment `Location` IDs when `locationId` is not supplied

### Why Inventory Is Handled Separately from Product/Variant Updates
In Shopify's GraphQL product model (`2024-04` through `2026-10`), stock quantities are **not** writable fields on `Product` or `ProductVariant`:
1. Every `ProductVariant` references a distinct **`InventoryItem`** (`variant.inventoryItem.id`), where `sku` and `tracked` live inside `ProductVariantsBulkInput.inventoryItem`.
2. Stock levels live on **`InventoryLevel`** records linking an `InventoryItem` to a **`Location`** (`locationId`).
3. To safely update inventory on API `2026-10`, `ProductService` executes:
   - `locations` query (cursor-paginated) to resolve the target `locationId`.
   - `inventoryItemUpdate` (`tracked: true`) if tracking is not enabled yet.
   - `inventoryActivate` if the item is not yet stocked at that `locationId`.
   - `inventorySetQuantities` (or `inventoryAdjustQuantities`) with the `2026-10` required **`@idempotent(key: $idempotencyKey)`** directive and **`changeFromQuantity`** field (replacing deprecated `compareQuantity` / `ignoreCompareQuantity` removed in `2026-04+`).

---

## 3. Setup & Running Locally

### Prerequisites
- Node.js `>= 20.0.0`
- A Shopify Development Store with a Custom App configured in **Shopify Admin → Settings → Apps and sales channels → Develop apps** (or Partner Dashboard Dev Dashboard) with the 5 scopes listed above.

### Installation
```bash
cd part-2-product-api
npm install
cp .env.example .env
```

Edit `.env` and fill in:
- `SHOPIFY_STORE_DOMAIN` (e.g., `hatim-mcaffiene-assignment.myshopify.com`)
- **Option A (Shopify 2026 Dev Dashboard — recommended):** `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET` (copied from **Dev Dashboard → App → Settings** after releasing & installing the app on your dev store). `ShopifyGraphQLClient` automatically exchanges these for a 24h Admin API token via `POST /admin/oauth/access_token` (`grant_type=client_credentials`) and refreshes it automatically.
- **Option B (Legacy Store Custom App):** `SHOPIFY_ADMIN_ACCESS_TOKEN` (`shpat_...`).
- `SHOPIFY_WEBHOOK_SECRET` (defaults to `SHOPIFY_CLIENT_SECRET` if left blank, or set to the signing secret from **Shopify Admin → Settings → Notifications → Webhooks**).

### Start Server & Run Tests
```bash
# Run automated unit + integration tests (no live store credentials needed)
npm test

# Start API server
npm run dev
```

---

## 4. API Endpoints

| Method & Path | Purpose | Query / Body Parameters |
|---|---|---|
| `GET /health` | Service & config health status | — |
| `GET /api/products` | List products via GraphQL with cursor pagination & filtering | `?limit=20&after=<cursor>&status=ACTIVE\|DRAFT\|ARCHIVED&search=<term>` |
| `POST /api/products` | Create product, single/multi variants, and initial location inventory | JSON: `title` (required), `descriptionHtml`, `vendor`, `productType`, `tags`, `status`, `price`, `compareAtPrice`, `sku`, `inventoryQuantity` or `variants[]` |
| `PUT /api/products/:id` | Update product fields, variant pricing, and inventory (`set` or `adjust`) | `:id` (numeric or GID); JSON: product fields, `price`/`variants[]`, `inventory` (`{ mode, quantity\|delta, changeFromQuantity, locationId, variantId }`) |
| `POST /api/webhooks/products-update` | Receive Shopify `products/update` webhook, verify HMAC on raw bytes, deduplicate | Headers: `X-Shopify-Hmac-Sha256`, `X-Shopify-Topic`, `X-Shopify-Shop-Domain`, `X-Shopify-Webhook-Id` |
| `GET /api/webhooks/events` | Inspect recorded deduplicated webhook events | `?limit=50` |

---

## 5. Error Handling, Rate Limiting & Security

- **Raw Body HMAC Verification:** `/api/webhooks` mounts `express.raw({ type: 'application/json' })` *before* global `express.json()` so `crypto.createHmac('sha256', secret)` hashes the exact raw bytes received and compares with `crypto.timingSafeEqual`.
- **Idempotent Webhook Processing:** Uses `X-Shopify-Webhook-Id` (or fallback composite key) persisted to `WEBHOOK_STORE_PATH` (`./data/webhook-events.json`) so duplicate deliveries return `200 OK` (`duplicate: true`) without creating duplicate records.
- **Rate Limits & Transient Failures:** `ShopifyGraphQLClient` handles HTTP `429` (respecting `Retry-After`), HTTP `5xx`, GraphQL `THROTTLED` errors, and network/timeout errors using exponential backoff with jitter.
- **Credential & Log Hygiene:** `src/utils/logger.js` automatically redacts `adminAccessToken`, `webhookSecret`, `shpat_*` tokens, `authorization`, and personal fields (`email`, `phone`, `address`).

---

## 6. Testing with Postman & Live Shopify Webhooks

1. Import [shopify-product-api.postman_collection.json](postman/shopify-product-api.postman_collection.json) into Postman.
2. Set `webhookSecret` and `shopDomain` in the collection variables.
3. Run `POST /api/products` (automatically saves `productId` variable) → `GET /api/products` → `PUT /api/products/:id`.
4. Run `POST /api/webhooks/products-update` twice: the first returns `status: "processed"`, and the second returns `status: "already_processed", duplicate: true`. The pre-request script automatically signs the raw body with `X-Shopify-Hmac-Sha256`.
5. To test live webhooks from Shopify Admin, expose port `3001` via a tunnel (e.g., `ngrok http 3001`) and register `https://<tunnel-url>/api/webhooks/products-update` under **Shopify Admin → Settings → Notifications → Webhooks** (`Product update`, JSON format).

---

## 7. Postman Verification Screenshots

### `GET /health`
![Postman Health Check](docs/screenshots/postman-health-check.png)

### `GET /api/products` (Status Filtering, Variants & Cursor Pagination)
![GET /api/products — Product Fields](docs/screenshots/get-products-1-header.png)
![GET /api/products — Variants & Inventory Levels](docs/screenshots/get-products-2-variants.png)
![GET /api/products — Cursor Pagination](docs/screenshots/get-products-3-pagination.png)

### `POST /api/products` (Multi-Variant Product Creation & Location Inventory Setup)
![POST /api/products — Created Product](docs/screenshots/post-products-1-product.png)
![POST /api/products — Custom Options](docs/screenshots/post-products-2-options.png)
![POST /api/products — Created Variants](docs/screenshots/post-products-3-variants.png)
![POST /api/products — Location Inventory Levels](docs/screenshots/post-products-4-inventory-levels.png)
![POST /api/products — Idempotent Inventory Adjustment](docs/screenshots/post-products-5-inventory-updates.png)

### `PUT /api/products/:id` (Product, Variant Price & Location Inventory Update)
![PUT /api/products/:id — Idempotent Inventory Update](docs/screenshots/put-product-inventory-update.png)
