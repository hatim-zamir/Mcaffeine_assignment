# Sample Event Payloads (Redacted)

## 1. Shopify `products/update` Webhook Payload (Inbound)

```json
{
  "id": 15506895044660,
  "admin_graphql_api_id": "gid://shopify/Product/15506895044660",
  "title": "Coffee Body Scrub Pro",
  "handle": "coffee-body-scrub-2",
  "status": "active",
  "vendor": "Demo",
  "product_type": "Skincare",
  "variants": [
    {
      "id": 68154913652788,
      "title": "Default Title",
      "price": "499.00",
      "compare_at_price": "549.00",
      "sku": "COFFEE-001",
      "inventory_quantity": 40
    }
  ],
  "updated_at": "2026-11-27T21:38:36Z"
}
```
*Headers:* `X-Shopify-Topic: products/update`, `X-Shopify-Shop-Domain: hatim-mcaffiene-assignment.myshopify.com`, `X-Shopify-Webhook-Id: <uuid>`, `X-Shopify-Hmac-Sha256: <base64-hmac>`

---

## 2. Shopify Admin GraphQL `BasicEvent` Payload (Enrichment Pull)

```json
{
  "id": "gid://shopify/BasicEvent/422690323",
  "createdAt": "2026-11-27T21:38:36Z",
  "action": "update",
  "appTitle": "Product Management API",
  "author": null,
  "attributeToApp": true,
  "attributeToUser": false,
  "message": "Product Management API updated product Coffee Body Scrub Pro.",
  "subjectType": "PRODUCT",
  "subject": {
    "__typename": "Product",
    "id": "gid://shopify/Product/15506895044660",
    "title": "Coffee Body Scrub Pro"
  }
}
```

---

## 3. CI/CD Theme Deployment Webhook (`POST /api/webhooks/deployments`)

```json
{
  "shop_domain": "hatim-mcaffiene-assignment.myshopify.com",
  "commit_sha": "a94f12e8b4c9d1122",
  "previous_commit": "7c10be39a001",
  "branch": "main",
  "author": "hatim-dev",
  "target_theme": "Dawn Production",
  "theme_id": "192837465",
  "changed_files": [
    "sections/multipurpose-listing.liquid",
    "snippets/listing-card.liquid",
    "assets/section-multipurpose-listing.css"
  ],
  "ci_provider": "GitHub Actions",
  "timestamp": "2026-11-27T21:00:00Z"
}
```
*Headers:* `X-Hub-Signature-256: sha256=<hex-hmac>`, `X-GitHub-Delivery: <uuid>`
