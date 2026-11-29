/**
 * Jest globalSetup — runs once before all test files.
 *
 * Isolation contract:
 *   1. NODE_ENV must equal "test" — the env.js setupFile and this file both
 *      enforce it so neither can accidentally run in a non-test context.
 *   2. DATABASE_URL is loaded only from .env.test — there is no silent fallback
 *      to .env.  If .env.test is absent or the variable is not set, we exit 1
 *      immediately with a clear error message.
 *   3. The configured DATABASE_URL must NOT match the application DATABASE_URL
 *      read from .env (we read the file as plain text, never loading its vars).
 *   4. The database name in the URL must contain the word "test".
 *   5. After connecting, we verify that SELECT current_database() returns the
 *      name encoded in the URL — guards against proxies or connection poolers
 *      redirecting the connection to a different database.
 *   6. For Neon connections (.neon.tech hostnames) the NEON_TEST_ENDPOINT_ID
 *      env var must be set and must match the endpoint segment in the hostname.
 *      This proves the URL resolves to a known, dedicated test endpoint.
 *   7. The connection must succeed; we probe and exit 1 immediately if it fails
 *      (no silent degradation into test runs against an unreachable DB).
 *
 * Database reset strategy:
 *   - Local PostgreSQL: drop and recreate the test database from scratch,
 *     then apply schema.sql and all runtime migrations.
 *   - Neon branch:  TRUNCATE all application tables in a single CASCADE
 *     statement so FK order is handled automatically; re-apply schema.sql
 *     (all CREATE TABLE/SEQUENCE IF NOT EXISTS, so it is a safe no-op for
 *     already-existing objects), then reset all application sequences and
 *     run runtime migrations.
 *
 * Developer setup:
 *   Copy .env.test.example to .env.test and fill in your local credentials.
 *   The file is gitignored — never commit real credentials.
 *   CI injects the variables as secrets (see .github/workflows/ci.yml).
 */

const fs   = require('fs');
const path = require('path');
const { Client } = require('pg');

// ── 1. Require test context ───────────────────────────────────────────────────
// env.js (setupFiles) also does this but globalSetup runs in a separate VM;
// we must re-assert here.
if (process.env.NODE_ENV !== 'test') {
  console.error('[globalSetup] FATAL: NODE_ENV must be "test".');
  console.error('  Current value:', process.env.NODE_ENV);
  process.exit(1);
}

// ── 2. Load ONLY .env.test ────────────────────────────────────────────────────
const envTestPath = path.join(__dirname, '..', '.env.test');
if (!fs.existsSync(envTestPath)) {
  console.error('[globalSetup] FATAL: .env.test not found.');
  console.error('  Copy .env.test.example → .env.test and fill in test credentials.');
  console.error('  Never commit .env.test — it is gitignored.');
  process.exit(1);
}
require('dotenv').config({ path: envTestPath });

