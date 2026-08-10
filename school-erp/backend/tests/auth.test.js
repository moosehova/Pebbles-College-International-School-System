const { app, loginAsAdmin, extractCookie } = require('./helpers');
const request = require('supertest');
const pool = require('../src/config/database');

afterAll(async () => { await pool.end(); });

describe('auth', () => {
  test('rejects an unknown email', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nope@pebblescollege.edu.zm', password: 'whatever123' });
    expect(res.status).toBe(401);
  });

  test('rejects the wrong password', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'admin@pebblescollege.edu.zm', password: 'wrongpassword' });
    expect(res.status).toBe(401);
  });

  test('logs in with the seeded demo credentials and does not leak the JWT in the response body', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'admin@pebblescollege.edu.zm', password: 'Admin@1234' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeUndefined();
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
