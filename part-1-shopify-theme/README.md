# Part 1 — Reusable Shopify Multipurpose Listing Section

## 1. File Structure

```text
part-1-shopify-theme/
├── theme/
│   ├── assets/
│   │   ├── section-multipurpose-listing.css   # Section-scoped responsive CSS (grid & slider)
│   │   └── section-multipurpose-listing.js    # Isolated <multipurpose-listing> Custom Element
│   ├── sections/
│   │   └── multipurpose-listing.liquid        # Dynamic OS 2.0 section + schema
│   ├── snippets/
│   │   └── listing-card.liquid                # Unified card component for all 4 content types
│   └── templates/
│       ├── index.json                         # Multi-instance homepage example
│       └── product.json                       # Dynamic source metafield binding example
├── preview/
│   └── index.html                             # Local browser preview harness (loads theme CSS/JS)
└── README.md                                  # Setup, Shopify Admin & architectural notes
```

---

## 2. Features & Content Types

| Content Type | Merchant Selection Mechanism | Rendered Card Fields |
|---|---|---|
| **Products** | `product_list` (priority) or `collection` fallback | Product image (with SVG fallback), optional `custom.card_badge` metafield badge, Sale/Sold-out badge, vendor (optional), title, price (`price_min` if `price_varies`), compare-at price (when `> price`), accessible link. |
| **Collections** | `collection_list` | Collection image (falls back to first product image or SVG placeholder), optional `custom.card_badge`, title, optional truncated description, link. |
| **Blog articles** | `blog` | Featured image (with SVG fallback), `<time>` published date, title, truncated `excerpt_or_content`, link. |
| **Pages** | `page_item` blocks (priority) or `page_menu` (`link_list` filtering `page_link`) | Page title, featured image (`block.settings.featured_image` → `page.metafields.custom.featured_image` → graceful SVG placeholder), optional excerpt (`block.settings.custom_excerpt` → `page.metafields.custom.summary` → `page.content`), link. |

> **Why Pages use blocks or a navigation menu:** Shopify's Online Store 2.0 section schema provides `product_list`, `collection_list`, `blog`, and `link_list`, but does **not** offer a `page_list` input or a native `page.image` Liquid property. Supporting both `page_item` blocks (with optional image/excerpt overrides) and a `link_list` menu plus `page.metafields.custom.featured_image` keeps all page rendering 100% dynamic without hardcoding.

---

## 3. Shopify Admin & Metafield Configuration (Section 1.2)

### 3.1 Product Metafield Definitions

Create in **Shopify Admin → Settings → Custom data → Products → Add definition**:

1. **Product Card Badge**
   - **Name:** `Card Badge`
   - **Namespace and key:** `custom.card_badge`
   - **Type:** `Single line text` (one value)
   - **Example value on test product:** `Bestseller` or `Caffeine Powered`
   - **How it renders:** Automatically displayed as a pill badge on product cards when `Show metafield badge` is enabled.

2. **Related Collection (for Dynamic Sources on Product Templates)**
   - **Name:** `Related Collection`
   - **Namespace and key:** `custom.related_collection`
   - **Type:** `Collection` (one value)
   - **Example value on test product:** Select e.g. `Body Care` collection.

3. **Routine Heading (optional Dynamic Source text)**
   - **Name:** `Routine Heading`
   - **Namespace and key:** `custom.routine_heading`
   - **Type:** `Single line text`
   - **Example value:** `Complete your coffee ritual`

### 3.2 Collection Metafield Definition

Create in **Shopify Admin → Settings → Custom data → Collections → Add definition**:

- **Name:** `Collection Card Badge`
- **Namespace and key:** `custom.card_badge`
- **Type:** `Single line text`
- **Example value on test collection:** `New Arrival` or `Top Rated`

### 3.3 Optional Page Metafields (for Page Featured Images & Summaries)