// ── 3–6. Safety guards ───────────────────────────────────────────────────────
async function assertTestDatabase() {
  const testUrl = process.env.DATABASE_URL;
  if (!testUrl) {
    console.error('[globalSetup] FATAL: DATABASE_URL is not set in .env.test.');
    process.exit(1);
  }

  let parsed;
  try { parsed = new URL(testUrl); }
  catch {
    console.error('[globalSetup] FATAL: DATABASE_URL is not a valid URL.');
    process.exit(1);
  }

  const dbName   = parsed.pathname.slice(1).toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  // ── 4. Database name must contain "test" ───────────────────────────────────
  if (!dbName.includes('test')) {
    console.error('[globalSetup] FATAL: DATABASE_URL database name does not contain "test".');
    console.error(`  Current name: "${dbName}"`);
    console.error('  Set DATABASE_URL in .env.test to a database whose name contains "test"');
    console.error('  (e.g. school_erp_test, test_school_erp, or a Neon branch named "test-*").');
    process.exit(1);
  }

  // ── 3. Must NOT match the application DATABASE_URL from .env ───────────────
  const appEnvPath = path.join(__dirname, '..', '.env');
  if (fs.existsSync(appEnvPath)) {
    const appEnvContent = fs.readFileSync(appEnvPath, 'utf8');
    const match = appEnvContent.match(/^DATABASE_URL=(.+)$/m);
    if (match) {
      const appDbUrl = match[1].trim();
      if (appDbUrl === testUrl) {
        console.error('[globalSetup] FATAL: TEST DATABASE_URL matches the application .env DATABASE_URL.');
        console.error('  The test database must be separate from the development/production database.');
        process.exit(1);
      }
      // Also check hostname/database-name match (catches shared-host configs)
      try {
        const appParsed = new URL(appDbUrl);
        const appDbName = appParsed.pathname.slice(1).toLowerCase();
        const appHost   = appParsed.hostname.toLowerCase();
        if (appHost === hostname && appDbName === dbName) {
          console.error('[globalSetup] FATAL: Test database resolves to the same host+db as the application database.');
          process.exit(1);
        }
      } catch { /* unparseable app URL — the string comparison above is sufficient */ }
    }
  }

  // ── 5. For Neon: require NEON_TEST_ENDPOINT_ID ────────────────────────────
  //
  // IMPORTANT — what this check proves and what it does NOT prove:
  //
  //   The Neon endpoint ID is embedded in the hostname:
  //     ep-XXXX-YYY.region.aws.neon.tech
  //
  //   Verifying that the hostname starts with NEON_TEST_ENDPOINT_ID confirms
  //   that the DATABASE_URL resolves to that specific compute endpoint, but it
  //   does NOT prove which branch that endpoint is currently serving.  A Neon
  //   endpoint can be re-pointed to a different branch (e.g. main instead of
  //   test-branch) without changing the hostname.  The check reduces the risk
  //   of accidentally using a wrong endpoint, but it cannot guarantee branch
  //   identity on its own.
  //
  //   For strong branch-identity verification, set NEON_API_KEY,
  //   NEON_PROJECT_ID, and NEON_BRANCH_ID in .env.test.  When all three are
  //   present this code makes a Neon API call to confirm that the endpoint
  //   actually belongs to the declared branch.
  //
  //   RECOMMENDATION: Use a separate Neon project for tests (not just a
  //   branch of the production project).  A separate project has its own
  //   set of endpoints and credentials that cannot accidentally point at
  //   production data, providing true project-level isolation.
  if (hostname.includes('.neon.tech')) {
    const endpointId = process.env.NEON_TEST_ENDPOINT_ID;
    if (!endpointId) {
      console.error('[globalSetup] FATAL: NEON_TEST_ENDPOINT_ID must be set in .env.test.');
      console.error('  For Neon connections, set NEON_TEST_ENDPOINT_ID to the endpoint ID');
      console.error('  shown in the Neon Console for your dedicated test branch.');
      console.error('  Example: ep-silent-feather-a123b456');
      process.exit(1);
    }
    // Verify the hostname starts with the declared endpoint ID.
    // This confirms the URL targets the right compute endpoint.
    // It does NOT guarantee which branch the endpoint is currently serving —
    // see the comment above for the full limitation and stronger alternatives.
    if (!hostname.startsWith(endpointId.toLowerCase())) {
      console.error('[globalSetup] FATAL: NEON_TEST_ENDPOINT_ID does not match the connection hostname.');
      console.error(`  NEON_TEST_ENDPOINT_ID: ${endpointId}`);
      console.error(`  Hostname:              ${hostname}`);
      process.exit(1);
    }

    // ── Optional: verify branch identity via Neon API ───────────────────────
    // Requires NEON_API_KEY, NEON_PROJECT_ID, and NEON_BRANCH_ID in .env.test.
    // When all three are set, confirms that the endpoint belongs to the
    // declared branch (guards against an endpoint being re-pointed to main).
    const neonApiKey    = process.env.NEON_API_KEY;
    const neonProjectId = process.env.NEON_PROJECT_ID;
    const neonBranchId  = process.env.NEON_BRANCH_ID;

    if (neonApiKey && neonProjectId && neonBranchId) {
      // Synchronous HTTPS request (no extra deps — uses built-in https module)
      const https = require('https');
      const verifyUrl = `https://console.neon.tech/api/v2/projects/${neonProjectId}/branches/${neonBranchId}/endpoints`;

      const responseBody = await new Promise((resolve, reject) => {
        const req = https.request(verifyUrl, {
          headers: {
            'Authorization': `Bearer ${neonApiKey}`,
            'Accept': 'application/json',
          },
        }, (res) => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve({ status: res.statusCode, body: data }));
        });
        req.on('error', reject);
        req.end();
      });

      if (responseBody.status !== 200) {
        console.error('[globalSetup] FATAL: Neon API branch verification failed.');
        console.error(`  GET ${verifyUrl} → HTTP ${responseBody.status}`);
        console.error('  Check NEON_API_KEY and NEON_PROJECT_ID/NEON_BRANCH_ID in .env.test.');
        process.exit(1);
      }

      let endpoints;
      try { endpoints = JSON.parse(responseBody.body).endpoints || []; }
      catch { endpoints = []; }

      const matchingEndpoint = endpoints.find(ep =>
        ep.id && endpointId.toLowerCase().startsWith(ep.id.toLowerCase())
      );

      if (!matchingEndpoint) {
        console.error('[globalSetup] FATAL: Neon API branch verification failed — endpoint not in branch.');
        console.error(`  Endpoint ID ${endpointId} is not listed under branch ${neonBranchId}.`);
        console.error('  The endpoint may have been re-pointed to a different branch.');
        console.error('  Update NEON_TEST_ENDPOINT_ID or NEON_BRANCH_ID in .env.test.');
        process.exit(1);
      }

      console.log(`[globalSetup] Neon branch identity verified — endpoint ${endpointId} belongs to branch ${neonBranchId}`);
    } else if (neonApiKey || neonProjectId || neonBranchId) {
      // Partial config — warn but do not block (all three are required together)
      console.warn('[globalSetup] WARNING: Partial Neon API config detected.');
      console.warn('  Set all of NEON_API_KEY, NEON_PROJECT_ID, and NEON_BRANCH_ID to enable');
      console.warn('  branch-identity verification, or remove them all to suppress this warning.');
    }
  }

  console.log(`[globalSetup] DB guard passed — host: ${hostname}, db: ${dbName}`);
}

