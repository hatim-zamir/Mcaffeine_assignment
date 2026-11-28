-- MVP SQLite Schema for Centralized Multi-Store Shopify Audit Log System

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  store_name TEXT NOT NULL,
  shop_domain TEXT NOT NULL UNIQUE,
  installation_status TEXT NOT NULL DEFAULT 'connected',
  auth_mode TEXT NOT NULL DEFAULT 'client_credentials',
  encrypted_credentials TEXT NOT NULL,
  token_reference TEXT NOT NULL,
  approved_window_start_ist TEXT DEFAULT '09:00',
  approved_window_end_ist TEXT DEFAULT '21:00',
  connected_at_utc TEXT NOT NULL,
  last_synced_at_utc TEXT
);

CREATE TABLE IF NOT EXISTS actors (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  external_actor_id TEXT,
  display_name TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  metadata_json TEXT,
  first_seen_utc TEXT NOT NULL,
  last_seen_utc TEXT NOT NULL,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_actors_store_ext
  ON actors (store_id, external_actor_id, actor_type);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  store_id TEXT,
  shop_domain TEXT NOT NULL,
  topic TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  received_at_utc TEXT NOT NULL,
  processing_status TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  payload_json TEXT,
  UNIQUE (shop_domain, topic, delivery_id)
);

CREATE INDEX IF NOT EXISTS idx_deliveries_status
  ON webhook_deliveries (processing_status, received_at_utc);

CREATE TABLE IF NOT EXISTS resource_snapshots (
  store_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  PRIMARY KEY (store_id, resource_type, resource_id),
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  shop_domain TEXT NOT NULL,
  store_name TEXT NOT NULL,
  source_event_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  category TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  resource_name TEXT NOT NULL,
  action TEXT NOT NULL,
  description TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  attribution_status TEXT NOT NULL DEFAULT 'missing',
  source TEXT NOT NULL,
  changed_fields_json TEXT,
  previous_values_json TEXT,
  updated_values_json TEXT,
  diff_status TEXT NOT NULL DEFAULT 'unavailable',
  diff_note TEXT,
  outside_deployment_window INTEGER NOT NULL DEFAULT 0,
  event_timestamp_utc TEXT NOT NULL,
  received_at_utc TEXT NOT NULL,
  metadata_json TEXT,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE,
  UNIQUE (store_id, source_event_id)
);

CREATE INDEX IF NOT EXISTS idx_activities_store_time
  ON activities (store_id, event_timestamp_utc DESC);
CREATE INDEX IF NOT EXISTS idx_activities_category_action
  ON activities (category, action, actor_type);
CREATE INDEX IF NOT EXISTS idx_activities_resource
  ON activities (resource_id, resource_name);
