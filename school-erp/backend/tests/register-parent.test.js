/**
 * Parent self-registration (admissions portal) — end-to-end API tests.
 * Runs only against the isolated test database (see tests/globalSetup.js).
 * The mailer is mocked: no real email is ever sent.
 */
jest.mock('../src/utils/mailer', () => ({ sendMail: jest.fn() }));

const request = require('supertest');
const crypto = require('crypto');
const { app, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');
const { sendMail } = require('../src/utils/mailer');

const RUN = Date.now();
const email = (tag) => `reg-${tag}-${RUN}@test.internal`;
const PW = 'Reg1stration@Test';
const created = new Set();
const ADMISSIONS_ORIGIN = 'https://pebbles-admissions-portal-preview-h7n00uzn2.vercel.app';

// The app trusts one proxy hop, so a distinct X-Forwarded-For per request keeps the
// production rate limiter (20 req / 15 min / IP) from tripping across tests
// without weakening it.
let ipCounter = 10;
const nextIp = () => `203.0.113.${ipCounter++ % 250}`;
const register = (body) => request(app).post('/api/auth/register-parent').set('X-Forwarded-For', nextIp()).send(body);
const post = (url, body) => request(app).post(url).set('X-Forwarded-For', nextIp()).send(body);
const valid = (tag, extra = {}) => ({
  first_name: 'Reg', last_name: 'Tester', email: email(tag), password: PW, ...extra,
});
const countUsers = async (e) =>
  (await pool.query('SELECT COUNT(*)::int AS n FROM users WHERE LOWER(email)=LOWER($1)', [e])).rows[0].n;
const tokenFromMail = (callIdx = -1) => {
  const calls = sendMail.mock.calls;
  const text = calls.at(callIdx)[0].text;
  return /token=([a-f0-9]{64})|verify-email\?token=([a-f0-9]{64})/.exec(text)[1] ||
         /token=([a-f0-9]{64})/.exec(text)[1];
};

beforeAll(async () => { await waitForMigrations(); }, 30000);
beforeEach(() => { sendMail.mockReset(); sendMail.mockResolvedValue({ id: 'mock' }); });
afterAll(async () => {
  for (const e of created) {
    await pool.query(
      `DELETE FROM email_verification_tokens WHERE user_id IN (SELECT id FROM users WHERE email=$1)`, [e]);
    await pool.query(`DELETE FROM parents WHERE user_id IN (SELECT id FROM users WHERE email=$1)`, [e]);
    await pool.query('DELETE FROM users WHERE email=$1', [e]);
  }
  await pool.end();
}, 20000);

describe('register-parent — success path', () => {
  test('1. valid details create an inactive parent user, profile and token, and send one email', async () => {
    const body = valid('ok', { phone: '+260 97 000 0000' });
    created.add(body.email);
    const res = await register(body);
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(true);

    const u = (await pool.query('SELECT id, role, is_active, password_hash FROM users WHERE email=$1', [body.email])).rows[0];
    expect(u.role).toBe('parent');
    expect(u.is_active).toBe(false);
    expect(u.password_hash).not.toContain(PW);
    expect(u.password_hash).toMatch(/^\$2[aby]\$/); // bcrypt
    const p = (await pool.query('SELECT first_name, phone FROM parents WHERE user_id=$1', [u.id])).rows;
    expect(p).toHaveLength(1);
    expect(p[0].phone).toBe('+260 97 000 0000');
    const t = (await pool.query('SELECT token_hash FROM email_verification_tokens WHERE user_id=$1 AND used_at IS NULL', [u.id])).rows;
    expect(t).toHaveLength(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
    // raw token is emailed but only its hash is stored
    const raw = tokenFromMail();
    expect(crypto.createHash('sha256').update(raw).digest('hex')).toBe(t[0].token_hash);
  });

  test('login is refused until the email is verified', async () => {
    const res = await post('/api/auth/login', { email: email('ok'), password: PW });
    expect(res.status).toBe(401);
  });

  test('9. verification activates the account and login then succeeds', async () => {
    // fresh account so this test is independent
    const body = valid('verify'); created.add(body.email);
    await register(body);
    const token = tokenFromMail();
    const ver = await post('/api/auth/verify-email', { token });
    expect(ver.status).toBe(200);
    expect(ver.body.user.role).toBe('parent');
    const login = await post('/api/auth/login', { email: body.email, password: PW });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('parent');
    // token is single-use
    const again = await post('/api/auth/verify-email', { token });
    expect(again.status).toBe(400);
  });
});

describe('register-parent — validation (no account created, field-keyed errors)', () => {
  test('3. invalid email address', async () => {
    const res = await register(valid('bad', { email: 'not-an-email' }));
    expect(res.status).toBe(400);
    expect(res.body.fields.email).toMatch(/valid email/i);
    expect(sendMail).not.toHaveBeenCalled();
  });

  test('4. password too short / too long', async () => {
    const short = await register(valid('pw', { password: 'short' }));
    expect(short.status).toBe(400);
    expect(short.body.fields.password).toMatch(/at least 8/);
    const long = await register(valid('pw', { password: 'a'.repeat(73) }));
    expect(long.status).toBe(400);
    expect(long.body.fields.password).toMatch(/72/);
    expect(await countUsers(email('pw'))).toBe(0);
  });

  test('6. missing required fields', async () => {
    const res = await register({});
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fields)).toEqual(
      expect.arrayContaining(['first_name', 'last_name', 'email', 'password']));
    expect(res.body.error).toBeTruthy();
    // legacy shape retained
    expect(Array.isArray(res.body.errors)).toBe(true);
  });

  test('over-long values are rejected as 400, not 500', async () => {
    const res = await register(valid('long', { phone: '1'.repeat(25), first_name: 'x'.repeat(101) }));
    expect(res.status).toBe(400);
    expect(res.body.fields.phone).toBeTruthy();
    expect(res.body.fields.first_name).toBeTruthy();
  });
});

