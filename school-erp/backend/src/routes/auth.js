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
  body('password').notEmpty()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { email, password } = req.body;
  try {
    const result = await pool.query(
      `SELECT u.*, s.name as school_name,
         COALESCE(r.base_portal, u.role) AS base_portal,
         r.label AS role_label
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

    await pool.query('UPDATE users SET last_login = NOW() WHERE id = $1', [user.id]);

    // Auto-heal: ensure the parent/student profile row's user_id matches
    // this login. Fixes stale user_id from deleted/recreated accounts so
    // children always appear without any manual admin step.
    if (user.role === 'parent') {
      await pool.query(
        `UPDATE parents SET user_id = $1
         WHERE school_id = $2 AND LOWER(email) = LOWER($3)
           AND (user_id IS NULL OR user_id != $1)`,
        [user.id, user.school_id, user.email]
      );
    }

    const token = jwt.sign(
      { id: user.id, role: user.role, school_id: user.school_id },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    const csrfToken = setAuthCookies(res, token);
    res.json({
      user: { id: user.id, email: user.email, role: user.role, role_label: user.role_label, base_portal: user.base_portal, school_id: user.school_id, school_name: user.school_name, first_name: user.first_name, last_name: user.last_name },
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

// POST /api/auth/register-parent
// Self-registration for the admissions portal. Creates user (inactive) + parents
// profile, then sends an email verification link.
router.post('/register-parent', [
  body('first_name').trim().notEmpty().withMessage('First name is required'),
  body('last_name').trim().notEmpty().withMessage('Last name is required'),
  body('email').isEmail().normalizeEmail({ gmail_remove_dots: false }),
  body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  body('phone').optional({ checkFalsy: true }).trim(),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { first_name, last_name, email, password, phone } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Check for existing account
    const existing = await client.query(
      'SELECT id, is_active FROM users WHERE LOWER(email) = LOWER($1)', [email]
    );
    if (existing.rows.length) {
      const acc = existing.rows[0];
      if (acc.is_active) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'An account already exists with this email address.' });
      }
      // Unverified account exists — resend verification
      await client.query('ROLLBACK');
      // Resend via the helper below (outside transaction)
      await resendVerification(acc.id, email);
      return res.json({ message: 'Your account is pending verification. We\'ve resent the verification email.' });
    }

    const schoolId = await getDefaultSchoolId();
    if (!schoolId) {
      await client.query('ROLLBACK');
      return res.status(500).json({ error: 'School not configured' });
    }

    const hash = await bcrypt.hash(password, 10);
    const userRes = await client.query(
      `INSERT INTO users (school_id, email, password_hash, role, is_active, first_name, last_name)
       VALUES ($1,$2,$3,'parent',false,$4,$5) RETURNING id`,
      [schoolId, email, hash, first_name, last_name]
    );
    const userId = userRes.rows[0].id;

    await client.query(
      `INSERT INTO parents (school_id, user_id, first_name, last_name, phone, email)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [schoolId, userId, first_name, last_name, phone || null, email]
    );

    const rawToken = crypto.randomBytes(32).toString('hex');
    await client.query(
      `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
       VALUES ($1,$2,$3)`,
      [userId, hashToken(rawToken), new Date(Date.now() + VERIFY_TOKEN_TTL_MS)]
    );

    await client.query('COMMIT');

    const verifyLink = buildVerifyLink(rawToken);
    await sendMail({
      to: email,
      subject: 'Verify your Pebbles College admissions account',
      text: `Welcome to Pebbles College International School!\n\nVerify your email address:\n${verifyLink}\n\nThis link expires in 24 hours.`,
      html: `<p>Welcome to <strong>Pebbles College International School</strong>!</p>
             <p>Please verify your email address to activate your admissions account:</p>
             <p><a href="${verifyLink}">${verifyLink}</a></p>
             <p>This link expires in 24 hours. If you didn't create an account, you can ignore this email.</p>`,
    });

    res.status(201).json({ message: 'Account created. Please check your email to verify your address.' });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') return res.status(409).json({ error: 'An account already exists with this email address.' });
    console.error('[register-parent]', err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

async function resendVerification(userId, email) {
  // Invalidate all unused tokens for this user
  await pool.query(
    `UPDATE email_verification_tokens SET used_at = NOW()
     WHERE user_id = $1 AND used_at IS NULL`,
    [userId]
  );
  const rawToken = crypto.randomBytes(32).toString('hex');
  await pool.query(
    `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
     VALUES ($1,$2,$3)`,
    [userId, hashToken(rawToken), new Date(Date.now() + VERIFY_TOKEN_TTL_MS)]
  );
  const verifyLink = buildVerifyLink(rawToken);
  await sendMail({
    to: email,
    subject: 'Verify your Pebbles College admissions account',
    text: `Verify your email address: ${verifyLink}\n\nThis link expires in 24 hours.`,
    html: `<p>Please verify your email address:</p><p><a href="${verifyLink}">${verifyLink}</a></p><p>This link expires in 24 hours.</p>`,
  });
}

// POST /api/auth/verify-email
// Consumes a verification token and activates the account, then issues a session.
router.post('/verify-email', [body('token').notEmpty()], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { token } = req.body;
    const tokenHash = hashToken(token);

    const tokenRes = await client.query(
      `SELECT t.id, t.user_id, t.expires_at, t.used_at, t.attempt_count
       FROM email_verification_tokens t
       WHERE t.token_hash = $1
       FOR UPDATE`,
      [tokenHash]
    );
    const rec = tokenRes.rows[0];

    if (!rec) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Verification link is invalid.' });
    }
    if (rec.used_at) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This verification link has already been used.' });
    }
    if (new Date(rec.expires_at) < new Date()) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Verification link has expired. Please request a new one.' });
    }
    if (rec.attempt_count >= MAX_VERIFY_ATTEMPTS) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Too many verification attempts. Please request a new link.' });
    }

    // Mark token used and activate user
    await client.query(
      'UPDATE email_verification_tokens SET used_at = NOW(), attempt_count = attempt_count + 1 WHERE id = $1',
      [rec.id]
    );
    const userRes = await client.query(
      `UPDATE users SET is_active = true WHERE id = $1
       RETURNING id, email, role, school_id, first_name, last_name`,
      [rec.user_id]
    );
    const user = userRes.rows[0];

    await client.query('COMMIT');

    // Auto-login: issue a session
    const jwtToken = jwt.sign(
      { id: user.id, role: user.role, school_id: user.school_id },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    const csrfToken = setAuthCookies(res, jwtToken);
    res.json({
      message: 'Email verified successfully.',
      user: { id: user.id, email: user.email, role: user.role, school_id: user.school_id, first_name: user.first_name, last_name: user.last_name },
      csrfToken,
      token: jwtToken,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[verify-email]', err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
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
  // Always return a generic message to prevent account enumeration
  const genericMsg = { message: 'If your account is pending verification, a new link has been sent.' };

  try {
    const userRes = await pool.query(
      `SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND is_active = false AND role = 'parent'`,
      [email]
    );
    const user = userRes.rows[0];
    if (!user) return res.json(genericMsg);

    // Rate limit: reject if a valid token was created in the last 60 seconds
    const recentRes = await pool.query(
      `SELECT id FROM email_verification_tokens
       WHERE user_id = $1 AND used_at IS NULL AND created_at > NOW() - INTERVAL '60 seconds'`,
      [user.id]
    );
    if (recentRes.rows.length) return res.json(genericMsg);

    await resendVerification(user.id, email);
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
