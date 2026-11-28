# Centralized Multi-Store Shopify Activity & Audit Log Architecture

## 1. End-to-End Architecture Diagram

```mermaid
flowchart LR
  subgraph Stores["Connected Shopify Stores & Repos"]
    S1["Store A (Shopify Admin / Apps)"]
    S2["Store B (Shopify Admin / Apps)"]
    GIT["GitHub / CI-CD Pipeline"]
  end

  subgraph Ingestion["Ingestion & Verification Layer"]
    WH["POST /api/webhooks/shopify<br/>(Raw Body + X-Shopify-Hmac-Sha256)"]
    CI["POST /api/webhooks/deployments<br/>(Raw Body + X-Hub-Signature-256)"]
    GQL["POST /api/stores/:id/sync-events<br/>(Admin GraphQL events / BasicEvent)"]
  end

  subgraph Async["Async Buffer & Reliability"]
    DEL["webhook_deliveries<br/>(UNIQUE store + topic + delivery_id)"]
    Q["Processing Queue<br/>(Exponential Backoff Retries)"]
    DLQ["Dead-Letter Queue<br/>(GET /api/dlq + Manual Replay)"]
  end

  subgraph Processing["Normalization & Enrichment"]
    NORM["Event Normalizer<br/>(Category, Action, Explicit Actor Attribution)"]
    SNAP["Snapshot Diff Engine<br/>(resource_snapshots -> before/after diff)"]
    WIN["IST Window & Lag Evaluator<br/>(UTC storage -> Asia/Kolkata display)"]
  end

  subgraph Storage["Central Database"]
    DB[("SQLite (MVP) / PostgreSQL (Prod)<br/>stores, activities, actors, snapshots")]
  end

  subgraph UI["Dashboard & APIs"]
    API["REST APIs (/api/activities, /summary, /export)"]
    SSE["SSE Stream (/api/events/stream)"]
    DASH["Master Audit Dashboard (IST View + Diff Drawer)"]
  end

  S1 -->|Webhooks| WH
  S2 -->|Webhooks| WH
  S1 & S2 -->|GraphQL Pull| GQL
  GIT -->|Deploy Webhook| CI

  WH --> DEL --> Q
  CI --> DEL
  Q -->|Retry exhausted| DLQ
  Q --> NORM
  GQL --> NORM
  NORM --> SNAP --> WIN --> DB

  DB --> API --> DASH
  WIN --> SSE --> DASH
```

---

## 2. Activity Categories: Implemented in MVP vs. Proposed Production Integrations

| Category | MVP Prototype Status | Mechanism in MVP / Proposed Production Integration |
|---|---|---|
| **Products** | **Implemented** | Webhooks (`products/create`, `products/update`, `products/delete`, `inventory_levels/update`) + GraphQL `BasicEvent` sync + snapshot diffs. |
| **Collections** | **Implemented** | Webhooks (`collections/create`, `collections/update`, `collections/delete`) + GraphQL `BasicEvent` sync. |
| **Discounts** | **Implemented** | Webhooks (`discounts/create`, `discounts/update`, `discounts/delete`) + GraphQL `BasicEvent` sync. |
| **Themes & Code** | **Implemented** | Shopify theme webhooks (`themes/create`, `themes/publish`, `themes/update`) + dedicated CI/CD deployment webhook (`POST /api/webhooks/deployments`). |
| **Pages & Blogs** | **Normalizer ready** | Supported via `pages/*` and `articles/*` webhook topics and GraphQL `BasicEvent` `subjectType`. |
| **Navigation** | **Proposed** | Shopify exposes limited menu webhooks; production design uses scheduled GraphQL `menus` snapshot polling (`read_online_store_navigation`) + diffing. |
| **Store Settings** | **Partial / Proposed** | Only `shop/update` webhook exists for basic shop metadata; tax/checkout/payment settings changes are largely unexposed by Admin API and require Shopify Plus Audit / Admin Activity export where available. |
| **Staff & Access** | **Proposed (Platform-Limited)** | Shopify does not emit standard resource webhooks for all staff invite/role/permission edits; requires Enterprise/Plus organization audit logs or identity-provider (SSO/Okta) logs. |
| **Apps** | **Partial** | `app/uninstalled` webhook + GraphQL `BasicEvent.attributeToApp` (`appTitle`) identify app-initiated actions; granular app configuration changes require custom app instrumentation. |

---

## 3. Platform Limitations & Coverage Gaps (Section 3.10)

