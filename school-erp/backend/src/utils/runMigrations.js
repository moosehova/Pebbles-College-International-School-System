/**
 * Startup migration runner.
 * Applies SQL migration files from /migrations in filename order.
 * Tracks applied migrations in a `schema_migrations` table so each file
 * runs exactly once across all deployments.
 */

const fs   = require('fs');
const path = require('path');
const pool = require('../config/database');

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'migrations');

// Ordered list of migration filenames to apply.
// Append new migrations to the END of this list — order is guaranteed.
const MIGRATION_FILES = [
  'add_allowance_breakdown.sql',
  'add_school_bank_details.sql',
  'add_document_issuances.sql',
  'add_roles.sql',
  'add_kiosk.sql',
  'add_oshc.sql',
  'fix_payroll_types_and_loans.sql',
  'add_admissions_v1_schema.sql',
  'add_book_loans_condition.sql',
  'add_token_revocation.sql',
  'add_admissions_extra_fields.sql',
];

// Singleton promise — subsequent callers (e.g. test suites) await the same run.
let _promise = null;

async function runMigrations() {
  const client = await pool.connect();
  try {
    // Create tracking table if it doesn't exist
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    for (const filename of MIGRATION_FILES) {
      // Check if already applied
      const check = await client.query(
        'SELECT 1 FROM schema_migrations WHERE filename = $1',
        [filename]
      );
      if (check.rowCount > 0) continue;

      const sqlPath = path.join(MIGRATIONS_DIR, filename);
      if (!fs.existsSync(sqlPath)) {
        console.warn(`[migrations] File not found, skipping: ${filename}`);
        continue;
      }

      const sql = fs.readFileSync(sqlPath, 'utf8');
      console.log(`[migrations] Applying: ${filename}`);
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1)',
        [filename]
      );
      console.log(`[migrations] Applied:  ${filename}`);
    }
  } finally {
    client.release();
  }
}

// Returns a promise that resolves when all migrations are done.
// Calling this multiple times returns the same promise (idempotent for callers
// such as test helpers that want to await completion without triggering a second run).
function startMigrations() {
  if (!_promise) _promise = runMigrations();
  return _promise;
}

module.exports = startMigrations;
module.exports.startMigrations = startMigrations;
