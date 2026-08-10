// Applies schema.sql to DATABASE_URL exactly once. Safe to run on every deploy —
// it checks for the 'users' table first and does nothing if the schema (and its
// seed data: the demo school, admin account, academic year, term) already exists.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('[migrate] No DATABASE_URL set, skipping.');
    return;
  }

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  });
  await client.connect();

  try {
    const check = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users'
      )
    `);
    if (check.rows[0].exists) {
      console.log('[migrate] Schema already present, skipping.');
      return;
    }

    console.log('[migrate] No schema found — applying schema.sql...');
    const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
    await client.query(sql);
    console.log('[migrate] Done. Demo admin: admin@pebblescollege.edu.zm / Admin@1234');
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error('[migrate] Failed:', err);
  process.exit(1);
});