1. **Actor Attribution Is Partial:** Standard Shopify resource webhooks (`products/update`, `collections/update`, etc.) do **not** include the staff user ID or email who clicked Save in Shopify Admin. This system **never** assumes the store owner made the change—it marks attribution as `unknown` (`"Unknown / not supplied by webhook"`) and supplements via GraphQL `BasicEvent` (`attributeToUser`, `attributeToApp`, `author`, `appTitle`).
2. **Before / After Values Require Snapshots:** Shopify webhooks only contain the *new* resource state (and `delete` webhooks contain only the ID). The MVP solves this for tracked webhooks using `resource_snapshots`, while noting that the very first event for an unseen resource or direct GraphQL `BasicEvent` pulls lack prior field values (`diff_status: "unavailable"`).
3. **Theme Editor vs. Admin Code vs. Git/CI:** Theme Editor saves inside Shopify Admin do not emit granular per-line file diffs over webhooks; CI/CD deployments do via GitHub Actions webhooks (`commit_sha`, `branch`, `author`, `changed_files`). Production stores should enforce Git-backed themes and restrict direct Theme Code Editor access.
4. **No 100% Admin Action Coverage:** Billing settings, payment gateway edits, staff permission modifications, and checkout script/extensibility settings are not uniformly exposed via public Shopify webhooks on standard plans.

---

## 4. Architecture Walkthrough — Key Design Answers (Section 3.11)

1. **How to onboard, authenticate, and disconnect multiple stores securely:**
   - Each store is onboarded via OAuth 2.0 (multi-merchant public/custom app) or Shopify 2026 Dev Dashboard `client_credentials` (internal org stores).
   - Store credentials (`clientSecret`, `adminAccessToken`, `webhookSecret`) are encrypted at rest (AES-256-GCM in MVP; AWS KMS / Secret Manager ARN referenced by `token_reference` in production) and never logged or returned to the frontend.
   - Disconnecting revokes tokens/webhooks, marks `installation_status = 'disconnected'`, and freezes ingestion while preserving historical audit logs per retention policy.
2. **How webhooks are verified, deduplicated, and processed:**
   - Express mounts `express.raw({ type: 'application/json' })` before JSON parsing so `X-Shopify-Hmac-Sha256` (or `X-Hub-Signature-256`) is verified over exact raw bytes with `crypto.timingSafeEqual`.
   - `webhook_deliveries` enforces `UNIQUE(shop_domain, topic, delivery_id)` (`X-Shopify-Webhook-Id`), returning `200` for duplicate replays and pushing new deliveries onto the async queue (`202 Accepted`) within Shopify's 5-second timeout budget.
3. **Handling late or out-of-order events:**
   - `event_timestamp_utc` (when the change occurred in Shopify) and `received_at_utc` (when ingested) are stored separately so ingestion lag is visible.
   - `resource_snapshots` updates include a timestamp monotonicity guard (`event_timestamp_utc >= existing.updated_at_utc`) so a delayed older webhook never overwrites a newer resource snapshot.
4. **Identifying actors when webhooks omit user identity:**
   - Webhooks default to `actor_type = 'unknown'` (`attribution_status = 'missing'`).
   - GraphQL `events` (`BasicEvent`) enrichment resolves `attributeToApp` (`appTitle`) and `attributeToUser` (`author`), and internal tools/apps tag mutations via custom app instrumentation.
5. **Capturing theme code changes (Git/CI vs. Shopify Admin):**
   - Shopify `themes/*` webhooks track theme creation, publishing, and theme metadata updates inside Admin (`source = 'Shopify Webhook'`).
   - CI/CD webhooks (`POST /api/webhooks/deployments`) track Git commit SHA, author, branch, target theme, and changed files (`source = 'CI/CD Pipeline'`), plus flag deployments outside approved IST windows.
6. **Scaling ingestion & querying as stores and events grow:**
   - Replace the MVP's in-process queue + SQLite with **API Gateway → SQS / Kafka → stateless worker pool + DLQ**, and **PostgreSQL partitioned monthly by `event_timestamp_utc`** (see `db/migrations/001_postgres_production.sql`) with composite `(store_id, event_timestamp_utc DESC)` and GIN JSONB indexes, plus keyset/cursor pagination and cold archiving to S3/Parquet after 90 days.
7. **Retention, privacy, and tenant authorization:**
   - Store-level RBAC ensures operators only query `store_id`s in their permitted tenant scope.
   - Avoid storing unnecessary customer PII; redact secrets and restrict CSV exports to audited admin roles with configurable hot retention (e.g., 90–180 days) and immutable cold compliance archive (1–7 years).
