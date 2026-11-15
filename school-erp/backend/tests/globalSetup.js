const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.test') });
// Load remaining env vars (DATABASE_URL, JWT_SECRET, etc.) that are not in .env.test.
// dotenv skips variables that are already set, so .env.test values always win.
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

// Runs once before the whole test suite: recreates the test database from
// schema.sql so every `npm test` run starts from a clean, known state
// instead of accumulating data across runs.
module.exports = async () => {
  const testUrl = new URL(process.env.DATABASE_URL);
  const dbName = testUrl.pathname.slice(1);

  const adminUrl = new URL(process.env.DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [dbName]);
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();

  const schemaSql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
  const testClient = new Client({ connectionString: process.env.DATABASE_URL });
  await testClient.connect();
  await testClient.query(schemaSql);
  await testClient.end();

  // Run all runtime migrations to completion before any test file starts.
  // This eliminates the race condition where test suites that fire immediately
  // after app import would hit routes that depend on migration-added tables
  // (e.g. the roles table required by the auth login route).
  const startMigrations = require('../src/utils/runMigrations');
  await startMigrations();
};
