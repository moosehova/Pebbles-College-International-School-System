-- Adds tokens_valid_after to users to support session invalidation on password reset.
-- When a password is reset, tokens_valid_after is set to NOW().  The authenticate
-- middleware rejects any JWT whose iat (issued-at) is before this timestamp, forcing
-- a re-login. This provides a lightweight revocation mechanism without a blocklist.
ALTER TABLE users ADD COLUMN IF NOT EXISTS tokens_valid_after TIMESTAMPTZ;
