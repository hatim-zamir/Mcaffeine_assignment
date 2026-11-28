const PRODUCT_CREATE_MUTATION = `
  mutation CreateProduct($product: ProductCreateInput!) {
    productCreate(product: $product) {
      product {
        id
        legacyResourceId
        title
        handle
        status
        vendor
        productType
        tags
        variants(first: 50) {
          edges {
            node {
              id
              title
              price
              compareAtPrice
              sku
              inventoryQuantity
              inventoryItem {
                id
                tracked
              }
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_UPDATE_MUTATION = `
  mutation UpdateProduct($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      product {
        id
        legacyResourceId
        title
        handle
        descriptionHtml
        status
        vendor
        productType
        tags
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_VARIANTS_BULK_CREATE_MUTATION = `
  mutation CreateProductVariantsBulk(
    $productId: ID!
    $variants: [ProductVariantsBulkInput!]!
    $strategy: ProductVariantsBulkCreateStrategy
  ) {
    productVariantsBulkCreate(
      productId: $productId
      variants: $variants
      strategy: $strategy
    ) {
      productVariants {
        id
        legacyResourceId
        title
        price
        compareAtPrice
        sku
        selectedOptions {
          name
          value
        }
        inventoryItem {
          id
          tracked
          sku
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_VARIANTS_BULK_UPDATE_MUTATION = `
  mutation UpdateProductVariantsBulk(
    $productId: ID!
    $variants: [ProductVariantsBulkInput!]!
  ) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants {
        id
        legacyResourceId
        title
        price
        compareAtPrice
        sku
        inventoryItem {
          id
          tracked
          sku
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const INVENTORY_ITEM_UPDATE_MUTATION = `
  mutation UpdateInventoryItem($id: ID!, $input: InventoryItemInput!) {
    inventoryItemUpdate(id: $id, input: $input) {
      inventoryItem {
        id
        tracked
        sku
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const INVENTORY_ACTIVATE_MUTATION = `
  mutation ActivateInventoryAtLocation(
    $inventoryItemId: ID!
    $locationId: ID!
    $available: Int
    $idempotencyKey: String!
  ) {
    inventoryActivate(
      inventoryItemId: $inventoryItemId
      locationId: $locationId
      available: $available
    ) @idempotent(key: $idempotencyKey) {
      inventoryLevel {
        id
        quantities(names: ["available"]) {
          name
          quantity
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

// API version 2026-04+ through 2026-10 requires changeFromQuantity on each quantity
// and supports @idempotent(key: $idempotencyKey) for safe retries.
const INVENTORY_SET_QUANTITIES_MUTATION = `
  mutation SetInventoryQuantities(
    $input: InventorySetQuantitiesInput!
    $idempotencyKey: String!
  ) {
    inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
      inventoryAdjustmentGroup {
        reason
        referenceDocumentUri
        changes {
          name
          delta
          quantityAfterChange
        }
      }
      userErrors {
        code
        field
        message
      }
    }
  }
`;

const INVENTORY_ADJUST_QUANTITIES_MUTATION = `
  mutation AdjustInventoryQuantities(
    $input: InventoryAdjustQuantitiesInput!
    $idempotencyKey: String!
  ) {
    inventoryAdjustQuantities(input: $input) @idempotent(key: $idempotencyKey) {
      inventoryAdjustmentGroup {
        reason
        referenceDocumentUri
        changes {
          name
          delta
          quantityAfterChange
        }
      }
      userErrors {
        code
        field
        message
      }
    }
  }
`;

module.exports = {
  PRODUCT_CREATE_MUTATION,
  PRODUCT_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_CREATE_MUTATION,
  PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
  INVENTORY_ITEM_UPDATE_MUTATION,
  INVENTORY_ACTIVATE_MUTATION,
  INVENTORY_SET_QUANTITIES_MUTATION,
  INVENTORY_ADJUST_QUANTITIES_MUTATION,
};
