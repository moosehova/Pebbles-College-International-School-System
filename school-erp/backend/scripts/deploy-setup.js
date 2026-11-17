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
 */
const { spawnSync } = require('child_process');
const path = require('path');

// ─────────────────────────────────────────────────────────────────────────────
const VERCEL_ENV = process.env.VERCEL_ENV;

if (VERCEL_ENV === 'preview') {
  console.log('[deploy] Preview environment — skipping all database operations.');
  process.exit(0);
}

if (VERCEL_ENV === 'production') {
  checkProductionMigrations();
  process.exit(0);
}

if (VERCEL_ENV !== undefined && VERCEL_ENV !== 'development' && VERCEL_ENV !== '') {
  console.error(`[deploy] FATAL: Unknown VERCEL_ENV="${VERCEL_ENV}".`);
  console.error('  Cannot determine whether database operations are safe.');
  console.error('  Allowed values: production, preview, development, (unset).');
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Local / development: full setup

function run(script) {
  console.log(`\n[deploy] → ${script}`);
  const result = spawnSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`[deploy] FATAL: ${script} exited ${result.status}`);
    process.exit(result.status || 1);
  }
}

// Step 1: schema.sql idempotent patches
run('migrate.js');

// Step 2: runtime SQL migrations
run('run-migrations.js');

// ─────────────────────────────────────────────────────────────────────────────
// Optional: demo data

if (process.env.TRUNCATE_DEMO === 'true') {
  console.log('[deploy] TRUNCATE_DEMO=true — wiping all demo data...');
  run('truncate-all.js');
}

if (process.env.DEMO_MODE === 'true') {
  console.log('[deploy] DEMO_MODE=true — ensuring demo data exists.');
  run('fix-demo-emails.js');
  run('seed-pebbles-demo.js');
  run('seed-pebbles-extras.js');
  run('migrate-pebbles-grades.js');
  run('migrate-staff-photos-phones.js');
  run('migrate-demo-gaps.js');
} else {
  console.log('[deploy] DEMO_MODE is not "true" — skipping demo seed.');
}

console.log('\n[deploy] Database setup complete.');

// ─────────────────────────────────────────────────────────────────────────────
// Production guard: read-only check that all migrations are already applied.
// Exits 0 if up to date; exits 1 if pending migrations remain (blocking the
// deployment until someone runs migrate-production.yml first).

function checkProductionMigrations() {
  console.log('[deploy] Production environment — verifying migration status (read-only).');
  console.log('[deploy] Migrations are NEVER applied here; use .github/workflows/migrate-production.yml.');

  const { MIGRATION_FILES } = require('../src/utils/runMigrations');
  const { Client } = require('pg');

  const client = new Client({ connectionString: process.env.DATABASE_URL });

  (async () => {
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

      if (pending.length === 0) {
        console.log('[deploy] All migrations are applied. Deployment may proceed.');
      } else {
        console.error('[deploy] FATAL: Production database has pending migrations:');
        pending.forEach(f => console.error(`  - ${f}`));
        console.error('');
        console.error('  Apply them first via: .github/workflows/migrate-production.yml');
        console.error('  Then re-trigger this deployment.');
        await client.end();
        process.exit(1);
      }
    } catch (err) {
      console.error('[deploy] FATAL: Could not connect to production database.');
      console.error('  Error:', err.message);
      await client.end().catch(() => {});
      process.exit(1);
    }
    await client.end();
  })();
}
