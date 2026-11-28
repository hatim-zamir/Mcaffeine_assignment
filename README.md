# Shopify Technical Assignment — Complete Submission

This repository contains the complete implementation, architecture documentation, and testing artifacts across all three parts of the Shopify Technical Assignment.

---

## Repository Structure

| Component | Directory | Format & Highlights |
|---|---|---|
| **Part 1 — Shopify Theme & Frontend** | [`part-1-shopify-theme/`](part-1-shopify-theme/README.md) | Reusable OS 2.0 `multipurpose-listing` section + `listing-card` snippet supporting Products, Collections, Blog articles, and Pages; scoped CSS (`scroll-snap` touch swipe + grid fallback); isolated `<multipurpose-listing>` Web Component; metafields & dynamic source templates + local browser preview. |
| **Part 2 — Product Management API** | [`part-2-product-api/`](part-2-product-api/README.md) | Node.js + Express backend integrating with Shopify Admin GraphQL API **`2026-10`** (`GET/POST/PUT /api/products`, `POST /api/webhooks/products-update`), location-aware inventory (`inventoryItemUpdate`, `inventoryActivate`, `inventorySetQuantities` with `@idempotent` & `changeFromQuantity`), rate-limit backoff retries, raw-body HMAC verification, idempotency store, Postman collection, and unit/integration tests. |
| **Part 3 — Centralized Master Audit Logs** | [`part-3-master-logs/`](part-3-master-logs/README.md) | Multi-store event-driven audit log MVP (SQLite + Express + SSE + Vanilla JS dashboard) with AES-256-GCM encrypted store credentials, raw-HMAC webhook ingestion, async retry + Dead-Letter Queue, snapshot-based before/after field diffs, explicit missing-actor attribution, GraphQL `BasicEvent` sync, Git/CI deployment tracking, IST (`Asia/Kolkata`) display, CSV export, and full production architecture walkthrough. |

---

## Quick Verification Commands

```powershell
# Part 2 tests
cd part-2-product-api
npm test

# Part 3 tests
cd ../part-3-master-logs
npm test
```

## Security Checklist
- No live tokens, client secrets, or webhook signing keys are committed.
- Both backend projects include `.env.example` placeholder templates and `.gitignore` exclusions for `.env` and local runtime data.
