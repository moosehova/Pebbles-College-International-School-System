'use strict';

const crypto = require('crypto');

/**
 * Shared PostgreSQL store for express-rate-limit.
 *
 * Each limiter gets a separate namespace. Client identifiers are HMACed before
 * storage so the database never contains raw IP addresses. Counter increments
 * are atomic, so parallel Vercel instances share the same window.
 */
class PostgresRateLimitStore {
  constructor({ pool, limiterName, secret }) {
    if (!pool || typeof pool.query !== 'function') {
      throw new TypeError('PostgresRateLimitStore requires a PostgreSQL pool.');
    }
    if (!limiterName || typeof limiterName !== 'string') {
      throw new TypeError('PostgresRateLimitStore requires a limiterName.');
    }
    if (!secret || typeof secret !== 'string') {
      throw new Error('RATE_LIMIT_HASH_SECRET or JWT_SECRET must be configured.');
    }

    this.pool = pool;
    this.limiterName = limiterName;
    this.secret = secret;
    this.windowMs = 15 * 60 * 1000;
    this.localKeys = false;
    this.prefix = `postgres:${limiterName}:`;
    this.cleanupCounter = 0;
  }

  init(options) {
    if (!options || !Number.isFinite(options.windowMs) || options.windowMs <= 0) {
      throw new TypeError('A positive windowMs is required by PostgresRateLimitStore.');
    }
    this.windowMs = options.windowMs;
  }

  hashKey(key) {
    return crypto
      .createHmac('sha256', this.secret)
      .update(String(key))
      .digest('hex');
  }

  async increment(key) {
    const keyHash = this.hashKey(key);
    const result = await this.pool.query(
      `INSERT INTO api_rate_limit_buckets
         (limiter_name, key_hash, hit_count, reset_at, updated_at)
       VALUES (
         $1,
         $2,
         1,
         NOW() + ($3::double precision * INTERVAL '1 millisecond'),
         NOW()
       )
       ON CONFLICT (limiter_name, key_hash)
       DO UPDATE SET
         hit_count = CASE
           WHEN api_rate_limit_buckets.reset_at <= NOW() THEN 1
           ELSE api_rate_limit_buckets.hit_count + 1
         END,
         reset_at = CASE
           WHEN api_rate_limit_buckets.reset_at <= NOW()
             THEN NOW() + ($3::double precision * INTERVAL '1 millisecond')
           ELSE api_rate_limit_buckets.reset_at
         END,
         updated_at = NOW()
       RETURNING hit_count, reset_at`,
      [this.limiterName, keyHash, this.windowMs]
    );

    const row = result.rows[0];
    if (!row) throw new Error('PostgreSQL rate-limit store returned no counter row.');

    this.scheduleCleanup();

    return {
      totalHits: Number(row.hit_count),
      resetTime: row.reset_at instanceof Date ? row.reset_at : new Date(row.reset_at),
    };
  }

  async decrement(key) {
    await this.pool.query(
      `UPDATE api_rate_limit_buckets
       SET hit_count = GREATEST(0, hit_count - 1), updated_at = NOW()
       WHERE limiter_name = $1 AND key_hash = $2`,
      [this.limiterName, this.hashKey(key)]
    );
  }

  async resetKey(key) {
    await this.pool.query(
      'DELETE FROM api_rate_limit_buckets WHERE limiter_name = $1 AND key_hash = $2',
      [this.limiterName, this.hashKey(key)]
    );
  }

  async resetAll() {
    await this.pool.query(
      'DELETE FROM api_rate_limit_buckets WHERE limiter_name = $1',
      [this.limiterName]
    );
  }

  scheduleCleanup() {
    this.cleanupCounter += 1;
    if (this.cleanupCounter < 1000) return;
    this.cleanupCounter = 0;

    // Opportunistic bounded cleanup: avoid a timer in serverless functions
    // and avoid a large delete on a hot request path.
    this.pool.query(
      `WITH expired AS (
         SELECT limiter_name, key_hash
         FROM api_rate_limit_buckets
         WHERE reset_at < NOW() - INTERVAL '1 day'
         ORDER BY reset_at
         LIMIT 500
       )
       DELETE FROM api_rate_limit_buckets buckets
       USING expired
       WHERE buckets.limiter_name = expired.limiter_name
         AND buckets.key_hash = expired.key_hash`
    ).catch((err) => {
      console.warn('[rate-limit] Expired counter cleanup skipped:', err.message);
    });
  }
}

module.exports = PostgresRateLimitStore;
