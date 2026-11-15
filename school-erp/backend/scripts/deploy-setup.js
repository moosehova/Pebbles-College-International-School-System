/**
 * Deploy-time database setup.  Runs as the Vercel buildCommand:
 *
 *   vercel.json  →  "buildCommand": "node scripts/deploy-setup.js"
 *
 * Environment behaviour
 * ─────────────────────
 * VERCEL_ENV=preview
 *   Exit 0 immediately.  Preview builds MUST NOT touch any database — they
 *   often run in CI environments that share environment variables with
 *   production or that do not have a preview-specific DATABASE_URL.  Skip
 *   everything.
 *
 * VERCEL_ENV=production  (or VERCEL_ENV absent, treated as local dev)
 *   Run database setup in two phases:
 *     1. migrate.js        — schema.sql idempotent patches (always safe).
 *     2. run-migrations.js — runtime migrations/*.sql via runMigrations.js.
 *                            Requires MIGRATIONS_AUTHORISED=1 in Vercel env
 *                            vars (scope: Production only) so an
 *                            accidental build without that flag fails closed.
 *
 * Unknown VERCEL_ENV
 *   Fail closed.  We refuse to guess whether a database is safe to modify.
 *
 * Production migration workflow
 * ─────────────────────────────
 * Runtime migrations also have a separate, manually triggered GitHub Actions
 * workflow (.github/workflows/migrate-production.yml) that can run them
 * independently of a Vercel deployment.  Use this when you need to apply
 * migrations before or after a deployment, or when you need an audit trail.
 *
 * Vercel project settings
 * ───────────────────────
 * To ensure preview deployments can never accidentally use production
 * credentials, set DATABASE_URL in the Vercel project as a "Production"
 * environment variable only (not "Preview").  Preview deployments will then
 * have no DATABASE_URL, and this script exits before touching any database.
 *
 * Required Vercel production env vars:
 *   DATABASE_URL          — production Neon database connection string
 *   MIGRATIONS_AUTHORISED — set to "1"; scope to Production only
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
  console.log('[deploy] DATABASE_URL for preview deployments must be set separately.');
  process.exit(0);
}

if (VERCEL_ENV !== undefined && VERCEL_ENV !== 'production' && VERCEL_ENV !== 'development' && VERCEL_ENV !== '') {
  console.error(`[deploy] FATAL: Unknown VERCEL_ENV="${VERCEL_ENV}".`);
  console.error('  Cannot determine whether database operations are safe.');
  console.error('  Allowed values: production, preview, development, (unset).');
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────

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
// In a Vercel production build MIGRATIONS_AUTHORISED must be explicitly set.
// This is a circuit-breaker: if the env var is absent the build fails before
// traffic is switched, which is the correct failure mode.
if (VERCEL_ENV === 'production') {
  if (process.env.MIGRATIONS_AUTHORISED !== '1') {
    console.error('[deploy] FATAL: MIGRATIONS_AUTHORISED is not set to "1".');
    console.error('  Set MIGRATIONS_AUTHORISED=1 in Vercel environment variables');
    console.error('  (scope: Production only) to authorise runtime migrations.');
    console.error('  For manual migration runs use: .github/workflows/migrate-production.yml');
    process.exit(1);
  }
}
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
