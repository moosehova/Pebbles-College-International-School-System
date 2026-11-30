const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { sendMail } = require('../utils/mailer');

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

// Parses simple durations like '7d', '12h', '30m' (as used by JWT_EXPIRES_IN) into ms.
function durationToMs(str, fallbackMs) {
  const match = /^(\d+)([smhd])$/.exec(str || '');
  if (!match) return fallbackMs;
  const n = parseInt(match[1]);
  const unit = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2]];
  return n * unit;
}

function setAuthCookies(res, token) {
  const maxAge = durationToMs(process.env.JWT_EXPIRES_IN, 7 * 86400000);
  // Web clients reach the backend through a Vercel rewrite (/api → backend),
  // so cookies are first-party and Lax would suffice. SameSite=None is kept
  // for the native Capacitor path (which calls the backend directly) and for
  // any future direct-origin integrations. SameSite=None requires Secure.
  // Locally, Lax + no Secure works because frontend and backend share an
  // origin via the Vite proxy.
  const isProd = process.env.NODE_ENV === 'production';
  const secure = isProd;
  const sameSite = isProd ? 'none' : 'lax';
  res.cookie('token', token, { httpOnly: true, secure, sameSite, maxAge });
  const csrfToken = crypto.randomBytes(24).toString('hex');
  res.cookie('csrfToken', csrfToken, { httpOnly: false, secure, sameSite, maxAge });
  return csrfToken;
}

