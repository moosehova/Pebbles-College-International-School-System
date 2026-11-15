// Deploy-time database setup. Runs as the Vercel buildCommand.
//
//   1. migrate.js            — schema.sql patches (build-time migrations).
//                              Runs the idempotent schema + patches on every deploy.
//   2. run-migrations.js     — runtime SQL migrations tracked in schema_migrations.
//                              Must complete before the function goes live.
//                              Failure exits non-zero and aborts the deployment.
//   3. seed-pebbles-demo.js  — only when DEMO_MODE=true.
//
// Steps 1 and 2 together replace the old fire-and-forget cold-start migration.
// By running them here — synchronously, as part of the Vercel build step —
// the serverless function never starts with a stale schema.
//
// Both migration scripts are idempotent: re-running on a deploy that has nothing
// new to apply is a fast no-op.
const { spawnSync } = require('child_process');
const path = require('path');

function run(script) {
  console.log(`\n[deploy] → ${script}`);
  const result = spawnSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`[deploy] ${script} failed with exit code ${result.status}`);
    process.exit(result.status || 1);
  }
}

// Step 1: apply schema.sql + idempotent patches
run('migrate.js');

// Step 2: apply runtime migrations (migrations/*.sql)
// A non-zero exit here aborts the Vercel build before traffic is switched.
run('run-migrations.js');

// One-shot wipe: set TRUNCATE_DEMO=true in Vercel env vars, deploy once to
// clear all demo data, then remove the flag and redeploy for a clean start.
if (process.env.TRUNCATE_DEMO === 'true') {
  console.log('[deploy] TRUNCATE_DEMO=true — wiping all demo data for a clean production start...');
  run('truncate-all.js');
}

if (process.env.DEMO_MODE === 'true') {
  console.log('[deploy] DEMO_MODE=true — ensuring demo accounts and dataset exist.');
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
