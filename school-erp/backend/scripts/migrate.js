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
      console.log('[migrate] Schema already present, skipping full apply.');
    } else {
      console.log('[migrate] No schema found — applying schema.sql...');
      const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
      await client.query(sql);
      console.log('[migrate] Done. Demo admin: admin@pebblescollege.edu.zm / Admin@1234');
    }

    // Incremental, idempotent patches for features added after the initial
    // schema.sql apply — safe to re-run on every deploy.
    await runPatches(client);
  } finally {
    await client.end();
  }
}

async function runPatches(client) {
  console.log('[migrate] Applying incremental patches...');
  await client.query(`
    CREATE TABLE IF NOT EXISTS zra_settings (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE UNIQUE,
      vsdc_base_url VARCHAR(255),
      tpin VARCHAR(20),
      bhf_id VARCHAR(10) DEFAULT '000',
      dvc_srl_no VARCHAR(50),
      intrl_key VARCHAR(255),
      sign_key VARCHAR(255),
      cmc_key VARCHAR(255),
      last_sales_no INTEGER DEFAULT 0,
      item_registered BOOLEAN DEFAULT false,
      initialized_at TIMESTAMP,
      updated_at TIMESTAMP DEFAULT NOW()
    );
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_rcpt_no INTEGER;
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_intrl_data VARCHAR(255);
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_rcpt_sign VARCHAR(255);
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_sdc_id VARCHAR(50);
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_mrc_no VARCHAR(50);
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_qr_url TEXT;
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_synced_at TIMESTAMP;
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_sync_error TEXT;
  `);
  console.log('[migrate] Patches applied.');
}

main().catch(err => {
  console.error('[migrate] Failed:', err);
  process.exit(1);
});
