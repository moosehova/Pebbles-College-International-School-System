const router = require('express').Router();
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);

// Helper: resolve parent_id for the authenticated parent user
async function resolveParentId(userId, schoolId) {
  let row = (await pool.query(
    'SELECT id FROM parents WHERE user_id=$1 AND school_id=$2',
    [userId, schoolId]
  )).rows[0];
  if (!row) {
    const uRow = (await pool.query('SELECT email FROM users WHERE id=$1', [userId])).rows[0];
    if (uRow) {
      row = (await pool.query(
        'SELECT id FROM parents WHERE school_id=$1 AND LOWER(email)=LOWER($2)',
        [schoolId, uRow.email]
      )).rows[0];
      if (row) {
        pool.query('UPDATE parents SET user_id=$1 WHERE id=$2 AND (user_id IS NULL OR user_id!=$1)',
          [userId, row.id]).catch(() => {});
      }
    }
  }
  return row?.id || null;
}

// ── GET /api/portal/profile ───────────────────────────
router.get('/profile', async (req, res) => {
  try {
    const uRes = await pool.query(
      'SELECT id, email, first_name, last_name, role FROM users WHERE id=$1', [req.user.id]
    );
    const u = uRes.rows[0];
    if (!u) return res.status(404).json({ error: 'User not found' });

    let profile = { ...u };

    if (u.role === 'parent') {
      const parentId = await resolveParentId(req.user.id, req.user.school_id);
      if (parentId) {
        const pRes = await pool.query(
          'SELECT first_name, last_name, phone, email, address FROM parents WHERE id=$1', [parentId]
        );
        const p = pRes.rows[0];
        if (p) {
          profile.first_name = u.first_name || p.first_name;
          profile.last_name = u.last_name || p.last_name;
          profile.phone = p.phone;
          profile.address = p.address;
        }
      }
    }

    res.json(profile);
  } catch (err) {
    console.error('[portal/profile GET]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── PUT /api/portal/profile ───────────────────────────
router.put('/profile', [
  body('first_name').trim().notEmpty().withMessage('First name required'),
  body('last_name').trim().notEmpty().withMessage('Last name required'),
  body('phone').optional().trim(),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { first_name, last_name, phone } = req.body;
  try {
    await pool.query(
      'UPDATE users SET first_name=$1, last_name=$2 WHERE id=$3',
      [first_name, last_name, req.user.id]
    );

    if (req.user.role === 'parent') {
      const parentId = await resolveParentId(req.user.id, req.user.school_id);
      if (parentId) {
        await pool.query(
          'UPDATE parents SET first_name=$1, last_name=$2, phone=$3 WHERE id=$4',
          [first_name, last_name, phone || null, parentId]
        );
      }
    }

    res.json({ message: 'Profile updated' });
  } catch (err) {
    console.error('[portal/profile PUT]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /api/portal/messages ──────────────────────────
// Returns all messages sent by this user + all messages sent to this user
router.get('/messages', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT m.*,
         su.first_name AS from_first, su.last_name AS from_last, su.role AS from_role,
         tu.first_name AS to_first, tu.last_name AS to_last
       FROM messages m
       LEFT JOIN users su ON su.id = m.from_user_id
       LEFT JOIN users tu ON tu.id = m.to_user_id
       WHERE m.school_id = $1
         AND (m.from_user_id = $2 OR m.to_user_id = $2)
         AND m.admission_id IS NULL
       ORDER BY m.created_at DESC
       LIMIT 100`,
      [req.user.school_id, req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[portal/messages GET]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── POST /api/portal/messages ─────────────────────────
// Parent sends a message to the school (to_user_id = null)
router.post('/messages', [
  body('subject').trim().notEmpty().withMessage('Subject required'),
  body('body').trim().notEmpty().withMessage('Message body required'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { subject, body: msgBody } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO messages (school_id, from_user_id, to_user_id, subject, body)
       VALUES ($1, $2, NULL, $3, $4) RETURNING *`,
      [req.user.school_id, req.user.id, subject, msgBody]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[portal/messages POST]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── PATCH /api/portal/messages/:id/read ──────────────
router.patch('/messages/:id/read', async (req, res) => {
  try {
    await pool.query(
      'UPDATE messages SET is_read=true WHERE id=$1 AND to_user_id=$2 AND admission_id IS NULL',
      [req.params.id, req.user.id]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /api/portal/messages/school-inbox ────────────
// Admin/finance/super_admin sees all parent→school messages
router.get('/messages/school-inbox', async (req, res) => {
  const allowed = ['admin', 'super_admin', 'finance', 'admin_officer'];
  if (!allowed.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
  try {
    const result = await pool.query(
      `SELECT m.*,
         su.first_name AS from_first, su.last_name AS from_last, su.role AS from_role,
         su.email AS from_email
       FROM messages m
       LEFT JOIN users su ON su.id = m.from_user_id
       WHERE m.school_id = $1
         AND m.to_user_id IS NULL
         AND m.admission_id IS NULL
       ORDER BY m.created_at DESC
       LIMIT 200`,
      [req.user.school_id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[portal/school-inbox GET]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /api/portal/messages/:id/thread ──────────────
// Full thread: original parent message + all school replies to that parent
router.get('/messages/:id/thread', async (req, res) => {
  const allowed = ['admin', 'super_admin', 'finance', 'admin_officer'];
  if (!allowed.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
  try {
    // Get original message
    const orig = await pool.query(
      `SELECT m.*, su.first_name AS from_first, su.last_name AS from_last, su.role AS from_role
       FROM messages m LEFT JOIN users su ON su.id = m.from_user_id
       WHERE m.id = $1 AND m.school_id = $2 AND m.admission_id IS NULL`,
      [req.params.id, req.user.school_id]
    );
    if (!orig.rows.length) return res.status(404).json({ error: 'Not found' });
    const parent_user_id = orig.rows[0].from_user_id;

    // Get replies: school → parent for this subject/sender
    const replies = await pool.query(
      `SELECT m.*, su.first_name AS from_first, su.last_name AS from_last, su.role AS from_role
       FROM messages m LEFT JOIN users su ON su.id = m.from_user_id
       WHERE m.school_id = $1
         AND m.to_user_id = $2
         AND m.subject = $3
         AND m.admission_id IS NULL
       ORDER BY m.created_at ASC`,
      [req.user.school_id, parent_user_id, orig.rows[0].subject]
    );

    // Mark original as read
    await pool.query(
      'UPDATE messages SET is_read=true WHERE id=$1',
      [req.params.id]
    );

    res.json({ original: orig.rows[0], replies: replies.rows });
  } catch (err) {
    console.error('[portal/messages/:id/thread GET]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── POST /api/portal/messages/:id/reply ──────────────
// Admin replies to a parent message
router.post('/messages/:id/reply', [
  body('body').trim().notEmpty().withMessage('Reply body required'),
], async (req, res) => {
  const allowed = ['admin', 'super_admin', 'finance', 'admin_officer'];
  if (!allowed.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    const orig = await pool.query(
      'SELECT * FROM messages WHERE id=$1 AND school_id=$2 AND admission_id IS NULL',
      [req.params.id, req.user.school_id]
    );
    if (!orig.rows.length) return res.status(404).json({ error: 'Not found' });
    const { from_user_id, subject } = orig.rows[0];

    const result = await pool.query(
      `INSERT INTO messages (school_id, from_user_id, to_user_id, subject, body)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.user.school_id, req.user.id, from_user_id, `Re: ${subject}`, req.body.body]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[portal/messages/:id/reply POST]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
