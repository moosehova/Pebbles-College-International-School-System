// One-time migration: rename the three demo persona accounts that were
// previously created with @stmichaels.edu.zm to @pebblescollege.edu.zm.
// Safe to run repeatedly — the UPDATE is a no-op if already done.
require('dotenv').config();
const pool = require('../src/config/database');

async function main() {
  const renames = [
    ['peter.driver@stmichaels.edu.zm', 'peter.driver@pebblescollege.edu.zm'],
    ['chipo@stmichaels.edu.zm',        'chipo@pebblescollege.edu.zm'],
    ['parent@stmichaels.edu.zm',       'parent@pebblescollege.edu.zm'],
  ];

  for (const [oldEmail, newEmail] of renames) {
    // Guard: don't overwrite if the new address already exists
    const conflict = await pool.query('SELECT 1 FROM users WHERE email=$1', [newEmail]);
    if (conflict.rows[0]) {
      console.log(`[fix] ${newEmail} already exists — skipping`);
      continue;
    }
    const result = await pool.query('UPDATE users SET email=$1 WHERE email=$2', [newEmail, oldEmail]);
    if (result.rowCount) {
      console.log(`[fix] Renamed ${oldEmail} → ${newEmail}`);
    } else {
      console.log(`[fix] ${oldEmail} not found — nothing to rename`);
    }
  }

  await pool.end();
  console.log('[fix] Done.');
}

main().catch(err => { console.error('[fix] Failed:', err); process.exit(1); });