// ── 7. Connection probe + SQL identity verification ───────────────────────────
async function probeAndVerify() {
  const testUrl = process.env.DATABASE_URL;
  const expectedDb = new URL(testUrl).pathname.slice(1);

  const probe = new Client({ connectionString: testUrl });
  try {
    await probe.connect();
    const r = await probe.query('SELECT current_database() AS db');
    const actualDb = r.rows[0].db;
    if (actualDb.toLowerCase() !== expectedDb.toLowerCase()) {
      console.error('[globalSetup] FATAL: Connected database does not match DATABASE_URL.');
      console.error(`  Expected: ${expectedDb}`);
      console.error(`  Actual:   ${actualDb}`);
      await probe.end();
      process.exit(1);
    }
    await probe.end();
    console.log(`[globalSetup] Connection verified — connected to: ${actualDb}`);
  } catch (err) {
    console.error('[globalSetup] FATAL: Cannot connect to the test database.');
    console.error('  URL (redacted):', testUrl.replace(/:\/\/[^@]+@/, '://<credentials>@'));
    console.error('  Error:', err.message);
    console.error('  Check that your test database is running and credentials in .env.test are correct.');
    process.exit(1);
  }
}

// ─────────────────────────────────────────────────────────────────────────────

module.exports = async () => {
  await assertTestDatabase();
  await probeAndVerify();

  if (isNeon()) {
    await setupNeon();
  } else {
    await setupLocalPostgres();
  }

  const startMigrations = require('../src/utils/runMigrations');
  await startMigrations();
};

function isNeon() {
  return new URL(process.env.DATABASE_URL).hostname.includes('.neon.tech');
}

// ── Local PostgreSQL: drop + recreate ────────────────────────────────────────
async function setupLocalPostgres() {
  const testUrl = new URL(process.env.DATABASE_URL);
  const dbName  = testUrl.pathname.slice(1);

  const adminUrl = new URL(process.env.DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString() });

  try {
    await admin.connect();
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName]
    );
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }

  const schemaSql  = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
  const testClient = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await testClient.connect();
    await testClient.query(schemaSql);
  } finally {
    await testClient.end();
  }

  console.log('[globalSetup] Local test database recreated from schema.sql');
}

// ── Neon branch: comprehensive TRUNCATE + schema re-apply ────────────────────
//
// A Neon test branch is a copy of the main database schema (created from the
// main branch) and must be fully reset before each test run.  We cannot
// DROP/CREATE the database on a managed-cloud host, so instead we:
//
//   1. Re-apply schema.sql (all CREATE TABLE/SEQUENCE IF NOT EXISTS → no-op).
//   2. TRUNCATE all application tables in one CASCADE statement so PostgreSQL
//      resolves FK dependencies automatically.
//   3. Reset the two application sequences (admission_ref_seq,
//      student_number_seq) so IDs start from 1 each run.
//   4. Re-seed the minimum data expected by the test suite (the demo admin
//      user and school row are part of schema.sql's seed block).
//   5. Truncate schema_migrations so runMigrations() will re-apply all files.
//
// If your Neon branch was created from a non-empty main branch, you may also
// want to truncate other data tables — extend the list below as needed.

