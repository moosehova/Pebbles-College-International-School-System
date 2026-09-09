const router = require('express').Router();
const pool = require('../config/database');
const { authenticate } = require('../middleware/auth');

const STAFF_ROLES = ['admin', 'super_admin', 'finance', 'teacher', 'admin_officer', 'librarian'];

router.use(authenticate);

// Middleware: only staff roles may use chat
router.use((req, res, next) => {
  if (!STAFF_ROLES.includes(req.user.role)) {
    return res.status(403).json({ error: 'Chat is for staff only' });
  }
  next();
});

// GET /api/chat/contacts — all staff members except self
router.get('/contacts', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id,
              COALESCE(u.first_name, st.first_name) AS first_name,
              COALESCE(u.last_name,  st.last_name)  AS last_name,
              u.email, u.role
       FROM users u
       LEFT JOIN staff st ON st.user_id = u.id
       WHERE u.school_id = $1 AND u.id != $2 AND u.role = ANY($3) AND u.is_active = true
       ORDER BY u.role, COALESCE(u.first_name, st.first_name)`,
      [req.user.school_id, req.user.id, STAFF_ROLES]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[chat/contacts]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/chat/conversations — list of recent conversations with last message + unread count
router.get('/conversations', async (req, res) => {
  try {
    const me = req.user.id;
    const result = await pool.query(
      `SELECT other_id,
              MAX(created_at) AS last_at,
              (SELECT body FROM staff_chat_messages m2
               WHERE m2.school_id = $2
                 AND ((m2.from_user_id = $1 AND m2.to_user_id = other_id)
                   OR (m2.from_user_id = other_id AND m2.to_user_id = $1))
               ORDER BY m2.created_at DESC LIMIT 1) AS last_body,
              (SELECT COUNT(*) FROM staff_chat_messages m3
               WHERE m3.school_id = $2 AND m3.to_user_id = $1
                 AND m3.from_user_id = other_id AND m3.is_read = false) AS unread
       FROM (
         SELECT CASE WHEN from_user_id = $1 THEN to_user_id ELSE from_user_id END AS other_id,
                created_at
         FROM staff_chat_messages
         WHERE school_id = $2 AND (from_user_id = $1 OR to_user_id = $1)
       ) t
       GROUP BY other_id
       ORDER BY last_at DESC
       LIMIT 50`,
      [me, req.user.school_id]
    );

    const ids = result.rows.map(r => r.other_id);
    if (!ids.length) return res.json([]);

    const users = await pool.query(
      `SELECT u.id,
              COALESCE(u.first_name, st.first_name) AS first_name,
              COALESCE(u.last_name,  st.last_name)  AS last_name,
              u.role
       FROM users u LEFT JOIN staff st ON st.user_id = u.id
       WHERE u.id = ANY($1)`,
      [ids]
    );
    const uMap = Object.fromEntries(users.rows.map(u => [u.id, u]));

    res.json(result.rows.map(r => ({
      user: uMap[r.other_id],
      last_at: r.last_at,
      last_body: r.last_body,
      unread: parseInt(r.unread),
    })));
  } catch (err) {
    console.error('[chat/conversations]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/chat/messages?with=userId — thread between me and another user
router.get('/messages', async (req, res) => {
  const { with: otherId } = req.query;
  if (!otherId) return res.status(400).json({ error: 'with param required' });
  try {
    const result = await pool.query(
      `SELECT id, from_user_id, to_user_id, body, is_read, created_at
       FROM staff_chat_messages
       WHERE school_id = $1
         AND ((from_user_id = $2 AND to_user_id = $3)
           OR (from_user_id = $3 AND to_user_id = $2))
       ORDER BY created_at ASC
       LIMIT 200`,
      [req.user.school_id, req.user.id, otherId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[chat/messages GET]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/chat/messages — send a message
router.post('/messages', async (req, res) => {
  const { to_user_id, body } = req.body;
  if (!to_user_id || !body?.trim()) {
    return res.status(400).json({ error: 'to_user_id and body required' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO staff_chat_messages (school_id, from_user_id, to_user_id, body)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.user.school_id, req.user.id, to_user_id, body.trim()]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[chat/messages POST]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PATCH /api/chat/read?with=userId — mark incoming messages from that user as read
router.patch('/read', async (req, res) => {
  const { with: otherId } = req.query;
  if (!otherId) return res.status(400).json({ error: 'with param required' });
  try {
    await pool.query(
      `UPDATE staff_chat_messages SET is_read = true
       WHERE school_id = $1 AND to_user_id = $2 AND from_user_id = $3 AND is_read = false`,
      [req.user.school_id, req.user.id, otherId]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/chat/unread — total unread count for the badge
router.get('/unread', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT COUNT(*) AS count FROM staff_chat_messages
       WHERE school_id = $1 AND to_user_id = $2 AND is_read = false`,
      [req.user.school_id, req.user.id]
    );
    res.json({ count: parseInt(result.rows[0].count) });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
