// Deploy-time database setup. Runs as the Vercel buildCommand.
//
//   1. migrate.js            — always. Applies schema.sql on an empty database
//                              and runs the idempotent patches on every deploy.
//   2. seed-pebbles-demo.js  — only when DEMO_MODE=true.
//
// The demo seed is gated on the same env var that gates the /api/auth/demo-login
// endpoint, so the two can never disagree: if the demo buttons are live, the
// accounts and data behind them exist. Flip DEMO_MODE off for a real deployment
// and this step simply doesn't run.
//
// Both scripts are idempotent — the seed checks for its marker student and
// exits early — so redeploys don't duplicate data or slow down.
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

run('migrate.js');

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