describe('register-parent — duplicates and retries', () => {
  test('2. existing ACTIVE email returns 409 EMAIL_EXISTS and creates nothing', async () => {
    const body = valid('dupact'); created.add(body.email);
    await register(body);
    await pool.query('UPDATE users SET is_active=true WHERE email=$1', [body.email]);
    sendMail.mockClear();
    const res = await register({ ...body, first_name: 'Other' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('EMAIL_EXISTS');
    expect(await countUsers(body.email)).toBe(1);
    expect(sendMail).not.toHaveBeenCalled();
  });

  test('duplicate detection is case-insensitive', async () => {
    const body = valid('case'); created.add(body.email);
    await register(body);
    await pool.query('UPDATE users SET is_active=true WHERE email=$1', [body.email]);
    const res = await register({ ...body, email: body.email.toUpperCase() });
    expect([409]).toContain(res.status);
    expect(await countUsers(body.email)).toBe(1);
  });

  test('8. retry of a pending (unverified) registration never creates a duplicate account', async () => {
    const body = valid('retry'); created.add(body.email);
    expect((await register(body)).status).toBe(201);
    // immediate retry: throttled, no second email, no second row
    const r2 = await register(body);
    expect(r2.status).toBe(200);
    expect(r2.body.code).toBe('PENDING_VERIFICATION');
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(await countUsers(body.email)).toBe(1);
    const uid = (await pool.query('SELECT id FROM users WHERE email=$1', [body.email])).rows[0].id;
    expect((await pool.query('SELECT COUNT(*)::int n FROM parents WHERE user_id=$1', [uid])).rows[0].n).toBe(1);

    // after the throttle window a retry re-sends and rotates the token
    await pool.query(`UPDATE email_verification_tokens SET created_at = NOW() - INTERVAL '2 minutes' WHERE user_id=$1`, [uid]);
    const r3 = await register(body);
    expect(r3.status).toBe(200);
    expect(r3.body.emailSent).toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect((await pool.query('SELECT COUNT(*)::int n FROM email_verification_tokens WHERE user_id=$1 AND used_at IS NULL', [uid])).rows[0].n).toBe(1);
    expect(await countUsers(body.email)).toBe(1);
  });

  test('retry does not let a third party change the stored password of a pending account', async () => {
    const body = valid('hijack'); created.add(body.email);
    await register(body);
    const uid = (await pool.query('SELECT id, password_hash FROM users WHERE email=$1', [body.email])).rows[0];
    await pool.query(`UPDATE email_verification_tokens SET created_at = NOW() - INTERVAL '2 minutes' WHERE user_id=$1`, [uid.id]);
    await register({ ...body, password: 'Attacker@Pass1' });
    const after = (await pool.query('SELECT password_hash FROM users WHERE email=$1', [body.email])).rows[0];
    expect(after.password_hash).toBe(uid.password_hash);
  });

  test('simultaneous double-submit yields exactly one account', async () => {
    const body = valid('race'); created.add(body.email);
    const [a, b] = await Promise.all([register(body), register(body)]);
    expect([a.status, b.status].sort()).not.toContain(500);
    expect(await countUsers(body.email)).toBe(1);
  });
});

describe('register-parent — verification email delivery', () => {
  test('7. mail provider failure after commit still returns 201 with emailSent=false (not a failure)', async () => {
    sendMail.mockRejectedValue(new Error('Resend: domain not verified secret-detail'));
    const body = valid('mailfail'); created.add(body.email);
    const res = await register(body);
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(false);
    expect(res.body.message).toMatch(/could not send the verification email/i);
    expect(JSON.stringify(res.body)).not.toMatch(/Resend:|secret-detail|domain not verified/);
    expect(await countUsers(body.email)).toBe(1);
    // account stays inactive: verification is NOT bypassed
    const u = (await pool.query('SELECT is_active FROM users WHERE email=$1', [body.email])).rows[0];
    expect(u.is_active).toBe(false);
    // the undelivered link is retired
    const live = (await pool.query(
      `SELECT COUNT(*)::int n FROM email_verification_tokens WHERE user_id=(SELECT id FROM users WHERE email=$1) AND used_at IS NULL`, [body.email])).rows[0].n;
    expect(live).toBe(0);
  });

  test('8b. after a mail failure, an immediate retry sends a fresh email and no duplicate account', async () => {
    sendMail.mockRejectedValueOnce(new Error('provider down'));
    const body = valid('mailretry'); created.add(body.email);
    expect((await register(body)).status).toBe(201);
    const retry = await register(body);       // mail provider healthy again
    expect(retry.status).toBe(200);
    expect(retry.body.emailSent).toBe(true);
    expect(await countUsers(body.email)).toBe(1);
    const ver = await post('/api/auth/verify-email', { token: tokenFromMail() });
    expect(ver.status).toBe(200);
  });

  test('resend-verification endpoint works right after a failed first send', async () => {
    sendMail.mockRejectedValueOnce(new Error('provider down'));
    const body = valid('resend'); created.add(body.email);
    await register(body);
    const res = await post('/api/auth/resend-verification', { email: body.email });
    expect(res.status).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  test('mail failure while re-sending for a pending account is also not a 500', async () => {
    const body = valid('pendfail'); created.add(body.email);
    await register(body);
    const uid = (await pool.query('SELECT id FROM users WHERE email=$1', [body.email])).rows[0].id;
    await pool.query(`UPDATE email_verification_tokens SET created_at = NOW() - INTERVAL '2 minutes' WHERE user_id=$1`, [uid]);
    sendMail.mockRejectedValue(new Error('provider down'));
    const res = await register(body);
    expect(res.status).toBe(200);
    expect(res.body.emailSent).toBe(false);
  });
});

describe('register-parent — server errors are generic', () => {
  test('database failure returns a safe 500 without internals', async () => {
    const spy = jest.spyOn(pool, 'query').mockRejectedValueOnce(
      Object.assign(new Error('connection to server at "10.0.0.5" refused; password=hunter2'), { code: 'ECONNREFUSED' }));
    const res = await register(valid('dberr'));
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/10\.0\.0\.5|hunter2|ECONNREFUSED|stack/i);
    expect(res.body.error).toBeTruthy();
  });
});

describe('CORS for the Admissions Portal origin', () => {
  test('preflight from the admissions preview origin is allowed with credentials', async () => {
    const res = await request(app).options('/api/auth/register-parent')
      .set('Origin', ADMISSIONS_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type');
    expect(res.status).toBeLessThan(300);
    expect(res.headers['access-control-allow-origin']).toBe(ADMISSIONS_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  test('an unrelated origin is still refused', async () => {
    const res = await request(app).options('/api/auth/register-parent')
      .set('Origin', 'https://evil.example.com')
      .set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  test('a look-alike hostname is refused', async () => {
    const res = await request(app).options('/api/auth/register-parent')
      .set('Origin', 'https://pebbles-admissions-portal.vercel.app.evil.com')
      .set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
