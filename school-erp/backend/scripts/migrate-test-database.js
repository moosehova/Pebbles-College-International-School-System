#!/usr/bin/env node
/**
 * Deliberate, verified migration command for the ISOLATED Admissions test database.
 *
 *   EXPECTED_DATABASE_HOST=<host> DATABASE_URL=<test db url> \
 *     node scripts/migrate-test-database.js                      # dry run (read-only)
 *   EXPECTED_DATABASE_HOST=<host> DATABASE_URL=<test db url> \
 *     node scripts/migrate-test-database.js --apply --confirm-host=<host>
 *
 * Safety contract
 *  1. EXPECTED_DATABASE_HOST is REQUIRED. If it is missing, or does not equal the
 *     hostname parsed from DATABASE_URL, the command exits non-zero BEFORE any
 *     connection is opened. There is no bypass flag.
 *  2. Without --apply it is read-only: it reports the database name and which
 *     migrations are pending, and changes nothing.
 *  3. Changes require BOTH --apply and --confirm-host=<the same host>, typed by
 *     the operator, so a stale shell variable alone cannot trigger a write.
 *  4. It applies schema.sql (via scripts/migrate.js) and then every runtime
 *     migration, then verifies every migration is recorded.
 *  5. It never seeds demo data, never truncates, never rotates credentials.
 *     Run the demo-admin rotation from docs/admissions-test-environment.md after.
 *
 * Neon note: pooled (-pooler) and direct hostnames differ. Set EXPECTED_DATABASE_HOST
 * to the host of the URL you are actually using for this command (a comma-separated
 * list of exact hosts is accepted).
 */
const path = require('path');
const { spawnSync } = require('child_process');
const { Client } = require('pg');
const { assertExpectedDatabaseHost, DatabaseGuardError } = require('../src/config/dbGuard');

function parseArgs(argv) {
  const out = { apply: false, confirmHost: null, unknown: [] };
  for (const a of argv) {
    if (a === '--apply') out.apply = true;
    else if (a.startsWith('--confirm-host=')) out.confirmHost = a.slice('--confirm-host='.length).trim().toLowerCase().replace(/\.$/, '');
    else out.unknown.push(a);
  }
  return out;
}

// deps are injectable for tests; defaults are the real implementations.
async function main(argv = process.argv.slice(2), env = process.env, deps = {}) {
  const log = deps.log || console.log;
  const args = parseArgs(argv);
  if (args.unknown.length) throw new Error(`Unknown argument(s): ${args.unknown.join(' ')}`);

  // ── 1. Verify identity BEFORE anything else (no connection exists yet) ──────
  const { host } = assertExpectedDatabaseHost(env, { required: true });
  log(`[migrate-test-db] Verified DATABASE_URL host "${host}" matches EXPECTED_DATABASE_HOST.`);

  if (args.apply && args.confirmHost !== host) {
    throw new DatabaseGuardError(
      `[migrate-test-db] --apply requires --confirm-host=${host} (typed explicitly). Nothing was changed.`
    );
  }

  // ── 2. Read-only inspection ─────────────────────────────────────────────────
  const { MIGRATION_FILES } = deps.migrationFiles ? { MIGRATION_FILES: deps.migrationFiles } : require('../src/utils/runMigrations');
  const ClientCtor = deps.Client || Client;
  const client = new ClientCtor({ connectionString: env.DATABASE_URL, ssl: /neon\.tech$/.test(host) ? { rejectUnauthorized: false } : undefined });
  await client.connect();
  let pending;
  try {
    const db = (await client.query('SELECT current_database() AS db')).rows[0].db;
    log(`[migrate-test-db] Connected to database "${db}" on host "${host}".`);
    const hasTable = (await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='schema_migrations'`)).rowCount > 0;
    const applied = hasTable ? new Set((await client.query('SELECT filename FROM schema_migrations')).rows.map(r => r.filename)) : new Set();
    pending = MIGRATION_FILES.filter(f => !applied.has(f));
    log(`[migrate-test-db] ${applied.size} applied, ${pending.length} pending of ${MIGRATION_FILES.length}.`);
    pending.forEach(f => log(`  - pending: ${f}`));
  } finally {
    await client.end();
  }

  if (!args.apply) {
    log('[migrate-test-db] Dry run only — nothing changed. Re-run with --apply --confirm-host=' + host + ' to migrate.');
    return { applied: false, pending };
  }

  // ── 3. Deliberate apply ─────────────────────────────────────────────────────
  const run = deps.runBase || (() => spawnSync(process.execPath, [path.join(__dirname, 'migrate.js')], { stdio: 'inherit', env }));
  const base = run();
  if (base.status !== 0) throw new Error('Base schema step (scripts/migrate.js) failed; stopping.');

  await (deps.applyMigrations || require('../src/utils/runMigrations').applyMigrations)();

  // ── 4. Verify ───────────────────────────────────────────────────────────────
  const verify = new ClientCtor({ connectionString: env.DATABASE_URL, ssl: /neon\.tech$/.test(host) ? { rejectUnauthorized: false } : undefined });
  await verify.connect();
  try {
    const rows = (await verify.query('SELECT filename FROM schema_migrations')).rows.map(r => r.filename);
    const missing = MIGRATION_FILES.filter(f => !rows.includes(f));
    if (missing.length) throw new Error(`Verification failed — not recorded: ${missing.join(', ')}`);
    log(`[migrate-test-db] Verified: ${rows.length} migrations recorded, 0 pending.`);
  } finally {
    await verify.end();
  }
  return { applied: true, pending: [] };
}

module.exports = { main, parseArgs };

if (require.main === module) {
  main().then(() => process.exit(0)).catch(err => {
    console.error(err.message);
    process.exit(1);
  });
}
