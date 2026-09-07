const router = require('express').Router();
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');

// Legacy list — kept only for the admin-cannot-self-escalate guard below.
// Role validity is now checked against the school's roles table so custom roles work.
const PROTECTED_ROLES = ['super_admin', 'admin'];

router.use(authenticate, authorize('super_admin', 'admin'));

// GET /api/users — list all users for this school
router.get('/', async (req, res) => {
  try {
    const { role, search, page = 1, limit = 50 } = req.query;
    const offset = (page - 1) * limit;
    const params = [req.user.school_id];
    let where = 'WHERE u.school_id = $1';

    if (role) {
      params.push(role);
      where += ` AND u.role = $${params.length}`;
    }
    if (search) {
      params.push(`%${search}%`);
      const n = params.length;
      where += ` AND (u.email ILIKE $${n}
        OR COALESCE(u.first_name, p.first_name, s.first_name, st.first_name) ILIKE $${n}
        OR COALESCE(u.last_name,  p.last_name,  s.last_name,  st.last_name)  ILIKE $${n})`;
    }

    const total = await pool.query(
      `SELECT COUNT(*) FROM users u
       LEFT JOIN parents  p  ON p.user_id  = u.id
       LEFT JOIN students s  ON s.user_id  = u.id
       LEFT JOIN staff    st ON st.user_id = u.id
       ${where}`,
      params
    );
    params.push(limit, offset);
    const result = await pool.query(
      `SELECT u.id,
              COALESCE(u.first_name, p.first_name, s.first_name, st.first_name) AS first_name,
              COALESCE(u.last_name,  p.last_name,  s.last_name,  st.last_name)  AS last_name,
              u.email,
              COALESCE(u.phone, p.phone, s.phone, st.phone) AS phone,
              u.role, u.is_active, u.last_login, u.created_at
       FROM users u
       LEFT JOIN parents  p  ON p.user_id  = u.id
       LEFT JOIN students s  ON s.user_id  = u.id
       LEFT JOIN staff    st ON st.user_id = u.id
       ${where}
       ORDER BY u.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    res.json({ users: result.rows, total: parseInt(total.rows[0].count) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/users — create a new user
router.post('/', authorize('super_admin', 'admin'), async (req, res) => {
  const { email, password, role, first_name, last_name, phone } = req.body;
  if (!email || !password || !role) return res.status(400).json({ error: 'email, password, and role are required' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

  // Non-super_admins cannot create super_admin or admin accounts
  if (req.user.role === 'admin' && PROTECTED_ROLES.includes(role)) {
    return res.status(403).json({ error: 'Admins cannot create super_admin or admin accounts' });
  }

  try {
    const validRole = await pool.query('SELECT slug FROM roles WHERE school_id=$1 AND slug=$2', [req.user.school_id, role]);
    if (!validRole.rows[0]) return res.status(400).json({ error: 'Invalid role' });
    const password_hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (school_id, email, password_hash, role, first_name, last_name, phone)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, email, role, first_name, last_name, phone, is_active, created_at`,
      [req.user.school_id, email.toLowerCase().trim(), password_hash, role, first_name || null, last_name || null, phone || null]
    );
    logAudit(req, { action: 'create', entityType: 'user', entityId: result.rows[0].id, entityLabel: email, after: { role } });
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'An account with that email already exists' });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/users/:id — update user details
router.put('/:id', async (req, res) => {
  const { first_name, last_name, phone, role, email } = req.body;
  try {
    const existing = await pool.query('SELECT * FROM users WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id]);
    if (!existing.rows[0]) return res.status(404).json({ error: 'User not found' });

    if (role) {
      const validRole = await pool.query('SELECT slug FROM roles WHERE school_id=$1 AND slug=$2', [req.user.school_id, role]);
      if (!validRole.rows[0]) return res.status(400).json({ error: 'Invalid role' });
      if (req.user.role === 'admin' && PROTECTED_ROLES.includes(role)) {
        return res.status(403).json({ error: 'Admins cannot assign super_admin or admin role' });
      }
    }

    const result = await pool.query(
      `UPDATE users SET
        first_name = COALESCE($1, first_name),
        last_name  = COALESCE($2, last_name),
        phone      = COALESCE($3, phone),
        role       = COALESCE($4, role),
        email      = COALESCE($5, email)
       WHERE id=$6 AND school_id=$7
       RETURNING id, email, role, first_name, last_name, phone, is_active, created_at`,
      [first_name || null, last_name || null, phone || null, role || null, email?.toLowerCase().trim() || null, req.params.id, req.user.school_id]
    );
    logAudit(req, { action: 'update', entityType: 'user', entityId: req.params.id, entityLabel: result.rows[0].email, after: req.body });
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Email already in use' });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PATCH /api/users/:id/status — activate or deactivate
router.patch('/:id/status', async (req, res) => {
  const { is_active } = req.body;
  if (typeof is_active !== 'boolean') return res.status(400).json({ error: 'is_active must be a boolean' });
  try {
    // Prevent deactivating your own account
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot deactivate your own account' });

    const result = await pool.query(
      'UPDATE users SET is_active=$1 WHERE id=$2 AND school_id=$3 RETURNING id, email, is_active',
      [is_active, req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'User not found' });
    logAudit(req, { action: 'update', entityType: 'user', entityId: req.params.id, entityLabel: result.rows[0].email, after: { is_active } });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/users/:id/reset-password — set a new password
router.post('/:id/reset-password', async (req, res) => {
  const { password } = req.body;
  if (!password || password.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  try {
    const existing = await pool.query('SELECT id, email FROM users WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id]);
    if (!existing.rows[0]) return res.status(404).json({ error: 'User not found' });

    const password_hash = await bcrypt.hash(password, 10);
    await pool.query('UPDATE users SET password_hash=$1 WHERE id=$2', [password_hash, req.params.id]);
    logAudit(req, { action: 'update', entityType: 'user', entityId: req.params.id, entityLabel: existing.rows[0].email, after: { password: 'reset' } });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/users/:id — permanently delete (super_admin only)
router.delete('/:id', authorize('super_admin'), async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Remove FK references so the delete doesn't hit constraint violations.
    // The student/parent/staff record stays intact — only portal access is revoked.
    await client.query('UPDATE students SET user_id = NULL WHERE user_id = $1', [req.params.id]);
    await client.query('UPDATE parents  SET user_id = NULL WHERE user_id = $1', [req.params.id]);
    await client.query('UPDATE staff    SET user_id = NULL WHERE user_id = $1', [req.params.id]);
    const result = await client.query('DELETE FROM users WHERE id=$1 AND school_id=$2 RETURNING email', [req.params.id, req.user.school_id]);
    if (!result.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'User not found' }); }
    logAudit(req, { action: 'delete', entityType: 'user', entityId: req.params.id, entityLabel: result.rows[0].email });
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

module.exports = router;
