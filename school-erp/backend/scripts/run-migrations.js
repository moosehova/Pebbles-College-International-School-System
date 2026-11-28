// Runs runtime SQL migrations (migrations/*.sql) and exits.
// Called by deploy-setup.js as a synchronous child process so a failure
// propagates as a non-zero exit code and aborts the Vercel build.
//
// Also safe to run standalone:  node scripts/run-migrations.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { applyMigrations } = require('../src/utils/runMigrations');

// Explicit operator command: applies migrations regardless of RUNTIME_MIGRATIONS
// (which only governs application startup). EXPECTED_DATABASE_HOST, when set,
// is enforced when the database module loads.
applyMigrations()
  .then(() => {
    console.log('[run-migrations] All runtime migrations applied.');
    process.exit(0);
  })
  .catch(err => {
    console.error('[run-migrations] FAILED:', err.message);
    process.exit(1);
  });
