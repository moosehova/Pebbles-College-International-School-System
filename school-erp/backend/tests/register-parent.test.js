/**
 * Parent self-registration (admissions portal) — API tests.
 * Isolated test database only (tests/globalSetup.js). Mailer is mocked.
 *
 * Security model under test: the registrant never chooses a password. The
 * password is set by whoever redeems the emailed single-use link.
 */
jest.mock('../src/utils/mailer', () => ({ sendMail: jest.fn() }));

const request = require('supertest');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { app, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');
const { sendMail } = require('../src/utils/mailer');

const RUN = Date.now();
const email = (tag) => `reg-${tag}-${RUN}@test.internal`;
const OWNER_PW = 'Owner!Chosen9';
const ATTACKER_PW = 'Attacker@Pass1';
const SENTINEL = '!pending-parent-registration';
const created = new Set();

// Distinct X-Forwarded-For per request keeps the production rate limiter
// (20 req / 15 min / IP) from tripping across tests without weakening it.
let ipCounter = 10;
const nextIp = () => `203.0.113.${ipCounter++ % 250}`;
const post = (url, body) => request(app).post(url).set('X-Forwarded-For', nextIp()).send(body);
const register = (body) => post('/api/auth/register-parent', body);
const complete = (token, password) => post('/api/auth/complete-registration', { token, password });
const login = (e, p) => post('/api/auth/login', { email: e, password: p });
const valid = (tag, extra = {}) => ({ first_name: 'Reg', last_name: 'Tester', email: email(tag), ...extra });

const userRow = async (e) =>
  (await pool.query('SELECT id, role, is_active, password_hash, first_name, last_name FROM users WHERE LOWER(email)=LOWER($1)', [e])).rows[0];
const countUsers = async (e) =>
  (await pool.query('SELECT COUNT(*)::int AS n FROM users WHERE LOWER(email)=LOWER($1)', [e])).rows[0].n;
const tokenFromMail = (idx = -1) => /token=([a-f0-9]{64})/.exec(sendMail.mock.calls.at(idx)[0].text)[1];
const expireThrottle = (uid) =>
  pool.query(`UPDATE email_verification_tokens SET created_at = NOW() - INTERVAL '2 minutes' WHERE user_id=$1`, [uid]);

let schoolId;
beforeAll(async () => {
  await waitForMigrations();
  schoolId = (await pool.query('SELECT id FROM schools LIMIT 1')).rows[0].id;
}, 30000);
beforeEach(() => { sendMail.mockReset(); sendMail.mockResolvedValue({ id: 'mock' }); });
afterAll(async () => {
  for (const e of created) {
    await pool.query(`DELETE FROM email_verification_tokens WHERE user_id IN (SELECT id FROM users WHERE email=$1)`, [e]);
    await pool.query(`DELETE FROM parents WHERE user_id IN (SELECT id FROM users WHERE email=$1)`, [e]);
    await pool.query('DELETE FROM users WHERE email=$1', [e]);
  }
  await pool.end();
}, 20000);

async function insertUser({ tag, role, active = false, hash = 'x', parentRow = false }) {
  const e = email(tag); created.add(e);
  const u = (await pool.query(
    `INSERT INTO users (school_id,email,password_hash,role,is_active,first_name,last_name)
     VALUES ($1,$2,$3,$4,$5,'Pre','Existing') RETURNING id`, [schoolId, e, hash, role, active])).rows[0];
  if (parentRow) await pool.query(
    `INSERT INTO parents (school_id,user_id,first_name,last_name,email) VALUES ($1,$2,'Pre','Existing',$3)`, [schoolId, u.id, e]);
  return { id: u.id, email: e };
}

// ─────────────────────────────────────────────────────────────────────────────
describe('registration — success path (no password at signup)', () => {
  test('1. valid details create an inactive parent with an UNUSABLE credential and one email', async () => {
    const body = valid('ok', { phone: '+260 97 000 0000' }); created.add(body.email);
    const res = await register(body);
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(true);

    const u = await userRow(body.email);
    expect(u.role).toBe('parent');
    expect(u.is_active).toBe(false);
    expect(u.password_hash).toBe(SENTINEL);
    expect(u.password_hash).not.toMatch(/^\$2[aby]\$/); // not a real bcrypt hash
    const p = (await pool.query('SELECT phone FROM parents WHERE user_id=$1', [u.id])).rows;
    expect(p).toHaveLength(1);
    expect(p[0].phone).toBe('+260 97 000 0000');
    const t = (await pool.query('SELECT token_hash FROM email_verification_tokens WHERE user_id=$1 AND used_at IS NULL', [u.id])).rows;
    expect(t).toHaveLength(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(crypto.createHash('sha256').update(tokenFromMail()).digest('hex')).toBe(t[0].token_hash);
  });

  test('9. owner redeems the link, sets a password, is logged in; login works afterwards; token is single-use', async () => {
    const body = valid('verify'); created.add(body.email);
    await register(body);
    const token = tokenFromMail();
    const done = await complete(token, OWNER_PW);
    expect(done.status).toBe(200);
    expect(done.body.user.role).toBe('parent');
    expect(typeof done.body.token).toBe('string');
    expect((await userRow(body.email)).is_active).toBe(true);
    expect((await login(body.email, OWNER_PW)).status).toBe(200);
    expect((await complete(token, 'Another!Pass99')).status).toBe(400);   // single use
    expect((await login(body.email, 'Another!Pass99')).status).toBe(401);
  });

  test('login is impossible before the link is used', async () => {
    const body = valid('prelogin'); created.add(body.email);
    await register(body);
    for (const pw of [OWNER_PW, SENTINEL, '', 'password']) {
      expect((await login(body.email, pw || 'x')).status).toBe(401);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('account-takeover prevention', () => {
  test('attacker registering a victim email cannot establish a password; the victim owns the account', async () => {
    const victim = email('victim'); created.add(victim);
    // Attacker submits the victim's address WITH a password of their choosing.
    const atk = await register({ first_name: 'Evil', last_name: 'Mallory', email: victim, password: ATTACKER_PW });
    expect(atk.status).toBe(201);
    expect(JSON.stringify(atk.body)).not.toContain(ATTACKER_PW);

    // The attacker's password was never stored or usable.
    expect((await userRow(victim)).password_hash).toBe(SENTINEL);
    expect((await login(victim, ATTACKER_PW)).status).toBe(401);
    // The link only goes to the victim's mailbox; the attacker never sees it.
    expect(sendMail.mock.calls[0][0].to).toBe(victim);
    const token = tokenFromMail();

    // Attacker cannot guess/forge a token.
    expect((await complete('0'.repeat(64), ATTACKER_PW)).status).toBe(400);
    expect((await userRow(victim)).is_active).toBe(false);

    // Victim redeems the link and chooses their own password.
    expect((await complete(token, OWNER_PW)).status).toBe(200);
    expect((await login(victim, OWNER_PW)).status).toBe(200);
    expect((await login(victim, ATTACKER_PW)).status).toBe(401);
  });

  test('re-registering after the victim set a password cannot change credentials (409, nothing changes)', async () => {
    const victim = email('victim2'); created.add(victim);
    await register({ first_name: 'V', last_name: 'Ictim', email: victim });
    await complete(tokenFromMail(), OWNER_PW);
    const before = await userRow(victim);
    sendMail.mockClear();
    const atk = await register({ first_name: 'Evil', last_name: 'Mallory', email: victim, password: ATTACKER_PW });
    expect(atk.status).toBe(409);
    const after = await userRow(victim);
    expect(after).toEqual(before);
    expect(sendMail).not.toHaveBeenCalled();
    expect((await login(victim, ATTACKER_PW)).status).toBe(401);
    expect((await login(victim, OWNER_PW)).status).toBe(200);
  });

  test('retry on a pending registration cannot change credentials or profile, and rotates the token', async () => {
    const body = valid('retry'); created.add(body.email);
    await register(body);
    const first = await userRow(body.email);
    const oldToken = tokenFromMail();
    await expireThrottle(first.id);
    const r = await register({ first_name: 'Changed', last_name: 'Name', email: body.email, password: ATTACKER_PW });
    expect(r.status).toBe(201);
    const second = await userRow(body.email);
    expect(second).toEqual(first);                       // same row, same hash, same names
    expect(await countUsers(body.email)).toBe(1);
    expect(sendMail).toHaveBeenCalledTimes(2);
    // old link was retired; only the newest works
    expect((await complete(oldToken, OWNER_PW)).status).toBe(400);
    expect((await complete(tokenFromMail(), OWNER_PW)).status).toBe(200);
  });

  test('immediate retry is throttled (no second email) and responses are uniform', async () => {
    const body = valid('throttle'); created.add(body.email);
    const a = await register(body);
    const b = await register(body);
    expect(b.status).toBe(a.status);
    expect(b.body).toEqual(a.body);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  test('simultaneous double-submit yields exactly one account', async () => {
    const body = valid('race'); created.add(body.email);
    const [a, b] = await Promise.all([register(body), register(body)]);
    expect([a.status, b.status]).not.toContain(500);
    expect(await countUsers(body.email)).toBe(1);
  });

  test('a token cannot be used to set a password on a different, already active account', async () => {
    const owner = email('active-owner'); created.add(owner);
    await register({ first_name: 'A', last_name: 'B', email: owner });
    await complete(tokenFromMail(), OWNER_PW);
    const uid = (await userRow(owner)).id;
    // plant a fresh token for the ACTIVE account
    const raw = crypto.randomBytes(32).toString('hex');
    await pool.query(`INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,NOW()+INTERVAL '1 hour')`,
      [uid, crypto.createHash('sha256').update(raw).digest('hex')]);
    expect((await complete(raw, ATTACKER_PW)).status).toBe(400);
    expect((await login(owner, OWNER_PW)).status).toBe(200);
    expect((await login(owner, ATTACKER_PW)).status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('token handling', () => {
  test('expired token is rejected and nothing is activated', async () => {
    const body = valid('expired'); created.add(body.email);
    await register(body);
    const tk = tokenFromMail();
    const uid = (await userRow(body.email)).id;
    await pool.query(`UPDATE email_verification_tokens SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id=$1`, [uid]);
    const res = await complete(tk, OWNER_PW);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/expired/i);
    expect((await userRow(body.email)).is_active).toBe(false);
  });

  test('password rules apply when completing registration', async () => {
    const body = valid('pwrules'); created.add(body.email);
    await register(body);
    const tk = tokenFromMail();
    const short = await complete(tk, 'short');
    expect(short.status).toBe(400);
    expect(short.body.fields.password).toMatch(/at least 8/);
    const long = await complete(tk, 'a'.repeat(73));
    expect(long.status).toBe(400);
    expect(long.body.fields.password).toMatch(/72/);
    expect((await userRow(body.email)).is_active).toBe(false);
    expect((await complete(tk, OWNER_PW)).status).toBe(200);   // token survived the rejected attempts
  });

  test('check-verification-token validates without consuming', async () => {
    const body = valid('check'); created.add(body.email);
    await register(body);
    const tk = tokenFromMail();
    expect((await request(app).get('/api/auth/check-verification-token?token=' + tk).set('X-Forwarded-For', nextIp())).body.valid).toBe(true);
    expect((await request(app).get('/api/auth/check-verification-token?token=' + tk).set('X-Forwarded-For', nextIp())).body.valid).toBe(true);
    expect((await request(app).get('/api/auth/check-verification-token?token=nope').set('X-Forwarded-For', nextIp())).status).toBe(400);
  });

  test('the old verify-email activation endpoint no longer exists', async () => {
    const body = valid('legacy'); created.add(body.email);
    await register(body);
    const res = await post('/api/auth/verify-email', { token: tokenFromMail() });
    expect(res.status).toBe(404);
    expect((await userRow(body.email)).is_active).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('validation (no account created, field-keyed errors)', () => {
  test('3. invalid email address', async () => {
    const res = await register(valid('bad', { email: 'not-an-email' }));
    expect(res.status).toBe(400);
    expect(res.body.fields.email).toMatch(/valid email/i);
    expect(sendMail).not.toHaveBeenCalled();
  });
  test('6. missing required fields', async () => {
    const res = await register({});
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fields)).toEqual(expect.arrayContaining(['first_name', 'last_name', 'email']));
    expect(Array.isArray(res.body.errors)).toBe(true);
  });
  test('over-long values are 400, not 500', async () => {
    const res = await register(valid('long', { phone: '1'.repeat(25), first_name: 'x'.repeat(101) }));
    expect(res.status).toBe(400);
    expect(res.body.fields.phone).toBeTruthy();
    expect(res.body.fields.first_name).toBeTruthy();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('2. existing active email', () => {
  test('returns 409 EMAIL_EXISTS, case-insensitively, and creates/sends nothing', async () => {
    const body = valid('dupact'); created.add(body.email);
    await register(body);
    await complete(tokenFromMail(), OWNER_PW);
    sendMail.mockClear();
    for (const e of [body.email, body.email.toUpperCase()]) {
      const res = await register({ ...body, email: e, first_name: 'Other' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('EMAIL_EXISTS');
    }
    expect(await countUsers(body.email)).toBe(1);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('inactive NON-parent accounts never enter the parent flow', () => {
  const ROLES = ['admin', 'teacher', 'student', 'finance', 'driver', 'librarian', 'admin_officer', 'super_admin'];

  test.each(ROLES)('inactive %s: register-parent / resend / completion leave it untouched', async (role) => {
    const u = await insertUser({ tag: `np-${role}`, role, hash: 'staff-real-hash', parentRow: false });
    const before = await userRow(u.email);

    const reg = await register({ first_name: 'Evil', last_name: 'X', email: u.email, password: ATTACKER_PW });
    expect(reg.status).toBe(201);                              // neutral response, no role disclosure
    expect(JSON.stringify(reg.body)).not.toMatch(new RegExp(role, 'i'));
    const rs = await post('/api/auth/resend-verification', { email: u.email });
    expect(rs.status).toBe(200);

    expect(sendMail).not.toHaveBeenCalled();
    expect(await userRow(u.email)).toEqual(before);            // role, is_active, hash, names unchanged
    expect((await pool.query('SELECT 1 FROM parents WHERE user_id=$1', [u.id])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM email_verification_tokens WHERE user_id=$1', [u.id])).rowCount).toBe(0);
    expect((await login(u.email, ATTACKER_PW)).status).toBe(401);

    // Even a token that somehow points at that account must not activate it.
    const raw = crypto.randomBytes(32).toString('hex');
    await pool.query(`INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,NOW()+INTERVAL '1 hour')`,
      [u.id, crypto.createHash('sha256').update(raw).digest('hex')]);
    const done = await complete(raw, ATTACKER_PW);
    expect(done.status).toBe(400);
    expect(await userRow(u.email)).toEqual(before);
  });

  test('even an inactive non-parent carrying the pending marker and a stray token stays inactive', async () => {
    const u = await insertUser({ tag: 'np-marker', role: 'admin', hash: SENTINEL, parentRow: true });
    const before = await userRow(u.email);
    const raw = crypto.randomBytes(32).toString('hex');
    await pool.query(`INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,NOW()+INTERVAL '1 hour')`,
      [u.id, crypto.createHash('sha256').update(raw).digest('hex')]);
    expect((await complete(raw, ATTACKER_PW)).status).toBe(400);
    expect(await userRow(u.email)).toEqual(before);
  });

  test('inactive PARENT that is not a pending self-registration (deactivated / legacy hash) is not reactivated', async () => {
    const real = await bcrypt.hash('Existing!Pass1', 4);
    const u = await insertUser({ tag: 'np-deactivated', role: 'parent', hash: real, parentRow: true });
    const before = await userRow(u.email);
    await register({ first_name: 'Evil', last_name: 'X', email: u.email });
    await post('/api/auth/resend-verification', { email: u.email });
    expect(sendMail).not.toHaveBeenCalled();
    const raw = crypto.randomBytes(32).toString('hex');
    await pool.query(`INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,NOW()+INTERVAL '1 hour')`,
      [u.id, crypto.createHash('sha256').update(raw).digest('hex')]);
    expect((await complete(raw, ATTACKER_PW)).status).toBe(400);
    expect(await userRow(u.email)).toEqual(before);
  });

  test('responses for new / pending / ineligible addresses are indistinguishable', async () => {
    const staff = await insertUser({ tag: 'uni-staff', role: 'teacher', hash: 'h' });
    const pending = valid('uni-pending'); created.add(pending.email);
    await register(pending); await expireThrottle((await userRow(pending.email)).id);
    const fresh = valid('uni-new'); created.add(fresh.email);
    const [a, b, c] = [
      await register(fresh),
      await register(pending),
      await register({ first_name: 'A', last_name: 'B', email: staff.email }),
    ];
    expect(a.status).toBe(b.status); expect(a.status).toBe(c.status);
    expect(a.body).toEqual(b.body); expect(a.body).toEqual(c.body);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('verification email delivery', () => {
  test('7. provider failure after commit is a 201 with emailSent=false, never a failed signup', async () => {
    sendMail.mockRejectedValue(new Error('Resend: domain not verified secret-detail'));
    const body = valid('mailfail'); created.add(body.email);
    const res = await register(body);
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(false);
    expect(JSON.stringify(res.body)).not.toMatch(/Resend:|secret-detail|domain not verified/);
    const u = await userRow(body.email);
    expect(u.is_active).toBe(false);                       // verification not bypassed
    const live = (await pool.query(`SELECT COUNT(*)::int n FROM email_verification_tokens WHERE user_id=$1 AND used_at IS NULL`, [u.id])).rows[0].n;
    expect(live).toBe(0);                                  // undelivered link retired
  });

  test('8b. after a mail failure an immediate retry sends a fresh email; no duplicate account', async () => {
    sendMail.mockRejectedValueOnce(new Error('provider down'));
    const body = valid('mailretry'); created.add(body.email);
    expect((await register(body)).status).toBe(201);
    const retry = await register(body);
    expect(retry.body.emailSent).toBe(true);
    expect(await countUsers(body.email)).toBe(1);
    expect((await complete(tokenFromMail(), OWNER_PW)).status).toBe(200);
  });

  test('resend-verification works right after a failed first send', async () => {
    sendMail.mockRejectedValueOnce(new Error('provider down'));
    const body = valid('resend'); created.add(body.email);
    await register(body);
    expect((await post('/api/auth/resend-verification', { email: body.email })).status).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect((await complete(tokenFromMail(), OWNER_PW)).status).toBe(200);
  });

  test('mail failure while re-sending for a pending account is not a 500', async () => {
    const body = valid('pendfail'); created.add(body.email);
    await register(body);
    await expireThrottle((await userRow(body.email)).id);
    sendMail.mockRejectedValue(new Error('provider down'));
    const res = await register(body);
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(false);
  });
});

describe('server errors are generic', () => {
  test('database failure returns a safe 500 without internals', async () => {
    const spy = jest.spyOn(pool, 'query').mockRejectedValueOnce(
      Object.assign(new Error('connection to server at "10.0.0.5" refused; password=hunter2'), { code: 'ECONNREFUSED' }));
    const res = await register(valid('dberr'));
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/10\.0\.0\.5|hunter2|ECONNREFUSED|stack/i);
  });
});
