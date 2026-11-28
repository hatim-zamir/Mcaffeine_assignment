# GraphQL Operations Reference (Shopify Admin API `2026-10`)

All Admin API calls target `POST https://{storeDomain}/admin/api/2026-10/graphql.json`.

## Queries (`src/shopify/queries.js`)
1. `GetProducts`: Cursor-paginated `products(first: $first, after: $after, query: $query, sortKey: UPDATED_AT, reverse: true)` including variants, `inventoryItem`, and `inventoryLevels`.
2. `GetProductById`: Fetches a single `product(id: $id)` with variants and location inventory levels.
3. `GetProductVariantsPage`: Cursor-paginates remaining variants when `variants.pageInfo.hasNextPage` is `true` (>100 variants).
4. `GetLocations`: Cursor-paginates `locations(first: $first, after: $after)` to resolve an active fulfillment location when no explicit `locationId` is passed.

## Mutations (`src/shopify/mutations.js`)
1. `CreateProduct` (`productCreate(product: $product)`): Creates the product record (`ProductCreateInput`) and `productOptions` when custom variants are supplied.
2. `CreateProductVariantsBulk` (`productVariantsBulkCreate(..., strategy: REMOVE_STANDALONE_VARIANT)`): Creates multi-option variants using `ProductVariantsBulkInput` (`optionValues`, `price`, `compareAtPrice`, `inventoryItem: { sku, tracked }`).
3. `UpdateProduct` (`productUpdate(product: $product)`): Updates product-level fields (`title`, `descriptionHtml`, `vendor`, `productType`, `tags`, `status`).
4. `UpdateProductVariantsBulk` (`productVariantsBulkUpdate(productId: $productId, variants: $variants)`): Updates variant pricing (`price`, `compareAtPrice`), `barcode`, and `inventoryItem` attributes (`sku`, `tracked`).
5. `UpdateInventoryItem` (`inventoryItemUpdate(id: $id, input: { tracked: true })`): Enables inventory tracking on the distinct `InventoryItem` resource.
6. `ActivateInventoryAtLocation` (`inventoryActivate(inventoryItemId, locationId) @idempotent(key: $idempotencyKey)`): Stocks/activates the `InventoryItem` at the target `Location` before setting quantities (required by `2026-10` to include `@idempotent`).
7. `SetInventoryQuantities` (`inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey)`): Sets absolute `available` stock at a specific `locationId` using `2026-10`'s mandatory `changeFromQuantity` field (`null` to opt out of compare-and-swap, or an integer for optimistic concurrency protection).
8. `AdjustInventoryQuantities` (`inventoryAdjustQuantities(input: $input) @idempotent(key: $idempotencyKey)`): Applies relative `delta` adjustments when `mode: "adjust"` is requested.
