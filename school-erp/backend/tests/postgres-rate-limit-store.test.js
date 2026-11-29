const PostgresRateLimitStore = require('../src/utils/PostgresRateLimitStore');
const crypto = require('crypto');

function makePool() {
  return { query: jest.fn() };
}

describe('PostgresRateLimitStore', () => {
  test('stores a keyed hash rather than the raw client identifier', async () => {
    const pool = makePool();
    const secret = 'test-only-hash-secret';
    const store = new PostgresRateLimitStore({ pool, limiterName: 'auth', secret });
    store.init({ windowMs: 900000 });
    const resetAt = new Date('2026-11-29T22:00:00.000Z');
    pool.query.mockResolvedValueOnce({
      rows: [{ hit_count: '3', reset_at: resetAt }],
    });

    const result = await store.increment('203.0.113.18');

    const expectedHash = crypto
      .createHmac('sha256', secret)
      .update('203.0.113.18')
      .digest('hex');
    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.query.mock.calls[0][1]).toEqual(['auth', expectedHash, 900000]);
    expect(pool.query.mock.calls[0][1]).not.toContain('203.0.113.18');
    expect(result).toEqual({ totalHits: 3, resetTime: resetAt });
  });

  test('uses separate namespaces for independent limiters', async () => {
    const pool = makePool();
    const shared = { pool, secret: 'test-only-hash-secret' };
    const auth = new PostgresRateLimitStore({ ...shared, limiterName: 'auth' });
    const recovery = new PostgresRateLimitStore({ ...shared, limiterName: 'password-recovery' });
    auth.init({ windowMs: 900000 });
    recovery.init({ windowMs: 900000 });
    pool.query.mockResolvedValue({ rows: [{ hit_count: '1', reset_at: new Date() }] });

    await auth.increment('203.0.113.18');
    await recovery.increment('203.0.113.18');

    expect(pool.query.mock.calls[0][1][0]).toBe('auth');
    expect(pool.query.mock.calls[1][1][0]).toBe('password-recovery');
  });

  test('supports decrement, resetKey, and resetAll', async () => {
    const pool = makePool();
    const store = new PostgresRateLimitStore({
      pool, limiterName: 'auth', secret: 'test-only-hash-secret',
    });
    const expectedHash = store.hashKey('203.0.113.18');
    pool.query.mockResolvedValue({ rows: [] });

    await store.decrement('203.0.113.18');
    await store.resetKey('203.0.113.18');
    await store.resetAll();

    expect(pool.query.mock.calls[0][1]).toEqual(['auth', expectedHash]);
    expect(pool.query.mock.calls[1][1]).toEqual(['auth', expectedHash]);
    expect(pool.query.mock.calls[2][1]).toEqual(['auth']);
  });

  test('rejects a missing hash secret rather than storing raw identifiers', () => {
    expect(() => new PostgresRateLimitStore({
      pool: makePool(), limiterName: 'auth', secret: '',
    })).toThrow(/must be configured/i);
  });
});
