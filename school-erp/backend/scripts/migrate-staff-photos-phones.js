// Backfills photo_url and phone for demo school staff that are missing them.
// Safe to run repeatedly — only touches NULL / empty values, never overwrites.
// Scoped to SCHOOL_ID so it never touches other schools' data.
//
// photo_url: deterministic pravatar URL keyed by staff_number
// phone:     deterministic Zambian mobile number derived from md5(staff_number)
require('dotenv').config();
const pool = require('../src/config/database');

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';

async function main() {
  const client = await pool.connect();
  try {
    // Photos — https://i.pravatar.cc/80?u=<staff_number> is deterministic per key
    const photoRes = await client.query(`
      UPDATE staff
      SET photo_url = 'https://i.pravatar.cc/80?u=' || staff_number
      WHERE school_id = $1
        AND (photo_url IS NULL OR photo_url = '')
    `, [SCHOOL_ID]);
    console.log(`[migrate] Set photo_url for ${photoRes.rowCount} staff record(s)`);

    // Phones — deterministic Zambian mobile number derived from md5(staff_number).
    // Uses bit(32)::bigint (zero-extended) to stay non-negative for both % and LPAD.
    // Prefix pool: 97 (MTN), 96 (Zamtel), 95 (Airtel), 77 (Airtel), 76 (MTN)
    const phoneRes = await client.query(`
      UPDATE staff
      SET phone = '+260' ||
        CASE (('x' || LEFT(md5(staff_number || '-ph'), 8))::bit(32)::bigint % 5)
          WHEN 0 THEN '97'
          WHEN 1 THEN '96'
          WHEN 2 THEN '95'
          WHEN 3 THEN '77'
          ELSE '76'
        END ||
        LPAD(
          ((('x' || LEFT(md5(staff_number || '-num'), 8))::bit(32)::bigint % 10000000))::text,
          7, '0'
        )
      WHERE school_id = $1
        AND (phone IS NULL OR phone = '')
    `, [SCHOOL_ID]);
    console.log(`[migrate] Set phone for ${phoneRes.rowCount} staff record(s)`);

    console.log('[migrate] Staff photos and phones done.');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(err => { console.error('[migrate] Failed:', err); process.exit(1); });
