/**
 * Startup migration runner.
 * Applies SQL migration files from /migrations in filename order.
 * Tracks applied migrations in a `schema_migrations` table so each file
 * runs exactly once across all deployments.
 *
 * Safety guarantees
 * ─────────────────
 * 1. Fatal on missing files:  A filename listed in MIGRATION_FILES that is
 *    absent from disk is a deployment error — it throws immediately rather
 *    than silently skipping the migration.
 *
 * 2. Cross-process advisory lock:  `pg_advisory_lock(hashtext('migrations'))`
 *    is acquired at the start and released when the client is returned to the
 *    pool.  Any concurrent invocation (e.g., two serverless cold-starts or a
 *    concurrent deployment) blocks until the first run completes, then finds
 *    all migrations already recorded and exits quickly.
 *
 * 3. Atomic apply + record:  Each migration's SQL and its schema_migrations
 *    INSERT run inside a single transaction.  If the SQL fails the INSERT is
 *    never committed, so the migration is NOT recorded as applied.  The next
 *    run will retry it.
 *
 * 4. Singleton promise:  startMigrations() caches its promise so test suites
 *    and cold-start paths that call it multiple times await the same run.
 */

const fs   = require('fs');
const path = require('path');
const pool = require('../config/database');
const { runtimeMigrationsEnabled } = require('../config/runtimeFlags');

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'migrations');

// Ordered list of migration filenames to apply.
// Append new migrations to the END of this list — order is guaranteed.
// A filename listed here that does not exist on disk is a fatal error.
const MIGRATION_FILES = [
  'add_allowance_breakdown.sql',
  'add_school_bank_details.sql',
  'add_document_issuances.sql',
  'add_roles.sql',
  'add_kiosk.sql',
  'add_oshc.sql',
  'fix_payroll_types_and_loans.sql',
  'add_admissions_v1_schema.sql',
  'add_token_revocation.sql',
  'add_admissions_extra_fields.sql',
  'add_phase_25a_schema.sql',
  'add_phase_25a_corrections.sql',
  'add_phase_25b_schema.sql',
  'add_phase_25b_corrections.sql',
  'add_admissions_manual_payments.sql',
  'add_admissions_document_review.sql',
  'add_assessment_delivery_mode.sql',
  'add_academic_calendar_lifecycle.sql',
  'add_class_placement_pending_stage.sql',
  'add_employee_statutory_deduction_controls.sql',
  'add_payroll_variable_earnings.sql',
  'add_payroll_custom_deductions.sql',
  'add_year_versioned_statutory_config.sql',
  'add_staff_contracts_and_payment_batches.sql',
  'add_payroll_contractor_wht_tax_point.sql',
  'add_october_payroll_complete_detail.sql',
  'add_staff_payment_methods.sql',
  'add_website_contact_live_chat.sql',
  'add_website_chat_attachments.sql',
  'add_employee_lifecycle_payroll_eligibility.sql',
  'align_initial_contract_dates_to_employment_date.sql',
  'add_shared_auth_rate_limits.sql',
  'add_id_card_issuances.sql',
];

// ─── Singleton ───────────────────────────────────────────────────────────────
let _promise = null;

// Runtime entry point (app startup / serverless cold start). With
// RUNTIME_MIGRATIONS=off it returns immediately and never touches the database.
function startMigrations() {
  if (!runtimeMigrationsEnabled()) {
    console.log('[migrations] RUNTIME_MIGRATIONS=off — skipping startup migrations.');
    return Promise.resolve();
  }
  if (!_promise) _promise = runMigrations();
  return _promise;
}

// Explicit, deliberate entry point for operator scripts (scripts/run-migrations.js,
// scripts/migrate-test-database.js). Not affected by RUNTIME_MIGRATIONS — the
// caller has chosen to migrate — but still subject to the EXPECTED_DATABASE_HOST
// guard enforced when config/database.js loads.
function applyMigrations() {
  return runMigrations();
}

// module.exports must be assigned BEFORE properties are added.
// Setting module.exports.MIGRATION_FILES before the reassignment loses the
// property because the reassignment replaces the whole exports object.
module.exports = startMigrations;
module.exports.startMigrations = startMigrations;
module.exports.applyMigrations = applyMigrations;
module.exports.MIGRATION_FILES = MIGRATION_FILES;

// ─────────────────────────────────────────────────────────────────────────────

async function runMigrations() {
  // ── Pre-flight: verify all listed migration files exist on disk ──────────
  // A missing file means a deployment was made without the required SQL file.
  // We catch this BEFORE connecting so the error is unambiguous.
  const missingFiles = MIGRATION_FILES.filter(
    filename => !fs.existsSync(path.join(MIGRATIONS_DIR, filename))
  );
  if (missingFiles.length > 0) {
    throw new Error(
      `[migrations] FATAL: Required migration file(s) not found on disk:\n` +
      missingFiles.map(f => `  - ${f}`).join('\n') +
      `\nDo not add a filename to MIGRATION_FILES until the SQL file is committed.`
    );
  }

  const client = await pool.connect();
  try {
    // ── Tracking table ──────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ── Cross-process advisory lock ─────────────────────────────────────────
    // hashtext() is stable across PostgreSQL restarts for the same string.
    // The lock is released automatically when the client is returned to the
    // pool (session-level lock, cleared on connection close or pool return).
    await client.query(`SELECT pg_advisory_lock(hashtext('schema_migrations_runner'))`);

    // ── Apply each pending migration atomically ─────────────────────────────
    for (const filename of MIGRATION_FILES) {
      const check = await client.query(
        'SELECT 1 FROM schema_migrations WHERE filename = $1',
        [filename]
      );
      if (check.rowCount > 0) continue;

      const sqlPath = path.join(MIGRATIONS_DIR, filename);
      const sql     = fs.readFileSync(sqlPath, 'utf8');

      console.log(`[migrations] Applying: ${filename}`);

      // Run the migration SQL and record it in a single transaction.
      // If the SQL throws, the ROLLBACK ensures the filename is NOT inserted
      // into schema_migrations, so the next invocation will retry.
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (filename) VALUES ($1)',
          [filename]
        );
        await client.query('COMMIT');
        console.log(`[migrations] Applied:  ${filename}`);
      } catch (err) {
        await client.query('ROLLBACK');
        // Re-throw with context so the calling process exits non-zero
        throw new Error(
          `[migrations] FAILED: ${filename}\n  ${err.message}`
        );
      }
    }

  } finally {
    // Explicitly release the advisory lock before returning the client to the pool.
    // pg_advisory_lock is session-level: it survives client.release() and would
    // block other callers (e.g. a Jest worker after globalSetup) until the
    // underlying PostgreSQL session closes.
    try {
      await client.query(`SELECT pg_advisory_unlock(hashtext('schema_migrations_runner'))`);
    } catch (_) {
      // Best-effort; the lock will be dropped when the connection closes anyway.
    }
    client.release();
  }
}
