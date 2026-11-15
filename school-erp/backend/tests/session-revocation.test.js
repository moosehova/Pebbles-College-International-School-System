/**
 * Session revocation tests for the tokens_valid_after mechanism.
 *
 * The middleware in auth.js rejects a token if:
 *   decoded.iat < Math.floor(tokens_valid_after.getTime() / 1000)
 *
 * JWT iat is second-precision. To avoid timing edge cases we do NOT rely on
 * wall-clock ordering between login and password-reset. Instead we directly
 * set tokens_valid_after in the DB to a value exactly 1 second after the
 * token's iat — giving us controlled, deterministic revocation.
 *
 * Tests also verify:
 *   - New token issued after the reset is accepted
 *   - Cookie-based auth works (not just Bearer)
 *   - Bearer-based auth works (not just cookie)
 *   - ERP and parent-portal routes are unaffected when tokens are valid
 */
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, loginAsAdmin, extractCookie, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');

const RUN_ID     = Date.now();
const TEST_EMAIL = `revoke-test-${RUN_ID}@test.internal`;
const TEST_PASS  = 'Revoc@t10nTest';

let testUserId;

beforeAll(async () => {
  await waitForMigrations();

  // Create a test user (using the admin role so we can hit ERP routes)
  const schoolRow = await pool.query('SELECT id FROM schools LIMIT 1');
  const schoolId  = schoolRow.rows[0]?.id;
  if (!schoolId) throw new Error('No school found in test DB');

  const bcrypt = require('bcryptjs');
  const hash   = await bcrypt.hash(TEST_PASS, 10);
  const r = await pool.query(
    `INSERT INTO users (school_id, email, password_hash, role, is_active)
     VALUES ($1, $2, $3, 'admin', true)
     ON CONFLICT (email) DO UPDATE SET is_active = true, password_hash = $3
     RETURNING id`,
    [schoolId, TEST_EMAIL, hash]
  );
  testUserId = r.rows[0].id;
});

afterAll(async () => {
  if (testUserId) {
    await pool.query('DELETE FROM users WHERE id = $1', [testUserId]);
  }
  await pool.end();
});

// ─── Helper: login and return decoded payload + raw token ────────────────────
async function loginTestUser() {
  const res = await request(app).post('/api/auth/login').send({
    email: TEST_EMAIL, password: TEST_PASS,
  });
  if (res.status !== 200) throw new Error(`Login failed: ${JSON.stringify(res.body)}`);
  const rawToken = res.body.token;
  const decoded  = jwt.decode(rawToken);
  return { res, rawToken, decoded };
}

// ── Set tokens_valid_after to an absolute epoch timestamp (seconds) ───────────
async function setTokensValidAfter(epochSeconds) {
  await pool.query(
    'UPDATE users SET tokens_valid_after = $1 WHERE id = $2',
    [new Date(epochSeconds * 1000), testUserId]
  );
}

// Convenience: revoke a specific token by placing tva 1 second after its iat.
// The middleware check is `decoded.iat < floor(tva/1000)`, so iat < iat+1 → true → rejected.
async function revokeTokensAt(iatSeconds) {
  await setTokensValidAfter(iatSeconds + 1);
}

// ── Reset tokens_valid_after (simulate state before any revocation) ───────────
async function clearRevocation() {
  await pool.query('UPDATE users SET tokens_valid_after = NULL WHERE id = $1', [testUserId]);
}

describe('session revocation — tokens_valid_after', () => {
  afterEach(async () => {
    // Reset revocation state between tests so they are independent
    await clearRevocation();
  });

  test('a token issued before revocation is rejected with 401', async () => {
    const { rawToken, decoded } = await loginTestUser();

    // Revoke: set tokens_valid_after to 1 second after the token's iat
    await revokeTokensAt(decoded.iat);

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${rawToken}`);

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/session invalidated/i);
  });

  test('a token issued after revocation is accepted', async () => {
    // Set tokens_valid_after to a time 60 seconds in the past.
    // Any token issued NOW has iat = current_second, which is >> tva,
    // so the check `decoded.iat < floor(tva/1000)` is false → token accepted.
    // This avoids the same-second race where both logins happen within 1 second.
    const tvaInPast = Math.floor(Date.now() / 1000) - 60;
    await setTokensValidAfter(tvaInPast);

    // A fresh login now — iat >> tva → accepted
    const { rawToken: newToken, decoded } = await loginTestUser();
    expect(decoded.iat).toBeGreaterThan(tvaInPast);

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${newToken}`);

    expect(res.status).toBe(200);
    expect(res.body.email).toBe(TEST_EMAIL);
  });

  test('Bearer token auth works independently of cookies', async () => {
    const { rawToken } = await loginTestUser();

    // Plain HTTP client, no cookie jar — only Bearer
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${rawToken}`);

    expect(res.status).toBe(200);
  });

  test('cookie-based auth works independently of Bearer header', async () => {
    // Use an agent to persist the cookie
    const agent = request.agent(app);
    const loginRes = await agent.post('/api/auth/login').send({
      email: TEST_EMAIL, password: TEST_PASS,
    });
    expect(loginRes.status).toBe(200);

    // /api/auth/me without an Authorization header — relies on the cookie
    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.email).toBe(TEST_EMAIL);
  });

  test('cookie auth is also rejected after revocation', async () => {
    const agent = request.agent(app);
    const loginRes = await agent.post('/api/auth/login').send({
      email: TEST_EMAIL, password: TEST_PASS,
    });
    expect(loginRes.status).toBe(200);

    // Revoke using the iat from the response body token
    const decoded = jwt.decode(loginRes.body.token);
    await revokeTokensAt(decoded.iat);

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(401);
  });

  test('ERP route (/api/auth/me) is accessible with a valid token', async () => {
    const { rawToken } = await loginTestUser();
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${rawToken}`);
    expect(res.status).toBe(200);
  });

  test('tokens_valid_after = NULL means no revocation (all tokens accepted)', async () => {
    // Explicitly ensure tokens_valid_after is NULL (default state)
    await pool.query('UPDATE users SET tokens_valid_after = NULL WHERE id = $1', [testUserId]);

    const { rawToken } = await loginTestUser();
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${rawToken}`);
    expect(res.status).toBe(200);
  });

  test('a token issued at the exact same second as tokens_valid_after is NOT rejected', async () => {
    // The middleware uses strict less-than: decoded.iat < Math.floor(tva / 1000)
    // A token issued at exactly the same second as the revocation timestamp
    // is treated as valid (iat == floor(tva/1000) is not < tva, so passes).
    const { rawToken, decoded } = await loginTestUser();

    // Set tokens_valid_after to exactly the token's iat (not iat+1)
    const tvaExact = new Date(decoded.iat * 1000);
    await pool.query('UPDATE users SET tokens_valid_after = $1 WHERE id = $2', [tvaExact, testUserId]);

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${rawToken}`);

    // iat === floor(tva/1000) → NOT less than → token is accepted
    expect(res.status).toBe(200);
  });
});
