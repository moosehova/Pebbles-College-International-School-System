const { app, loginAsAdmin, extractCookie, waitForMigrations } = require('./helpers');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const pool = require('../src/config/database');

let unverifiedUserId = null;

// Create an unverified test account directly in the DB for auth barrier tests.
// Uses only columns that exist in the base schema (no migration-added columns).
beforeAll(async () => {
  await waitForMigrations(); // ensure roles and other migration-added tables exist
  const schoolRes = await pool.query('SELECT id FROM schools LIMIT 1');
  if (!schoolRes.rows[0]) return;
  const schoolId = schoolRes.rows[0].id;
  const hash = await bcrypt.hash('TestBarrier@9999', 10);
  const r = await pool.query(
    `INSERT INTO users (school_id, email, password_hash, role, is_active)
     VALUES ($1,'auth-barrier-test@test.internal',$2,'parent',false)
     ON CONFLICT (email) DO UPDATE SET is_active = false RETURNING id`,
    [schoolId, hash]
  );
  unverifiedUserId = r.rows[0]?.id || null;
});

afterAll(async () => {
  if (unverifiedUserId) {
    await pool.query('DELETE FROM users WHERE id=$1', [unverifiedUserId]);
  }
  await pool.end();
});

describe('auth', () => {
  test('rejects an unknown email', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nope@pebblescollege.edu.zm', password: 'whatever123' });
    expect(res.status).toBe(401);
  });

  test('rejects the wrong password', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'admin@pebblescollege.edu.zm', password: 'wrongpassword' });
    expect(res.status).toBe(401);
  });

  test('logs in with the seeded demo credentials and uses dual-delivery JWT', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'admin@pebblescollege.edu.zm', password: 'Admin@1234' });
    expect(res.status).toBe(200);
    // JWT is returned in both the response body AND an httpOnly cookie.
    // Vercel's edge proxy strips Set-Cookie from external backend responses,
    // so web clients (ERP, parent portal) store the body token in localStorage
    // and send it as Bearer.  The cookie supports same-origin / native flows.
    expect(res.body.token).toBeDefined();
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user.email).toBe('admin@pebblescollege.edu.zm');
    expect(extractCookie(res, 'token')).toBeTruthy();
    expect(extractCookie(res, 'csrfToken')).toBeTruthy();
  });

  test('GET /auth/me resolves the session from the cookie', async () => {
    const { agent } = await loginAsAdmin();
    const res = await agent.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.email).toBe('admin@pebblescollege.edu.zm');
  });

  test('GET /auth/me without a session cookie is unauthorized', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  test('a mutating request without the CSRF header is rejected even with a valid session', async () => {
    const { agent } = await loginAsAdmin();
    const res = await agent.post('/api/notices').send({ title: 'x', body: 'y', audience: 'all' });
    expect(res.status).toBe(403);
  });

  test('a mutating request with the matching CSRF header succeeds', async () => {
    const { agent, csrfToken } = await loginAsAdmin();
    const res = await agent.post('/api/notices').set('X-CSRF-Token', csrfToken).send({ title: 'Test notice', body: 'body', audience: 'all' });
    expect(res.status).toBe(201);
  });

  test('forgot-password does not reveal whether the email exists', async () => {
    const known = await request(app).post('/api/auth/forgot-password').send({ email: 'admin@pebblescollege.edu.zm' });
    const unknown = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@pebblescollege.edu.zm' });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body.message).toBe(unknown.body.message);
  });
});

describe('auth barrier: unverified and unauthenticated access', () => {
  test('login is rejected for an account with is_active=false', async () => {
    if (!unverifiedUserId) return; // skip if setup failed (no schools in DB)
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'auth-barrier-test@test.internal', password: 'TestBarrier@9999' });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/inactive/i);
  });

  test('parent admissions route requires a session cookie', async () => {
    const res = await request(app).get('/api/admissions/my');
    expect(res.status).toBe(401);
  });

  test('a request with a tampered JWT is rejected', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6ImZha2UifQ.invalidsignature');
    expect(res.status).toBe(401);
  });

  test('admin session cannot access parent-only admissions route', async () => {
    const { agent, csrfToken } = await loginAsAdmin();
    const res = await agent
      .get('/api/admissions/my')
      .set('X-CSRF-Token', csrfToken);
    // Admin role gets 403 (parent access only), not 401
    expect(res.status).toBe(403);
  });
});
