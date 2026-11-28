# Part 3 — Centralized Shopify Store Activity & Audit Log System (MVP)

Multi-store event-driven audit log prototype built with **Node.js**, **Express**, **SQLite (`sql.js`)**, **Server-Sent Events (SSE)**, and **Shopify Admin GraphQL API `2026-10`**.

---

## 1. Quick Start

```bash
cd part-3-master-logs
npm install
cp .env.example .env
npm test
npm run dev
```

Open **`http://localhost:3002`** in your browser to view the **Centralized Master Audit Logs Dashboard**.

### Try It Immediately (Two Ways)
1. **Multi-Store Simulation (1 click):** Click **Simulate Multi-Store Demo** in the top bar. It connects two demo stores, ingests product create/update (showing a **field-level before/after diff**), collection create, discount update (highlighting **`Unknown / not supplied by webhook`** actor attribution), and a late-night CI/CD deployment flagged **Outside Approved IST Window**.
2. **Connect Your Live Shopify Dev Store:** Click **+ Connect Store**, enter `hatim-mcaffiene-assignment.myshopify.com` + your Dev Dashboard **Client ID** and **Client Secret**, then click **Sync Live Shopify Events** on the store card to pull real GraphQL `events` (`BasicEvent`) from your live store into the dashboard (including events from Part 2!).

---

## 2. Implemented API Endpoints

| Endpoint | Purpose |
|---|---|
| `POST /api/stores/connect` | Onboard/connect a Shopify store with AES-256-GCM encrypted credentials |
| `GET /api/stores` | List connected stores (never returns credentials/tokens) |
| `POST /api/stores/:id/sync-events` | Pull live GraphQL `events` (`BasicEvent`) from Shopify Admin API `2026-10` |
| `DELETE /api/stores/:id` | Disconnect a store while preserving historical audit logs |
| `POST /api/webhooks/shopify` | Receive, raw-HMAC verify, deduplicate, and enqueue Shopify resource webhooks |
| `POST /api/webhooks/deployments` | Receive `X-Hub-Signature-256`-verified CI/CD theme deployment events |
| `GET /api/activities` | Query activities with store/category/action/actor/date/search/window filters + pagination |
| `GET /api/activities/:id` | Detailed view with IST/UTC timestamps, lag, attribution status & before/after diff |
| `GET /api/activities/summary` | Dashboard summary metrics (by store, category, unknown actors, out-of-window, DLQ) |
| `GET /api/activities/export` | Download filtered audit logs as CSV (with IST timestamps) |
| `GET /api/events/stream` | Server-Sent Events (SSE) stream for real-time dashboard updates |
| `GET /api/dlq` & `POST /api/dlq/:id/retry` | Inspect and replay dead-lettered webhook deliveries |

---

## 3. Required Shopify API Scopes

- `read_products`, `read_inventory`, `read_locations` (for product/inventory events & `BasicEvent` subjects)
- `read_themes` (for theme events)
- `read_discounts` (for discount events)
- `read_content` (for pages/blogs/articles)

---

## 4. Documentation & Production Reference

- **Architecture Diagram, Walkthrough Q&A & Limitations:** [docs/architecture.md](docs/architecture.md)
- **Sample Redacted Payloads:** [docs/sample-payloads.md](docs/sample-payloads.md)
- **MVP SQLite Migration:** [db/migrations/001_initial_schema.sql](db/migrations/001_initial_schema.sql)
- **Production PostgreSQL Partitioned Migration:** [db/migrations/001_postgres_production.sql](db/migrations/001_postgres_production.sql)

---

## 5. Demo Recording
- [Part 3 End-to-End Demo: Shopify Admin → Master Audit Dashboard (MP4)](docs/recordings/part-3-master-logs-demo.mp4) — Demonstrates creating `Demo Product` in Shopify Admin, syncing live GraphQL `BasicEvent` records into the Master Dashboard, IST timestamp formatting, actor attribution, and the Activity Details drawer.
