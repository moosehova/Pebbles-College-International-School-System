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

  // Ensure demo bus is linked to the driver account (may have been seeded with null
  // driver_user_id because the pebblescollege email didn't exist yet at seed time).
  const driverRes = await pool.query(
    "SELECT id FROM users WHERE email='peter.driver@pebblescollege.edu.zm'"
  );
  if (driverRes.rows[0]) {
    const driverId = driverRes.rows[0].id;
    const upd = await pool.query(
      "UPDATE vehicles SET driver_user_id=$1 WHERE plate_number='ABB 1234 ZM' AND (driver_user_id IS NULL OR driver_user_id <> $1)",
      [driverId]
    );
    if (upd.rowCount) console.log('[fix] Linked ABB 1234 ZM to driver user');
    else console.log('[fix] Vehicle driver link already correct');
  }

  await pool.end();
  console.log('[fix] Done.');
}

main().catch(err => { console.error('[fix] Failed:', err); process.exit(1); });