// All application tables in dependency order (children before parents).
// TRUNCATE … CASCADE handles residual FK dependencies automatically.
const NEON_APP_TABLES = [
  'audit_logs', 'messages', 'payment_transactions', 'book_loans', 'books',
  'calendar_events', 'notices', 'admission_activity', 'admission_documents',
  'admission_assessments', 'admissions', 'notifications',
  'parent_student_links', 'enrollments', 'students',
  'oshc_bookings', 'oshc_settings', 'kiosk_sessions',
  'staff_loan_ledger', 'staff_loans', 'payroll_payment_batch_items', 'payroll_payment_batches', 'staff_contract_audit', 'staff_contracts', 'salary_structures', 'payroll_custom_deductions_audit', 'payroll_custom_deductions', 'payroll_variable_earnings_audit', 'payroll_variable_earnings', 'payroll_items', 'payroll_runs',
  'fee_payments', 'fee_invoices', 'fee_structures',
  'grades', 'assessments', 'attendance_records', 'staff_attendance',
  'vehicle_locations', 'transport_manifest', 'student_transport',
  'route_stops', 'bus_routes', 'vehicles',
  'journal_lines', 'journal_entries', 'accounts',
  'expenses', 'expense_categories',
  'staff_records', 'staff_documents', 'leave_requests', 'leave_types',
  'timetable_slots', 'parent_student_links', 'parents',
  'email_verification_tokens', 'password_resets',
  'document_issuances', 'document_issuances',
  'users',
  'timetable_slots', 'subjects', 'classes', 'grade_levels',
  'terms', 'academic_years',
  'payroll_statutory_config', 'zra_settings',
  'staff', 'roles',
  'schema_migrations',
  'schools',
];

async function setupNeon() {
  const schemaSql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
  // Extract only the seed INSERT statements (everything after the SEED comment).
  // schema.sql uses CREATE TABLE without IF NOT EXISTS, so re-running the full
  // file on an already-migrated database errors. We only need the seed rows.
  const seedMarker = '-- ── SEED:';
  const seedIdx = schemaSql.indexOf(seedMarker);
  const seedSql = seedIdx >= 0 ? schemaSql.slice(seedIdx).replace(/^--[^\n]*\n/gm, '').trim() : '';

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();

    // Apply full schema only when base tables are absent (fresh database).
    const hasBaseTable = (await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='schools'`
    )).rowCount > 0;
    if (!hasBaseTable) {
      await client.query(schemaSql);
      console.log('[globalSetup] Schema applied from schema.sql (fresh database).');
    } else {
      console.log('[globalSetup] Schema already present — skipping schema.sql re-apply.');
    }

    // Build a deduplicated, quoted table list for the TRUNCATE statement.
    // Filter to only tables that actually exist — NEON_APP_TABLES may list tables
    // that are created by migrations not yet reflected in the current schema (e.g.
    // kiosk_sessions). Using CASCADE lets PostgreSQL resolve remaining FK deps.
    const existingTablesResult = await client.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public'`
    );
    const existingTables = new Set(existingTablesResult.rows.map(r => r.table_name));
    const seen = new Set();
    const tableList = NEON_APP_TABLES
      .filter(t => { if (seen.has(t) || !existingTables.has(t)) return false; seen.add(t); return true; })
      .map(t => `"${t}"`)
      .join(', ');

    if (tableList) {
      await client.query(
        `TRUNCATE ${tableList} RESTART IDENTITY CASCADE`
      );
    }

    // Re-insert seed rows (school, admin user, academic year, term) after TRUNCATE.
    if (seedSql) {
      await client.query(seedSql);
      console.log('[globalSetup] Seed data re-applied.');
    }

    // Reset application sequences explicitly (not all will have RESTART IDENTITY)
    await client.query(`
      ALTER SEQUENCE IF EXISTS admission_ref_seq    RESTART WITH 1;
      ALTER SEQUENCE IF EXISTS student_number_seq   RESTART WITH 1;
    `);

    console.log('[globalSetup] Neon test branch truncated and schema re-applied');
  } finally {
    await client.end();
  }
}
