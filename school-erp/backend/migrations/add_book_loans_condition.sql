-- Adds returned_condition to book_loans.
-- This column was previously only added by scripts/migrate.js (build-time patching)
-- and was absent from the runtime migration runner, causing the library check-in
-- route to fail in environments that use only runtime migrations (e.g., the test suite).
ALTER TABLE book_loans ADD COLUMN IF NOT EXISTS returned_condition VARCHAR(20) DEFAULT 'good';
