/**
 * Deploy-time database setup.  Runs as the Vercel buildCommand:
 *
 *   vercel.json  →  "buildCommand": "node scripts/deploy-setup.js"
 *
 * Environment behaviour
 * ─────────────────────
 * VERCEL_ENV=production
 *   NEVER apply migrations.  Verifies that the production database has no
 *   pending migrations (exits 1 if any are pending so the deployment is
 *   blocked until migrations are applied first via GitHub Actions).  This
 *   enforces the release sequence: run migrate-production.yml BEFORE
 *   deploying.
 *
 * VERCEL_ENV=preview
 *   Exit 0 immediately.  Preview builds must not touch any database — they
 *   often run in CI environments that share environment variables with
 *   production or that do not have a preview-specific DATABASE_URL.
 *
 * VERCEL_ENV=development  (or VERCEL_ENV absent, treated as local dev)
 *   Full local setup:
 *     1. migrate.js        — schema.sql idempotent patches
 *     2. run-migrations.js — runtime migrations/*.sql via runMigrations.js
 *
 * Unknown VERCEL_ENV
 *   Fail closed.  We refuse to guess whether a database is safe to modify.
 *
 * Production migration workflow
 * ─────────────────────────────
 * Runtime migrations MUST be applied via the manually triggered GitHub
 * Actions workflow (.github/workflows/migrate-production.yml) before each
 * deployment.  This script enforces that sequence: if the production database
 * has pending migrations, the Vercel build is blocked until they are applied.
 *
 * Required Vercel production env var:
 *   DATABASE_URL — production Neon connection string (scope: Production only)
 *
 * Local usage:
 *   node scripts/deploy-setup.js        # full local setup (no VERCEL_ENV)
 *   DEMO_MODE=true node scripts/deploy-setup.js  # with demo seed
 *
 * Testing
 * ───────
 * main() and checkProductionMigrations() are exported so unit tests can mock
 * the database and child-process without connecting to any real database.
 * See tests/deploy-setup.test.js.
 */

const { spawnSync } = require('child_process');
const { assertExpectedDatabaseHost } = require('../src/config/dbGuard');
const path = require('path');

// ─── Production migration check ───────────────────────────────────────────────
// Returns Promise<void> when all required migrations are already applied.
// Throws an Error with a descriptive message on:
//   - missing DATABASE_URL
//   - connection failure
//   - one or more pending migrations
// Never applies migrations or modifies schema — read-only operation.
async function checkProductionMigrations() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set.\n' +
      '  Set DATABASE_URL in Vercel environment variables (scope: Production only).'
    );
  }

  assertExpectedDatabaseHost(); // fail closed before connecting if the host is not the expected one
  const { MIGRATION_FILES } = require('../src/utils/runMigrations');
  const { Client } = require('pg');

  const client = new Client({ connectionString: url });
  try {
    await client.connect();

    // schema_migrations may not exist on a brand-new database — treat that
    // as "all migrations pending" so the deployment is correctly blocked.
    const tableCheck = await client.query(`
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'schema_migrations'
    `);

    let appliedSet = new Set();
    if (tableCheck.rowCount > 0) {
      const applied = await client.query('SELECT filename FROM schema_migrations');
      appliedSet = new Set(applied.rows.map(r => r.filename));
    }

    const pending = MIGRATION_FILES.filter(f => !appliedSet.has(f));

    if (pending.length > 0) {
      throw new Error(
        `Production database has ${pending.length} pending migration(s):\n` +
        pending.map(f => `  - ${f}`).join('\n') + '\n\n' +
        '  Apply them first via: .github/workflows/migrate-production.yml\n' +
        '  Then re-trigger this deployment.'
      );
    }
  } finally {
    await client.end().catch(() => {});
  }
}

// ─── Local/development script runner ─────────────────────────────────────────
function runScript(script) {
  console.log(`\n[deploy] → ${script}`);
  const result = spawnSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`[deploy] FATAL: ${script} exited ${result.status}`);
    process.exit(result.status || 1);
  }
}

// ─── Main entry point ─────────────────────────────────────────────────────────
// Exported for testing. Reads VERCEL_ENV at call time (not at module load) so
// unit tests can set process.env.VERCEL_ENV before calling main().
async function main() {
  const VERCEL_ENV = process.env.VERCEL_ENV;

  // ── Preview: never touch the database ───────────────────────────────────────
  if (VERCEL_ENV === 'preview') {
    console.log('[deploy] Preview environment — skipping all database operations.');
    process.exit(0);
    return;
  }

  // ── Production: read-only migration-current check ───────────────────────────
  if (VERCEL_ENV === 'production') {
    console.log('[deploy] Production environment — verifying migration status (read-only).');
    console.log('[deploy] Migrations are NEVER applied here; use .github/workflows/migrate-production.yml.');
    try {
      await checkProductionMigrations();
      console.log('[deploy] All migrations are applied. Deployment may proceed.');
      process.exit(0);
    } catch (err) {
      console.error('[deploy] FATAL:', err.message);
      process.exit(1);
    }
    return;
  }

  // ── Unknown VERCEL_ENV: fail closed ─────────────────────────────────────────
  if (VERCEL_ENV !== undefined && VERCEL_ENV !== 'development' && VERCEL_ENV !== '') {
    console.error(`[deploy] FATAL: Unknown VERCEL_ENV="${VERCEL_ENV}".`);
    console.error('  Cannot determine whether database operations are safe.');
    console.error('  Allowed values: production, preview, development, (unset).');
    process.exit(1);
    return;
  }

  // ── Local / development: full setup ─────────────────────────────────────────
  runScript('migrate.js');
  runScript('run-migrations.js');

  if (process.env.TRUNCATE_DEMO === 'true') {
    console.log('[deploy] TRUNCATE_DEMO=true — wiping all demo data...');
    runScript('truncate-all.js');
  }

  if (process.env.DEMO_MODE === 'true') {
    console.log('[deploy] DEMO_MODE=true — ensuring demo data exists.');
    runScript('fix-demo-emails.js');
    runScript('seed-pebbles-demo.js');
    runScript('seed-pebbles-extras.js');
    runScript('migrate-pebbles-grades.js');
    runScript('migrate-staff-photos-phones.js');
    runScript('migrate-demo-gaps.js');
  } else {
    console.log('[deploy] DEMO_MODE is not "true" — skipping demo seed.');
  }

  console.log('\n[deploy] Database setup complete.');
}

// ─── Exports (for unit testing) ───────────────────────────────────────────────
module.exports = { checkProductionMigrations, main };

// ─── Invocation guard ─────────────────────────────────────────────────────────
// Runs only when invoked directly (node scripts/deploy-setup.js or as the
// Vercel buildCommand).  Not called when imported by test files.
if (require.main === module) {
  main().catch(err => {
    console.error('[deploy] FATAL:', err.message);
    process.exit(1);
  });
}
