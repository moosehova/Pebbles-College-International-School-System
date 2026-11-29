const { app, loginAsAdmin, extractCookie, waitForMigrations } = require('./helpers');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const pool = require('../src/config/database');

let unverifiedUserId = null;
let dualRoleUserId = null;
let dualRoleParentId = null;
let dualRoleEmail = null;
let staffOnlyUserId = null;
let staffOnlyEmail = null;
const dualRolePassword = 'DualRoleParent@9999';
const staffOnlyPassword = 'StaffOnlyAccess@9999';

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

  // A staff member who is also a parent has one login identity and two
  // independently scoped portal sessions.
  dualRoleEmail = `dual-role-parent-${process.pid}-${Date.now()}@test.internal`;
  const dualHash = await bcrypt.hash(dualRolePassword, 10);
  const dualUser = await pool.query(
    `INSERT INTO users (school_id, email, password_hash, role, is_active, first_name, last_name)
     VALUES ($1,$2,$3,'admin',true,'Dual Role','Parent') RETURNING id`,
    [schoolId, dualRoleEmail, dualHash]
  );
  dualRoleUserId = dualUser.rows[0]?.id || null;
  if (dualRoleUserId) {
    const dualParent = await pool.query(
      `INSERT INTO parents (user_id, school_id, first_name, last_name, email)
       VALUES ($1,$2,'Dual Role','Parent',$3) RETURNING id`,
      [dualRoleUserId, schoolId, dualRoleEmail]
    );
    dualRoleParentId = dualParent.rows[0]?.id || null;
  }

  staffOnlyEmail = `staff-only-auth-${process.pid}-${Date.now()}@test.internal`;
  const staffOnlyHash = await bcrypt.hash(staffOnlyPassword, 10);
  const staffOnlyUser = await pool.query(
    `INSERT INTO users (school_id, email, password_hash, role, is_active, first_name, last_name)
     VALUES ($1,$2,$3,'teacher',true,'Staff Only','Account') RETURNING id`,
    [schoolId, staffOnlyEmail, staffOnlyHash]
  );
  staffOnlyUserId = staffOnlyUser.rows[0]?.id || null;
});

afterAll(async () => {
  if (dualRoleParentId) await pool.query('DELETE FROM parents WHERE id=$1', [dualRoleParentId]);
  if (dualRoleUserId) await pool.query('DELETE FROM users WHERE id=$1', [dualRoleUserId]);
  if (staffOnlyUserId) await pool.query('DELETE FROM users WHERE id=$1', [staffOnlyUserId]);
  if (unverifiedUserId) await pool.query('DELETE FROM users WHERE id=$1', [unverifiedUserId]);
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

  test('a staff account with a linked parent profile can use a parent-scoped session without changing its staff role', async () => {
    if (!dualRoleUserId || !dualRoleParentId) return;

    const staffLogin = await request(app).post('/api/auth/login').send({
      email: dualRoleEmail,
      password: dualRolePassword,
    });
    expect(staffLogin.status).toBe(200);
    expect(staffLogin.body.user.role).toBe('admin');
    expect(staffLogin.body.user.base_portal).toBe('admin');

    const parentLogin = await request(app).post('/api/auth/login').send({
      email: dualRoleEmail,
      password: dualRolePassword,
      portal: 'parent',
    });
    expect(parentLogin.status).toBe(200);
    expect(parentLogin.body.user.role).toBe('parent');
    expect(parentLogin.body.user.account_role).toBe('admin');
    expect(parentLogin.body.user.base_portal).toBe('parent');
    expect(parentLogin.body.user.portal).toBe('parent');

    const authMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${parentLogin.body.token}`);
    expect(authMe.status).toBe(200);
    expect(authMe.body.role).toBe('parent');
    expect(authMe.body.account_role).toBe('admin');
    expect(authMe.body.base_portal).toBe('parent');

    const profile = await request(app)
      .get('/api/portal/profile')
      .set('Authorization', `Bearer ${parentLogin.body.token}`);
    expect(profile.status).toBe(200);
    expect(profile.body.role).toBe('parent');
    expect(profile.body.account_role).toBe('admin');

    const staffOnly = await request(app)
      .get('/api/admissions')
      .set('Authorization', `Bearer ${parentLogin.body.token}`);
    expect(staffOnly.status).toBe(403);

    const persisted = await pool.query('SELECT role FROM users WHERE id=$1', [dualRoleUserId]);
    expect(persisted.rows[0].role).toBe('admin');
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

  test('a staff account without a parent profile cannot request parent portal access', async () => {
    if (!staffOnlyUserId) return;
    const res = await request(app).post('/api/auth/login').send({
      email: staffOnlyEmail,
      password: staffOnlyPassword,
      portal: 'parent',
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PARENT_PROFILE_NOT_LINKED');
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
