const PRODUCT_FRAGMENT = `
  fragment ProductFields on Product {
    id
    legacyResourceId
    title
    handle
    description
    descriptionHtml
    status
    vendor
    productType
    tags
    createdAt
    updatedAt
    options {
      id
      name
      values
    }
    variants(first: 100) {
      edges {
        node {
          id
          legacyResourceId
          title
          sku
          barcode
          price
          compareAtPrice
          inventoryQuantity
          selectedOptions {
            name
            value
          }
          inventoryItem {
            id
            tracked
            inventoryLevels(first: 10) {
              edges {
                node {
                  id
                  location {
                    id
                    name
                  }
                  quantities(names: ["available", "on_hand"]) {
                    name
                    quantity
                  }
                }
              }
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const PRODUCTS_LIST_QUERY = `
  ${PRODUCT_FRAGMENT}
  query GetProducts($first: Int!, $after: String, $query: String) {
    products(first: $first, after: $after, query: $query, sortKey: UPDATED_AT, reverse: true) {
      edges {
        cursor
        node {
          ...ProductFields
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
    }
  }
`;

const PRODUCT_BY_ID_QUERY = `
  ${PRODUCT_FRAGMENT}
  query GetProductById($id: ID!) {
    product(id: $id) {
      ...ProductFields
    }
  }
`;

const PRODUCT_VARIANTS_PAGE_QUERY = `
  query GetProductVariantsPage($id: ID!, $first: Int!, $after: String) {
    product(id: $id) {
      id
      variants(first: $first, after: $after) {
        edges {
          node {
            id
            legacyResourceId
            title
            sku
            barcode
            price
            compareAtPrice
            inventoryQuantity
            selectedOptions {
              name
              value
            }
            inventoryItem {
              id
              tracked
              inventoryLevels(first: 10) {
                edges {
                  node {
                    id
                    location {
                      id
                      name
                    }
                    quantities(names: ["available", "on_hand"]) {
                      name
                      quantity
                    }
                  }
                }
              }
            }
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

const LOCATIONS_QUERY = `
  query GetLocations($first: Int!, $after: String) {
    locations(first: $first, after: $after) {
      edges {
        node {
          id
          name
          isActive
          fulfillsOnlineOrders
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

module.exports = {
  PRODUCTS_LIST_QUERY,
  PRODUCT_BY_ID_QUERY,
  PRODUCT_VARIANTS_PAGE_QUERY,
  LOCATIONS_QUERY,
};
