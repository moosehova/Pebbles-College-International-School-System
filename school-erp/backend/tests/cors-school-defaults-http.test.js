/**
 * A1 — end to end through the real Express app with CORS_ALLOW_SCHOOL_DEFAULTS=false.
 * Env must be set before the app module loads.
 */
process.env.CORS_ALLOW_SCHOOL_DEFAULTS = 'false';
process.env.ADMISSIONS_URL = 'https://admissions-iso.example.org';
process.env.ADMISSIONS_PREVIEW_ORIGINS = 'https://pebbles-admissions-preview-iso1.vercel.app';
process.env.FRONTEND_URL = '';  // empty keeps dotenv from restoring it when src/index loads .env

const request = require('supertest');
const { app, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');

beforeAll(async () => { await waitForMigrations(); });
afterAll(async () => { await pool.end(); });

const preflight = (origin) => {
  const r = request(app).options('/api/auth/register-parent')
    .set('Access-Control-Request-Method', 'POST').set('Access-Control-Request-Headers', 'content-type');
  return origin ? r.set('Origin', origin) : r;
};

test.each([
  'https://admissions-iso.example.org',
  'https://pebbles-admissions-preview-iso1.vercel.app',
])('configured exact origin %s is allowed with credentials', async (o) => {
  const res = await preflight(o);
  expect(res.headers['access-control-allow-origin']).toBe(o);
  expect(res.headers['access-control-allow-credentials']).toBe('true');
});

test.each([
  'https://crm.pebbleseducation.com.au',
  'https://admissions.pebbleseducation.com.au',
  'https://pebbles-college-international-schoo-phi.vercel.app',
  'https://pebbles-college-international-school-evil.vercel.app',
  'http://localhost:5173',
  'http://localhost:5175',
  'https://pebbles-admissions-portal-evil.vercel.app',
])('school default / wildcard / look-alike origin %s is refused', async (o) => {
  const res = await preflight(o);
  expect(res.headers['access-control-allow-origin']).toBeUndefined();
  expect(res.headers['access-control-allow-credentials']).toBeUndefined();
});

test('no Origin header still works (server-to-server)', async () => {
  expect((await request(app).get('/health')).status).toBe(200);
  const res = await request(app).post('/api/auth/register-parent').set('X-Forwarded-For', '198.51.100.9').send({});
  expect(res.status).toBe(400);   // reaches the validator; not blocked by CORS
});