// POST /api/auth/login
router.post('/login', [
  body('email').isEmail().normalizeEmail({ gmail_remove_dots: false }),
  body('password').notEmpty(),
  body('portal').optional().isIn(['parent'])
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { email, password } = req.body;
  const parentPortalLogin = req.body.portal === 'parent';
  try {
    const result = await pool.query(
      `SELECT u.*, s.name as school_name,
         COALESCE(r.base_portal, u.role) AS base_portal,
         r.label AS role_label,
         EXISTS (
           SELECT 1 FROM parents p
           WHERE p.school_id = u.school_id
             AND (
               p.user_id = u.id
               OR (
                 LOWER(p.email) = LOWER(u.email)
                 AND (
                   p.user_id IS NULL
                   OR NOT EXISTS (
                     SELECT 1 FROM users linked_user
                     WHERE linked_user.id = p.user_id AND linked_user.is_active = true
                   )
                 )
               )
             )
         ) AS parent_access,
         EXISTS (
           SELECT 1 FROM staff st
           WHERE st.user_id = u.id
             AND st.is_active = TRUE
             AND (
               st.employment_status = 'SEPARATED'
               OR (st.last_working_date IS NOT NULL AND st.last_working_date < ((CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lusaka')::date))
               OR (st.contract_end_date IS NOT NULL AND st.contract_end_date < ((CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lusaka')::date))
               OR (st.employment_status = 'PENDING' AND st.employment_date > ((CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lusaka')::date))
             )
         ) AS staff_employment_access_blocked
       FROM users u
       LEFT JOIN schools s ON u.school_id = s.id
       LEFT JOIN roles r ON r.school_id = u.school_id AND r.slug = u.role
       WHERE LOWER(u.email) = LOWER($1)`, [email]
    );
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    if (!user.is_active) return res.status(401).json({ error: 'Account inactive' });

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    // Parent and staff are independent access relationships. A staff account
    // may enter a parent-facing portal only when it has a verified parent
    // profile linked by user_id (or an unclaimed legacy profile matching email).
    if (parentPortalLogin && !user.parent_access) {
      return res.status(403).json({
        error: 'This account is not linked to a parent or guardian profile. Please contact the school office.',
        code: 'PARENT_PROFILE_NOT_LINKED',
      });
    }
    if (user.staff_employment_access_blocked && !parentPortalLogin) {
      return res.status(401).json({ error: 'Your staff employment has not started or has ended. Contact the school office if you believe this is incorrect.' });
    }

    await pool.query('UPDATE users SET last_login = NOW() WHERE id = $1', [user.id]);

    // Link an unclaimed legacy parent profile to the authenticated account.
    // Never reassign a profile that is already owned by another live user.
    if (parentPortalLogin || user.role === 'parent') {
      await pool.query(
        `UPDATE parents p SET user_id = $1
         WHERE p.school_id = $2 AND LOWER(p.email) = LOWER($3)
           AND (
             p.user_id IS NULL
             OR NOT EXISTS (
                     SELECT 1 FROM users linked_user
                     WHERE linked_user.id = p.user_id AND linked_user.is_active = true
                   )
           )`,
        [user.id, user.school_id, user.email]
      );
    }

    const sessionRole = parentPortalLogin ? 'parent' : user.role;
    const token = jwt.sign(
      {
        id: user.id,
        role: sessionRole,
        school_id: user.school_id,
        ...(parentPortalLogin ? { portal: 'parent' } : {}),
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    const csrfToken = setAuthCookies(res, token);
    res.json({
      user: {
        id: user.id,
        email: user.email,
        role: sessionRole,
        account_role: parentPortalLogin ? user.role : undefined,
        role_label: parentPortalLogin ? 'Parent / Guardian' : user.role_label,
        base_portal: parentPortalLogin ? 'parent' : user.base_portal,
        parent_access: !!user.parent_access,
        portal: parentPortalLogin ? 'parent' : undefined,
        school_id: user.school_id,
        school_name: user.school_name,
        first_name: user.first_name,
        last_name: user.last_name,
      },
      csrfToken,
      // Vercel's edge proxy strips Set-Cookie from external backend responses,
      // so cookies never reach the browser. The JWT is returned in the body so
      // every client (web and native) can store it and send it as Bearer.
      token,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Fixed mapping of demo role -> seeded demo account email. No passwords here —
// the whole point of this endpoint is that the client never sees or sends one.
// Controlled by DEMO_MODE env var so it can be switched off entirely for a
// real (non-pilot) deployment without touching any other code.
const DEMO_ACCOUNTS = {
  super_admin: 'superadmin@pebblescollege.edu.zm',
  principal: 'admin@pebblescollege.edu.zm',
  registrar: 'reception@pebblescollege.edu.zm',
  teacher: 'teacher@pebblescollege.edu.zm',
  finance: 'finance@pebblescollege.edu.zm',
  student: 'chipo@pebblescollege.edu.zm',
  driver: 'peter.driver@pebblescollege.edu.zm',
  librarian: 'librarian@pebblescollege.edu.zm',
  parent: 'parent@pebblescollege.edu.zm',
};

// POST /api/auth/demo-login — issues a real session for a seeded demo
// account, no password involved anywhere in the exchange.
router.post('/demo-login', async (req, res) => {
  if (process.env.DEMO_MODE !== 'true') {
    return res.status(404).json({ error: 'Demo mode is not enabled' });
  }
  const { role } = req.body;
  const email = DEMO_ACCOUNTS[role];
  if (!email) return res.status(400).json({ error: 'Unknown demo role' });

  try {
    const result = await pool.query(
      `SELECT u.*, s.name as school_name,
         COALESCE(r.base_portal, u.role) AS base_portal,
         r.label AS role_label
       FROM users u
       LEFT JOIN schools s ON u.school_id = s.id
       LEFT JOIN roles r ON r.school_id = u.school_id AND r.slug = u.role
       WHERE u.email = $1`, [email]
    );
    const user = result.rows[0];
    if (!user || !user.is_active) return res.status(404).json({ error: 'Demo account not available' });

    await pool.query('UPDATE users SET last_login = NOW() WHERE id = $1', [user.id]);

    const token = jwt.sign(
      { id: user.id, role: user.role, school_id: user.school_id },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    const csrfToken = setAuthCookies(res, token);
    res.json({
      user: { id: user.id, email: user.email, role: user.role, role_label: user.role_label, base_portal: user.base_portal, school_id: user.school_id, school_name: user.school_name, first_name: user.first_name, last_name: user.last_name },
      csrfToken,
      token,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Server-side map of allowed sources → reset base URLs.
// Never derive the redirect URL from request data.
const RESET_SOURCE_URLS = {
  erp:            () => (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim(),
  'parent-portal':() => process.env.PARENT_PORTAL_URL || 'http://localhost:5174',
  admissions:     () => process.env.ADMISSIONS_URL    || 'http://localhost:5175',
};
const ALLOWED_SOURCES = Object.keys(RESET_SOURCE_URLS);

// POST /api/auth/forgot-password
// Optional body param `source` (one of ALLOWED_SOURCES) overrides the
// role-based URL selection — used by the admissions portal so the reset
// link returns the parent to admissions.pebbleseducation.com.au.
router.post('/forgot-password', [body('email').isEmail().normalizeEmail({ gmail_remove_dots: false })], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    const { email, source } = req.body;
    const userRes = await pool.query('SELECT id, email, role FROM users WHERE LOWER(email) = LOWER($1) AND is_active = true', [email]);
    const user = userRes.rows[0];

    // Always return a generic response so this endpoint can't be used to enumerate accounts.
    if (user) {
      const token = crypto.randomBytes(32).toString('hex');
      const expires_at = new Date(Date.now() + RESET_TOKEN_TTL_MS);
      await pool.query(
        'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2,$3)',
        [user.id, hashToken(token), expires_at]
      );

      let resetBaseUrl;
      if (source && ALLOWED_SOURCES.includes(source)) {
        resetBaseUrl = RESET_SOURCE_URLS[source]();
      } else {
        // Legacy behavior: route by role
        const isPortalUser = ['parent', 'student'].includes(user.role);
        resetBaseUrl = isPortalUser ? RESET_SOURCE_URLS['parent-portal']() : RESET_SOURCE_URLS.erp();
      }

      const resetUrl = `${resetBaseUrl}/reset-password?token=${token}`;
      await sendMail({
        to: user.email,
        subject: 'Reset your Pebbles College password',
        text: `Reset your password: ${resetUrl}\nThis link expires in 30 minutes.`,
        html: `<p>Click below to reset your password. This link expires in 30 minutes.</p><p><a href="${resetUrl}">${resetUrl}</a></p>`,
      });
    }

    res.json({ message: 'If that email is registered, a reset link has been sent.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/auth/check-reset-token?token=xxx — validate without consuming
router.get('/check-reset-token', async (req, res) => {
  const { token } = req.query;
  if (!token) return res.status(400).json({ valid: false, error: 'Missing token' });
  try {
    const result = await pool.query(
      'SELECT id FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()',
      [hashToken(token)]
    );
    if (!result.rows[0]) return res.status(400).json({ valid: false, error: 'Reset link is invalid or has already been used' });
    res.json({ valid: true });
  } catch (err) {
    res.status(500).json({ valid: false, error: 'Server error' });
  }
});

// POST /api/auth/reset-password
router.post('/reset-password', [
  body('token').notEmpty(),
  body('new_password').isLength({ min: 8 })
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { token, new_password } = req.body;
    const tokenHash = hashToken(token);

    const resetRes = await client.query(`
      SELECT * FROM password_resets
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
      FOR UPDATE
    `, [tokenHash]);
    const reset = resetRes.rows[0];
    if (!reset) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Reset link is invalid or has expired' });
    }

    const hash = await bcrypt.hash(new_password, 10);
    // Invalidate all previously issued tokens by marking a cutoff timestamp.
    // The authenticate middleware rejects any JWT whose iat is before this value.
    await client.query(
      'UPDATE users SET password_hash = $1, tokens_valid_after = NOW() WHERE id = $2',
      [hash, reset.user_id]
    );
    await client.query('UPDATE password_resets SET used_at = NOW() WHERE id = $1', [reset.id]);

    await client.query('COMMIT');
    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  const isProd = process.env.NODE_ENV === 'production';
  const opts = { secure: isProd, sameSite: isProd ? 'none' : 'lax' };
  res.clearCookie('token', opts);
  res.clearCookie('csrfToken', opts);
  res.json({ message: 'Logged out' });
});

// POST /api/auth/register-user
router.post('/register-user', authenticate, authorize('admin', 'super_admin'), [
  body('email').isEmail().normalizeEmail({ gmail_remove_dots: false }),
  body('password').isLength({ min: 8 }),
  body('role').isIn(['admin','teacher','parent','student'])
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { email, password, role } = req.body;
  try {
    const hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      'INSERT INTO users (school_id, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id, email, role',
      [req.user.school_id, email, hash, role]
    );
    res.status(201).json({ user: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Email already exists' });
    res.status(500).json({ error: 'Server error' });
  }
});

// ── PARENT SELF-REGISTRATION (admissions portal) ────────

const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_VERIFY_ATTEMPTS = 10;

async function getDefaultSchoolId() {
  const r = await pool.query('SELECT id FROM schools LIMIT 1');
  return r.rows[0]?.id ?? null;
}

function buildVerifyLink(rawToken) {
  const base = process.env.ADMISSIONS_URL || 'http://localhost:5175';
  return `${base}/verify-email?token=${rawToken}`;
}

// Builds a safe, field-keyed validation response from express-validator output.
// `errors` is kept for backwards compatibility with existing clients.
function validationFailure(res, errors) {
  const list = errors.array();
  const fields = {};
  for (const e of list) {
    const key = e.path || e.param;
    if (key && !fields[key]) fields[key] = e.msg;
  }
  return res.status(400).json({
    error: 'Please correct the highlighted fields.',
    fields,
    errors: list,
  });
}

// Marker stored in users.password_hash for a self-registered parent whose email
// has not been verified yet. It is not a valid bcrypt hash, so no password can
// ever match it (bcrypt.compare resolves false), and it can only be replaced by
// completing the emailed single-use link. The registrant never chooses a password.
const PENDING_PARENT_HASH = '!pending-parent-registration';

// A "pending parent registration" is exactly: role parent, inactive, still carrying
// the pending marker, with a parents profile. Inactive staff/admin/student/other
// accounts, deactivated parents and legacy rows never match.
async function findPendingParent(email, db = pool) {
  const r = await db.query(
    `SELECT u.id FROM users u
     WHERE LOWER(u.email) = LOWER($1)
       AND u.role = 'parent'
       AND u.is_active = false
       AND u.password_hash = $2
       AND EXISTS (SELECT 1 FROM parents p WHERE p.user_id = u.id)`,
    [email, PENDING_PARENT_HASH]
  );
  return r.rows[0] || null;
}

// Creates a fresh verification token (invalidating older unused ones) and emails
// the link. Returns true if the email was handed to the mail provider, false if
// delivery failed. Never throws for mail failures: the account/token state is
// already stored, and the parent can use "Resend verification email".
async function issueAndSendVerification(userId, email, { welcome = false } = {}) {
  const client = await pool.connect();
  let rawToken;
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE email_verification_tokens SET used_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL`,
      [userId]
    );
    rawToken = crypto.randomBytes(32).toString('hex');
    await client.query(
      `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
       VALUES ($1,$2,$3)`,
      [userId, hashToken(rawToken), new Date(Date.now() + VERIFY_TOKEN_TTL_MS)]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const verifyLink = buildVerifyLink(rawToken);
  try {
    await sendMail({
      to: email,
      subject: 'Verify your Pebbles College admissions account',
      text: `${welcome ? 'Welcome to Pebbles College International School!\n\n' : ''}Confirm your email address and choose your password:\n${verifyLink}\n\nThis link expires in 24 hours. If you didn't ask for an account, ignore this email: nothing is activated until you use the link.`,
      html: `${welcome ? '<p>Welcome to <strong>Pebbles College International School</strong>!</p>' : ''}
             <p>Please confirm your email address and choose your password to activate your admissions account:</p>
             <p><a href="${verifyLink}">${verifyLink}</a></p>
             <p>This link expires in 24 hours. If you didn't ask for an account, ignore this email: nothing is activated until you use the link.</p>`,
    });
    return true;
  } catch (mailErr) {
    // Log the provider error only (no address, no link/token).
    console.error('[verification-email] delivery failed:', mailErr.message);
    // The link was never delivered, so retire it; otherwise the 60-second resend
    // throttle would silently swallow the parent's immediate "resend" click.
    await pool.query(
      `UPDATE email_verification_tokens SET used_at = NOW()
       WHERE user_id = $1 AND token_hash = $2`,
      [userId, hashToken(rawToken)]
    ).catch(() => {});
    return false;
  }
}

const EMAIL_DELAYED_MSG =
  'Your registration was received, but we could not send the verification email right now. ' +
  'Please use "Resend verification email" in a few minutes.';

// One response for "new", "already pending" and "address not eligible for parent
// registration", so the endpoint does not reveal what kind of account (if any)
// exists for an address. (An ACTIVE account is reported as 409, as before, so
// parents who already registered are told to sign in.)
const ACCEPTED_MSG =
  'Registration received. Please check your email: use the link we sent to verify your address and choose your password.';
const accepted = (res, emailSent = true) =>
  res.status(201).json({ message: emailSent ? ACCEPTED_MSG : EMAIL_DELAYED_MSG, emailSent });

// POST /api/auth/register-parent
// Self-registration for the admissions portal. The registrant does NOT choose a
// password here: anyone could type someone else's address. The account is created
// inactive with an unusable credential, and the password is set only by whoever
// controls the mailbox, via POST /complete-registration. Retrying never changes
// credentials, profile data or role of any existing row.
router.post('/register-parent', [
  body('first_name').trim().notEmpty().withMessage('First name is required.').isLength({ max: 100 }).withMessage('First name is too long.'),
  body('last_name').trim().notEmpty().withMessage('Last name is required.').isLength({ max: 100 }).withMessage('Last name is too long.'),
  body('email').trim().isEmail().withMessage('Enter a valid email address.').isLength({ max: 100 }).withMessage('Email address is too long.').normalizeEmail({ gmail_remove_dots: false }),
  body('phone').optional({ checkFalsy: true }).trim().isLength({ max: 20 }).withMessage('Phone number must be 20 characters or fewer.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFailure(res, errors);

  // Any `password` in the body is deliberately ignored.
  const { first_name, last_name, email, phone } = req.body;

  let client;
  try {
    const existing = await pool.query(
      'SELECT id, is_active FROM users WHERE LOWER(email) = LOWER($1)', [email]
    );
    if (existing.rows.length) {
      if (existing.rows[0].is_active) {
        const userId = existing.rows[0].id;
        // If this active account has no parent profile yet (e.g. a staff member
        // whose child is enrolled), create one silently so they can access the
        // parent portal with their existing credentials. Never modifies the user
        // row or any credential — only adds a parents record.
        const hasParent = await pool.query(
          'SELECT 1 FROM parents WHERE user_id = $1 OR LOWER(email) = LOWER($2) LIMIT 1',
          [userId, email]
        );
        if (!hasParent.rows.length) {
          const schoolId = await getDefaultSchoolId();
          if (schoolId) {
            await pool.query(
              `INSERT INTO parents (school_id, user_id, first_name, last_name, phone, email)
               VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
              [schoolId, userId, first_name, last_name, phone || null, email]
            ).catch(e => console.error('[register-parent:staff-link] insert failed:', e.message));
            const loginUrl = (process.env.ADMISSIONS_URL || 'http://localhost:5175') + '/login';
            sendMail({
              to: email,
              subject: 'Parent portal access – Pebbles College',
              text: `Your Pebbles College account now has parent portal access.\n\nSign in at: ${loginUrl}\n\nIf you did not request this, contact the school office.`,
              html: `<p>Your Pebbles College account now has <strong>parent portal access</strong>.</p><p><a href="${loginUrl}">Sign in to the parent portal</a></p><p>If you did not request this, contact the school office.</p>`,
            }).catch(e => console.error('[register-parent:staff-link] mail failed:', e.message));
          }
        }
        return res.status(409).json({
          error: 'An account already exists with this email address.',
          code: 'EMAIL_EXISTS',
        });
      }
      // Inactive account. Only a genuine pending PARENT registration may use the
      // retry flow; anything else (staff, admin, student, deactivated parent...) is
      // left completely untouched and gets the same neutral response.
      const pending = await findPendingParent(email);
      if (!pending) return accepted(res);

      const recent = await pool.query(
        `SELECT 1 FROM email_verification_tokens
         WHERE user_id = $1 AND used_at IS NULL AND created_at > NOW() - INTERVAL '60 seconds'`,
        [pending.id]
      );
      if (recent.rows.length) return accepted(res);
      return accepted(res, await issueAndSendVerification(pending.id, email));
    }

    const schoolId = await getDefaultSchoolId();
    if (!schoolId) {
      console.error('[register-parent] no school row configured');
      return res.status(503).json({ error: 'Registration is temporarily unavailable. Please try again later.' });
    }

    client = await pool.connect();
    let userId;
    try {
      await client.query('BEGIN');
      const userRes = await client.query(
        `INSERT INTO users (school_id, email, password_hash, role, is_active, first_name, last_name)
         VALUES ($1,$2,$3,'parent',false,$4,$5) RETURNING id`,
        [schoolId, email, PENDING_PARENT_HASH, first_name, last_name]
      );
      userId = userRes.rows[0].id;
      await client.query(
        `INSERT INTO parents (school_id, user_id, first_name, last_name, phone, email)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [schoolId, userId, first_name, last_name, phone || null, email]
      );
      await client.query('COMMIT');
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => {});
      throw txErr;
    }

    // Account row is committed. Mail problems must not look like a failed signup.
    let sent = false;
    try {
      sent = await issueAndSendVerification(userId, email, { welcome: true });
    } catch (tokenErr) {
      console.error('[register-parent] could not issue verification token:', tokenErr.message);
    }
    return accepted(res, sent);
  } catch (err) {
    if (err.code === '23505') {
      // Concurrent double-submit: the other request created the (pending) row.
      return accepted(res);
    }
    console.error('[register-parent]', err.message);
    return res.status(500).json({ error: 'We could not create your account right now. Please try again shortly.' });
  } finally {
    if (client) client.release();
  }
});

// GET /api/auth/check-verification-token?token=xxx — validate without consuming,
// so the portal can show an expired/used link before asking for a password.
router.get('/check-verification-token', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!token || token.length > 200) return res.status(400).json({ valid: false, error: 'Verification link is invalid.' });
  try {
    const r = await pool.query(
      `SELECT t.user_id FROM email_verification_tokens t
       WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > NOW()`,
      [hashToken(token)]
    );
    if (!r.rows[0]) return res.status(400).json({ valid: false, error: 'Verification link is invalid or has expired.' });
    res.json({ valid: true });
  } catch (err) {
    console.error('[check-verification-token]', err.message);
    res.status(500).json({ valid: false, error: 'Server error' });
  }
});

// POST /api/auth/complete-registration
// Consumes the emailed single-use token AND sets the permanent password in one
// transaction. Possession of the token proves control of the mailbox; the
// password therefore comes from the mailbox owner, never from whoever submitted
// the registration form. Activates ONLY a pending parent registration.
router.post('/complete-registration', [
  body('token').isString().notEmpty().isLength({ max: 200 }).withMessage('Verification link is invalid.'),
  body('password').isString().withMessage('Password is required.')
    .isLength({ min: 8 }).withMessage('Password must be at least 8 characters.')
    .isLength({ max: 72 }).withMessage('Password must be 72 characters or fewer.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFailure(res, errors);

  const { token, password } = req.body;
  const INVALID = 'Verification link is invalid.';
  let client;
  try {
    const passwordHash = await bcrypt.hash(password, 10);
    client = await pool.connect();
    await client.query('BEGIN');

    const tokenRes = await client.query(
      `SELECT t.id, t.user_id, t.expires_at, t.used_at, t.attempt_count
       FROM email_verification_tokens t
       WHERE t.token_hash = $1
       FOR UPDATE`,
      [hashToken(token)]
    );
    const rec = tokenRes.rows[0];
    const fail = async (msg) => { await client.query('ROLLBACK'); return res.status(400).json({ error: msg }); };

    if (!rec) return fail(INVALID);
    if (rec.used_at) return fail('This verification link has already been used.');
    if (new Date(rec.expires_at) < new Date()) return fail('Verification link has expired. Please request a new one.');
    if (rec.attempt_count >= MAX_VERIFY_ATTEMPTS) return fail('Too many verification attempts. Please request a new link.');

    // Activate only a pending parent registration; the WHERE clause is the guard,
    // so a token pointing at any other kind of account changes nothing.
    const userRes = await client.query(
      `UPDATE users SET password_hash = $1, is_active = true
       WHERE id = $2 AND role = 'parent' AND is_active = false AND password_hash = $3
         AND EXISTS (SELECT 1 FROM parents p WHERE p.user_id = users.id)
       RETURNING id, email, role, school_id, first_name, last_name`,
      [passwordHash, rec.user_id, PENDING_PARENT_HASH]
    );
    if (!userRes.rows[0]) {
      await client.query(
        'UPDATE email_verification_tokens SET attempt_count = attempt_count + 1 WHERE id = $1', [rec.id]);
      await client.query('COMMIT');
      return res.status(400).json({ error: INVALID });
    }
    const user = userRes.rows[0];

    // Single use: retire this token and any sibling tokens.
    await client.query(
      `UPDATE email_verification_tokens SET used_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL`, [user.id]);
    await client.query('COMMIT');

    const jwtToken = jwt.sign(
      { id: user.id, role: user.role, school_id: user.school_id },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    const csrfToken = setAuthCookies(res, jwtToken);
    res.json({
      message: 'Email verified and password set.',
      user: { id: user.id, email: user.email, role: user.role, school_id: user.school_id, first_name: user.first_name, last_name: user.last_name },
      csrfToken,
      token: jwtToken,
    });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('[complete-registration]', err.message);
    res.status(500).json({ error: 'We could not complete your registration right now. Please try again shortly.' });
  } finally {
    if (client) client.release();
  }
});

// POST /api/auth/resend-verification
// Rate-limited: at most one resend per 60 seconds per email.
router.post('/resend-verification', [
  body('email').isEmail().normalizeEmail({ gmail_remove_dots: false }),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { email } = req.body;
  // Always return a generic message to prevent account enumeration. A 200 response
  // does not prove that a message was sent: the address may not belong to a
  // pending parent account, the resend may be rate-limited, or the provider may
  // reject delivery.
  const genericMsg = { message: 'If your account is pending verification, a verification link may be sent. Check your inbox and spam folder.' };

  try {
    const user = await findPendingParent(email);
    if (!user) {
      console.info('[resend-verification] no eligible pending parent registration; no email attempted');
      return res.json(genericMsg);
    }

    // Rate limit: reject if a valid token was created in the last 60 seconds
    const recentRes = await pool.query(
      `SELECT id FROM email_verification_tokens
       WHERE user_id = $1 AND used_at IS NULL AND created_at > NOW() - INTERVAL '60 seconds'`,
      [user.id]
    );
    if (recentRes.rows.length) {
      console.info('[resend-verification] a valid verification link is already within the resend cooldown');
      return res.json(genericMsg);
    }

    const sent = await issueAndSendVerification(user.id, email);
    if (!sent) console.warn('[resend-verification] verification email was not accepted by the mail provider');
    res.json(genericMsg);
  } catch (err) {
    console.error('[resend-verification]', err);
    res.json(genericMsg); // never leak errors
  }
});

// GET /api/auth/me
router.get('/me', authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.*, s.name as school_name,
         COALESCE(r.base_portal, u.role) AS base_portal,
         r.label AS role_label,
         st.id AS student_id, st.student_number,
         lc.class_id, lc.class_name,
         p.id AS parent_id,
         p.first_name AS p_first_name,
         p.last_name AS p_last_name
       FROM users u
       LEFT JOIN schools s ON u.school_id = s.id
       LEFT JOIN roles r ON r.school_id = u.school_id AND r.slug = u.role
       LEFT JOIN students st ON st.user_id = u.id
       LEFT JOIN LATERAL (
         SELECT e.class_id, c.name AS class_name
         FROM enrollments e JOIN classes c ON c.id = e.class_id
         WHERE e.student_id = st.id AND e.status = 'active'
         ORDER BY e.enrollment_date DESC LIMIT 1
       ) lc ON st.id IS NOT NULL
       LEFT JOIN parents p ON p.user_id = u.id
       WHERE u.id = $1`, [req.user.id]
    );
    const { password_hash, p_first_name, p_last_name, ...safeUser } = result.rows[0] || {};
    if (!safeUser.first_name && p_first_name) safeUser.first_name = p_first_name;
    if (!safeUser.last_name && p_last_name) safeUser.last_name = p_last_name;

    // /me preserves the portal scope embedded in the JWT. The database role
    // stays unchanged; only this session is represented as a parent.
    if (req.user.portal === 'parent') {
      safeUser.account_role = safeUser.role;
      safeUser.role = 'parent';
      safeUser.role_label = 'Parent / Guardian';
      safeUser.base_portal = 'parent';
      safeUser.parent_access = true;
      safeUser.portal = 'parent';
    } else {
      safeUser.parent_access = !!req.user.parent_access;
    }

    // The frontend can't read the csrfToken cookie via document.cookie once
    // frontend and backend are on different domains (cookies are scoped to
    // the origin that set them, not readable cross-origin by JS) — so it's
    // handed back here in the body instead, on every app-boot /me call, and
    // kept in memory client-side to attach as the X-CSRF-Token header.
    res.json({ ...safeUser, csrfToken: req.cookies?.csrfToken });
  } catch (err) {
    console.error('[auth/me]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/auth/change-password
router.post('/change-password', authenticate, [
  body('current_password').notEmpty(),
  body('new_password').isLength({ min: 8 })
], async (req, res) => {
  const { current_password, new_password } = req.body;
  try {
    const result = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    const valid = await bcrypt.compare(current_password, result.rows[0].password_hash);
    if (!valid) return res.status(400).json({ error: 'Current password incorrect' });

    const hash = await bcrypt.hash(new_password, 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id]);
    res.json({ message: 'Password updated' });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
