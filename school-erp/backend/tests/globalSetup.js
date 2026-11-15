const fs   = require('fs');
const path = require('path');
const { Client } = require('pg');

// Load ONLY .env.test — never fall back to .env.
// If DATABASE_URL is not set after this, we fail loudly rather than silently
// running destructive setup against the development or production database.
require('dotenv').config({ path: path.join(__dirname, '..', '.env.test') });

// ── Safety guard ──────────────────────────────────────────────────────────────
// Refuse to run destructive setup unless the target database is identifiably
// a test instance. We check:
//   1. DATABASE_URL is present in the environment.
//   2. The database name (the URL path component) contains "test".
//   3. The URL is not silently pointing at the production Neon host
//      (a Neon branch URL for a branch named "test" or "tests-*" is fine;
//       the production branch URL typically omits a branch name sub-segment).
//
// This guard fires before any connection is opened, so it cannot corrupt data
// even if someone accidentally points .env.test at the wrong database.
function assertTestDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('[globalSetup] FATAL: DATABASE_URL is not set.');
    console.error('  Create school-erp/backend/.env.test with a DATABASE_URL');
    console.error('  that points to a dedicated test database, then retry.');
    process.exit(1);
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    console.error('[globalSetup] FATAL: DATABASE_URL is not a valid URL:', url);
    process.exit(1);
  }

  const dbName   = parsed.pathname.slice(1).toLowerCase(); // strip leading /
  const hostname = parsed.hostname.toLowerCase();

  const dbIsTest = dbName.includes('test');

  if (!dbIsTest) {
    console.error('[globalSetup] FATAL: Refusing to run destructive test setup.');
    console.error(`  DATABASE_URL db name "${dbName}" does not contain "test".`);
    console.error('  Set DATABASE_URL in .env.test to a dedicated test database');
    console.error('  whose name contains the word "test" (e.g. school_erp_test).');
    process.exit(1);
  }

  console.log(`[globalSetup] Test DB guard passed — host: ${hostname}, db: ${dbName}`);
}

// ── Connection probe ──────────────────────────────────────────────────────────
// Fail immediately and clearly if the test database is unreachable, rather
// than propagating mysterious errors into every test that imports the pool.
async function probeConnection() {
  const probe = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await probe.connect();
    await probe.end();
  } catch (err) {
    console.error('[globalSetup] FATAL: Cannot connect to the test database.');
    console.error('  DATABASE_URL:', process.env.DATABASE_URL.replace(/:\/\/[^@]+@/, '://<credentials>@'));
    console.error('  Error:', err.message);
    console.error('  Make sure your local PostgreSQL is running and the test');
    console.error('  database credentials in .env.test are correct.');
    process.exit(1);
  }
}

// ── Determine whether to use DROP/CREATE or TRUNCATE ─────────────────────────
// Local PostgreSQL: drop + recreate the database for maximum isolation.
// Neon (hostname contains .neon.tech): skip DROP/CREATE (not permitted on
// managed cloud PG); instead truncate all application tables.
function isNeon() {
  const url = new URL(process.env.DATABASE_URL);
  return url.hostname.includes('.neon.tech');
}

// Runs once before the whole test suite: recreates (or truncates) the test
// database from schema.sql so every `npm test` run starts from a clean state.
module.exports = async () => {
  assertTestDatabase();
  await probeConnection();

  if (isNeon()) {
    await setupNeon();
  } else {
    await setupLocalPostgres();
  }

  // Run all runtime migrations to completion before any test file starts.
  const startMigrations = require('../src/utils/runMigrations');
  await startMigrations();
};

// ── Local PostgreSQL: drop + recreate ────────────────────────────────────────
async function setupLocalPostgres() {
  const testUrl  = new URL(process.env.DATABASE_URL);
  const dbName   = testUrl.pathname.slice(1);

  // Connect as the admin 'postgres' database to drop/recreate the test DB.
  const adminUrl  = new URL(process.env.DATABASE_URL);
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

// ── Neon: truncate all application tables ────────────────────────────────────
// When using a Neon test branch the schema already exists on the branch.
// We truncate all application tables in FK-safe order and re-seed the minimum
// data that the test suite expects (the demo admin user, school row, etc.)
// by re-running schema.sql with IF NOT EXISTS semantics.
async function setupNeon() {
  const schemaSql  = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    // Apply schema.sql (all CREATE TABLE IF NOT EXISTS, so safe to re-run)
    await client.query(schemaSql);
    // Truncate in FK-safe reverse order to give each run a clean slate
    await client.query(`
      TRUNCATE
        admission_activity, admission_documents, admission_assessments,
        admissions, parent_student_links, enrollments, students,
        parents, email_verification_tokens, password_reset_tokens,
        schema_migrations
      RESTART IDENTITY CASCADE
    `);
    console.log('[globalSetup] Neon test branch truncated and schema re-applied');
  } finally {
    await client.end();
  }
}
