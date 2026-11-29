-- Shared cross-instance rate-limit counters for sensitive authentication
-- routes. Store only HMACed client identifiers, never raw IP addresses.
CREATE TABLE IF NOT EXISTS api_rate_limit_buckets (
  limiter_name TEXT NOT NULL,
  key_hash CHAR(64) NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  reset_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (limiter_name, key_hash)
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limit_buckets_reset_at
  ON api_rate_limit_buckets (reset_at);

COMMENT ON TABLE api_rate_limit_buckets IS
  'Shared fixed-window counters for sensitive API endpoints. key_hash is an HMAC; raw client identifiers are not stored.';
