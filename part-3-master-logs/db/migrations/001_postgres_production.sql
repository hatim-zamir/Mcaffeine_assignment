-- Production PostgreSQL Reference Migration
-- Includes JSONB columns, GIN search indexes, and monthly range partitioning on event_timestamp_utc.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS stores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_name TEXT NOT NULL,
  shop_domain TEXT NOT NULL UNIQUE,
  installation_status TEXT NOT NULL CHECK (installation_status IN ('connected', 'disconnected', 'revoked')),
  token_reference TEXT NOT NULL, -- KMS / Secret Manager ARN reference, never plaintext token
  approved_window_start_ist TIME NOT NULL DEFAULT '09:00',
  approved_window_end_ist TIME NOT NULL DEFAULT '21:00',
  connected_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_synced_at_utc TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS actors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  external_actor_id TEXT,
  display_name TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('staff', 'collaborator', 'app', 'api_integration', 'deployment_pipeline', 'unknown')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  first_seen_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID REFERENCES stores(id) ON DELETE SET NULL,
  shop_domain TEXT NOT NULL,
  topic TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  received_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processing_status TEXT NOT NULL CHECK (processing_status IN ('queued', 'processed', 'failed', 'dead_letter')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  UNIQUE (shop_domain, topic, delivery_id)
);

CREATE TABLE IF NOT EXISTS resource_snapshots (
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, resource_type, resource_id)
);

CREATE TABLE IF NOT EXISTS activities (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  source_event_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  category TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  resource_name TEXT NOT NULL,
  action TEXT NOT NULL,
  description TEXT NOT NULL,
  actor_id UUID REFERENCES actors(id),
  actor_name TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  attribution_status TEXT NOT NULL,
  source TEXT NOT NULL,
  changed_fields JSONB,
  previous_values JSONB,
  updated_values JSONB,
  diff_status TEXT NOT NULL,
  diff_note TEXT,
  outside_deployment_window BOOLEAN NOT NULL DEFAULT FALSE,
  event_timestamp_utc TIMESTAMPTZ NOT NULL,
  received_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (id, event_timestamp_utc),
  UNIQUE (store_id, source_event_id, event_timestamp_utc)
) PARTITION BY RANGE (event_timestamp_utc);

CREATE INDEX IF NOT EXISTS idx_pg_activities_store_time
  ON activities (store_id, event_timestamp_utc DESC);
CREATE INDEX IF NOT EXISTS idx_pg_activities_facets
  ON activities (category, action, actor_type);
CREATE INDEX IF NOT EXISTS idx_pg_activities_changed_gin
  ON activities USING GIN (changed_fields);
