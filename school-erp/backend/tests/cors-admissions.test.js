/**
 * CORS allowlist for the Admissions Portal. Origins are approved EXACTLY from
 * configuration (ADMISSIONS_URL / ADMISSIONS_PREVIEW_ORIGINS), never by pattern.
 * Env must be set before the app module is loaded.
 */
process.env.ADMISSIONS_URL = 'https://admissions-stable.example.org/some/path/';
process.env.ADMISSIONS_PREVIEW_ORIGINS = 'https://pebbles-admissions-preview-abc123.vercel.app, https://pebbles-admissions-portal-preview.vercel.app, http://not-https.example.org ,not a url';

const request = require('supertest');
const { app, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');

beforeAll(async () => { await waitForMigrations(); });
afterAll(async () => { await pool.end(); });

const preflight = (origin) => {
  const r = request(app).options('/api/auth/register-parent')
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'content-type');
  return origin ? r.set('Origin', origin) : r;
};
const allowed = async (origin) => {
  const res = await preflight(origin);
  return res.headers['access-control-allow-origin'] === origin && res.headers['access-control-allow-credentials'] === 'true';
};

describe('approved Admissions origins', () => {
  test('ADMISSIONS_URL is approved by origin (path and trailing slash ignored)', async () => {
    expect(await allowed('https://admissions-stable.example.org')).toBe(true);
  });
  test('an explicitly configured preview origin is approved', async () => {
    expect(await allowed('https://pebbles-admissions-preview-abc123.vercel.app')).toBe(true);
  });
  test('the existing hard-coded admissions origin still works', async () => {
    expect(await allowed('https://admissions.pebbleseducation.com.au')).toBe(true);
  });
  test('the current parent Admissions Portal preview hostname is approved', async () => {
    expect(await allowed('https://pebbles-admissions-portal-preview.vercel.app')).toBe(true);
  });
});

describe('existing approved school origins are unchanged', () => {
  test.each([
    'https://crm.pebbleseducation.com.au',
    'https://portal.pebbleseducation.com.au',
    'https://www.pebbleseducation.com.au',
    'http://localhost:5174',
    'https://pebbles-college-international-schoo-phi.vercel.app',
    'https://pebbles-college-international-schoo-git-main-user.vercel.app',
  ])('%s is allowed', async (o) => { expect(await allowed(o)).toBe(true); });
});

describe('unapproved origins are rejected', () => {
  test.each([
    ['unapproved Vercel hostname', 'https://some-other-project.vercel.app'],
    ['look-alike admissions project', 'https://pebbles-admissions-portal-evil.vercel.app'],
    ['the previously broad admissions pattern (unconfigured preview)', 'https://pebbles-admissions-portal-preview-h7n00uzn2.vercel.app'],
    ['unconfigured preview of a similar name', 'https://pebbles-admissions-preview-zzz999.vercel.app'],
    ['suffix look-alike', 'https://admissions-stable.example.org.evil.com'],
    ['prefix look-alike', 'https://evil-admissions-stable.example.org'],
    ['scheme downgrade of an approved origin', 'http://admissions-stable.example.org'],
    ['non-https preview entry in config is ignored', 'http://not-https.example.org'],
    ['arbitrary origin', 'https://evil.example.com'],
  ])('%s', async (_n, origin) => {
    const res = await preflight(origin);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });
});

describe('requests without an Origin header (server-to-server) are unaffected', () => {
  test('health check succeeds', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });
  test('API route is reachable and not blocked by CORS', async () => {
    const res = await request(app).post('/api/auth/register-parent').set('X-Forwarded-For', '198.51.100.7').send({});
    expect(res.status).toBe(400);   // validation, not a CORS error
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
