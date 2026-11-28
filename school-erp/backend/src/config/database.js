const { Pool } = require('pg');
const { assertExpectedDatabaseHost } = require('./dbGuard');

// Fail closed BEFORE any pool/connection exists if EXPECTED_DATABASE_HOST is
// configured and DATABASE_URL points anywhere else.
assertExpectedDatabaseHost();

// Neon serverless requires SSL in all environments; allow self-signed certs.
// connectionTimeoutMillis is set generously because Neon computes can take
// several seconds to wake from suspend on the first request.
const isNeon = (process.env.DATABASE_URL || '').includes('neon.tech');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isNeon ? { rejectUnauthorized: false } : (process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false),
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT_MS) || 15000,
});

pool.on('error', (err) => console.error('Unexpected DB error', err));

module.exports = pool;