Create in **Shopify Admin → Settings → Custom data → Pages → Add definition**:

- `custom.featured_image` — **Type:** `File` (Images only)
- `custom.summary` — **Type:** `Multi-line text`

### 3.4 Using Dynamic Sources in the Theme Editor

1. Open **Online Store → Themes → Customize** and navigate to the **Default product** template.
2. Click **Add section → Multipurpose listing**.
3. Next to **Products from collection**, **Heading**, or **CTA URL**, click the **Connect dynamic source** (database cylinder) icon and bind `custom.related_collection` / `custom.routine_heading`.
4. See [theme/templates/product.json](theme/templates/product.json) for the resulting template JSON structure.

---

## 4. Template Availability, Unavailable Content & Performance Notes

### Template Availability & Template JSON
- The section defines `"presets": [{ "name": "Multipurpose listing" }]` and `"disabled_on": { "groups": ["header", "footer"] }`. That makes it addable multiple times across any JSON template (`index.json`, `product.json`, `collection.json`, `page.json`, `blog.json`, `article.json`) while keeping it out of header/footer template groups.
- Template JSON files (`templates/index.json`, `templates/product.json`) reference sections by their file basename (`"type": "multipurpose-listing"`) inside the `"sections"` object and control render sequence via the `"order"` array.

### Handling Unavailable, Unpublished, or Non-Renderable Content
- **Products & Collections:** Shopify's Liquid storefront engine automatically omits draft, archived, or unpublished-channel resources from `collection.products`, `product_list`, and `collection_list`. Products that are published but out of stock (`product.available == false`) still render cleanly with a `Sold out` badge.
- **Blog Articles:** The section explicitly guards `article != blank and article.published_at != blank` so scheduled/draft articles never render prematurely.
- **Empty / Deleted Resources:** If all referenced resources are deleted or unpublished (`items_count == 0`):
  - On the **live storefront** (`request.design_mode == false`), the section outputs nothing so merchants never have broken empty shells.
  - Inside the **Theme Editor** (`request.design_mode == true`), clean placeholder cards render so the merchant can configure the data source visually.
- **Missing Images / Optional Fields:** Missing images render an inline SVG placeholder inside the fixed `aspect-ratio` media container (preventing layout shift). Missing descriptions, compare-at prices, or metafields are skipped without empty whitespace.

### Image Optimization, Performance & Maintainability
- **Responsive `srcset` & `sizes`:** `listing-card.liquid` uses Shopify's `image_url: width: 900 | image_tag` with `widths: '240, 360, 540, 720, 900'` and a `sizes` attribute computed dynamically from `desktop_columns`.
- **CLS Prevention & Lazy Loading:** `image_tag` emits intrinsic `width` and `height` attributes paired with CSS `aspect-ratio`, `loading="lazy"`, and `decoding="async"`.
- **Zero-Dependency Storefront JS & CSS:** Native CSS `scroll-snap-type: x mandatory` handles smooth touch swiping without heavy carousel libraries. The `<multipurpose-listing>` Web Component scopes all DOM queries to `this`, uses `AbortController` + `ResizeObserver` for cleanup across Theme Editor section reloads, and avoids global selectors so multiple instances coexist safely on the same page.

---

## 5. Known Limitations
1. **Page Lists:** Because Shopify does not have a `page_list` schema setting, merchants configure multiple pages via `page_item` blocks or a `link_list` menu containing page links.
2. **Dynamic Color Alpha:** `color_modify: 'alpha'` requires a valid hex color in `text_color`; default `#111827` guarantees a safe fallback.
3. **Pagination / >20 Items:** Intentionally capped at 20 items (`max_items` range `2..20`) for storefront listing performance and DOM size hygiene; full catalogs belong on dedicated collection/blog templates with `paginate`.

---

## 6. Demo Recording
- [Part 1 Storefront & Responsive Demo (MP4)](docs/recordings/part-1-storefront-demo.mp4)
