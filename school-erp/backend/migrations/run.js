require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const sqlFile = process.argv[2] || 'add_allowance_breakdown.sql';
const sqlPath = path.isAbsolute(sqlFile) ? sqlFile : path.join(__dirname, sqlFile);
const sql = fs.readFileSync(sqlPath, 'utf8');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes('localhost') || process.env.DATABASE_URL?.includes('127.0.0.1') ? false : { rejectUnauthorized: false },
});

console.log(`Running: ${path.basename(sqlPath)}`);
pool.query(sql)
  .then(() => { console.log('Migration applied successfully.'); process.exit(0); })
  .catch(err => { console.error('Migration failed:', err.message); process.exit(1); })
  .finally(() => pool.end());
