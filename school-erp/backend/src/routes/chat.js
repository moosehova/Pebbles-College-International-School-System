const router = require('express').Router();
const pool = require('../config/database');
const { authenticate } = require('../middleware/auth');
const multer = require('multer');
const { saveUploadedFile } = require('../utils/storage');

const STAFF_ROLES = ['admin', 'super_admin', 'finance', 'teacher', 'admin_officer', 'librarian'];
const CHAT_ROLES  = [...STAFF_ROLES, 'parent'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg','image/png','image/webp','image/gif','application/pdf'].includes(file.mimetype);
    cb(null, ok);
  },
});

router.use(authenticate);

router.use((req, res, next) => {
  if (!CHAT_ROLES.includes(req.user.role)) {
    return res.status(403).json({ error: 'Chat is not available for your role' });
  }
  next();
});

// ── FILE UPLOAD ───────────────────────────────────────────────────────────

// POST /api/chat/upload
router.post('/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file or invalid type' });
  try {
    const url = await saveUploadedFile(req.file, 'chat');
    res.json({ url, name: req.file.originalname, type: req.file.mimetype });
  } catch (err) {
    console.error('[chat/upload]', err);
    res.status(500).json({ error: 'Upload failed' });
  }
});

// ── REACTIONS ─────────────────────────────────────────────────────────────

// POST /api/chat/reactions — toggle emoji on a message
router.post('/reactions', async (req, res) => {
  const { message_id, message_type, emoji } = req.body;
  if (!message_id || !['dm','group'].includes(message_type) || !emoji) {
    return res.status(400).json({ error: 'message_id, message_type (dm|group), emoji required' });
  }
  try {
    const existing = await pool.query(
      'SELECT 1 FROM chat_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3',
      [message_id, req.user.id, emoji]
    );
    if (existing.rows.length) {
      await pool.query(
        'DELETE FROM chat_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3',
        [message_id, req.user.id, emoji]
      );
      res.json({ toggled: 'off' });
    } else {
      await pool.query(
        `INSERT INTO chat_reactions (message_id, message_type, user_id, emoji)
         VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [message_id, message_type, req.user.id, emoji]
      );
      res.json({ toggled: 'on' });
    }
  } catch (err) {
    console.error('[chat/reactions]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GROUP CHAT ────────────────────────────────────────────────────────────

// GET /api/chat/groups
router.get('/groups', async (req, res) => {
  try {
    const isStaff = STAFF_ROLES.includes(req.user.role);
    const access = isStaff ? ['staff', 'staff_parents'] : ['staff_parents'];
    const result = await pool.query(
      `SELECT g.id, g.name, g.description, g.access,
              (SELECT body FROM chat_group_messages gm WHERE gm.group_id = g.id ORDER BY gm.created_at DESC LIMIT 1) AS last_body,
              (SELECT created_at FROM chat_group_messages gm WHERE gm.group_id = g.id ORDER BY gm.created_at DESC LIMIT 1) AS last_at,
              (SELECT COUNT(*) FROM chat_group_messages gm
               WHERE gm.group_id = g.id
                 AND gm.created_at > COALESCE(
                   (SELECT last_read_at FROM chat_group_reads gr WHERE gr.group_id = g.id AND gr.user_id = $1),
                   '1970-01-01'
                 )) AS unread
       FROM chat_groups g
       WHERE g.school_id = $2 AND g.access = ANY($3)
       ORDER BY g.name`,
      [req.user.id, req.user.school_id, access]
    );
    res.json(result.rows.map(r => ({ ...r, unread: parseInt(r.unread) })));
  } catch (err) {
    console.error('[chat/groups GET]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/chat/groups/:id/messages
router.get('/groups/:id/messages', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT gm.id, gm.from_user_id, gm.body, gm.created_at,
              gm.reply_to_id, gm.attachment_url, gm.attachment_name,
              COALESCE(u.first_name, st.first_name) AS first_name,
              COALESCE(u.last_name,  st.last_name)  AS last_name,
              u.role,
              rm.body AS reply_body,
              COALESCE(ru.first_name, rst.first_name) AS reply_first_name,
              COALESCE(ru.last_name,  rst.last_name)  AS reply_last_name,
              COALESCE(
                (SELECT json_agg(json_build_object('emoji', cr.emoji, 'user_id', cr.user_id))
                 FROM chat_reactions cr WHERE cr.message_id = gm.id AND cr.message_type = 'group'),
                '[]'::json
              ) AS reactions
       FROM chat_group_messages gm
       JOIN users u ON u.id = gm.from_user_id
       LEFT JOIN staff st ON st.user_id = u.id
       LEFT JOIN chat_group_messages rm ON rm.id = gm.reply_to_id
       LEFT JOIN users ru ON ru.id = rm.from_user_id
       LEFT JOIN staff rst ON rst.user_id = ru.id
       JOIN chat_groups g ON g.id = gm.group_id
       WHERE gm.group_id = $1 AND g.school_id = $2
       ORDER BY gm.created_at ASC LIMIT 200`,
      [req.params.id, req.user.school_id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[chat/groups messages GET]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/chat/groups/:id/messages
router.post('/groups/:id/messages', async (req, res) => {
  const { body, reply_to_id, attachment_url, attachment_name } = req.body;
  if (!body?.trim() && !attachment_url) return res.status(400).json({ error: 'body or attachment required' });
  try {
    const isStaff = STAFF_ROLES.includes(req.user.role);
    const access = isStaff ? ['staff', 'staff_parents'] : ['staff_parents'];
    const gRes = await pool.query(
      'SELECT id FROM chat_groups WHERE id = $1 AND school_id = $2 AND access = ANY($3)',
      [req.params.id, req.user.school_id, access]
    );
    if (!gRes.rows[0]) return res.status(403).json({ error: 'Group not found or access denied' });

    const result = await pool.query(
      `INSERT INTO chat_group_messages (group_id, from_user_id, body, reply_to_id, attachment_url, attachment_name)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.params.id, req.user.id, body?.trim() || null, reply_to_id || null, attachment_url || null, attachment_name || null]
    );
    await pool.query(
      `INSERT INTO chat_group_reads (group_id, user_id, last_read_at) VALUES ($1,$2,NOW())
       ON CONFLICT (group_id, user_id) DO UPDATE SET last_read_at = NOW()`,
      [req.params.id, req.user.id]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[chat/groups messages POST]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PATCH /api/chat/groups/:id/read
router.patch('/groups/:id/read', async (req, res) => {
  try {
    await pool.query(
      `INSERT INTO chat_group_reads (group_id, user_id, last_read_at) VALUES ($1,$2,NOW())
       ON CONFLICT (group_id, user_id) DO UPDATE SET last_read_at = NOW()`,
      [req.params.id, req.user.id]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// ── DIRECT MESSAGES ───────────────────────────────────────────────────────

// GET /api/chat/contacts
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

// GET /api/chat/conversations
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

// GET /api/chat/messages?with=userId
router.get('/messages', async (req, res) => {
  const { with: otherId } = req.query;
  if (!otherId) return res.status(400).json({ error: 'with param required' });
  try {
    const result = await pool.query(
      `SELECT m.id, m.from_user_id, m.to_user_id, m.body, m.is_read, m.created_at,
              m.reply_to_id, m.attachment_url, m.attachment_name,
              rm.body AS reply_body,
              ru.first_name AS reply_first_name,
              ru.last_name  AS reply_last_name,
              COALESCE(
                (SELECT json_agg(json_build_object('emoji', cr.emoji, 'user_id', cr.user_id))
                 FROM chat_reactions cr WHERE cr.message_id = m.id AND cr.message_type = 'dm'),
                '[]'::json
              ) AS reactions
       FROM staff_chat_messages m
       LEFT JOIN staff_chat_messages rm ON rm.id = m.reply_to_id
       LEFT JOIN users ru ON ru.id = rm.from_user_id
       WHERE m.school_id = $1
         AND ((m.from_user_id = $2 AND m.to_user_id = $3)
           OR (m.from_user_id = $3 AND m.to_user_id = $2))
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.school_id, req.user.id, otherId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[chat/messages GET]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/chat/messages
router.post('/messages', async (req, res) => {
  const { to_user_id, body, reply_to_id, attachment_url, attachment_name } = req.body;
  if (!to_user_id || (!body?.trim() && !attachment_url)) {
    return res.status(400).json({ error: 'to_user_id and body or attachment required' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO staff_chat_messages (school_id, from_user_id, to_user_id, body, reply_to_id, attachment_url, attachment_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user.school_id, req.user.id, to_user_id, body?.trim() || null, reply_to_id || null, attachment_url || null, attachment_name || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[chat/messages POST]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PATCH /api/chat/read?with=userId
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

// GET /api/chat/unread
router.get('/unread', async (req, res) => {
  try {
    const isStaff = STAFF_ROLES.includes(req.user.role);
    const access = isStaff ? ['staff', 'staff_parents'] : ['staff_parents'];

    const [dmRes, groupRes] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS count FROM staff_chat_messages
         WHERE school_id = $1 AND to_user_id = $2 AND is_read = false`,
        [req.user.school_id, req.user.id]
      ),
      pool.query(
        `SELECT COALESCE(SUM(sub.unread),0) AS count FROM (
           SELECT (SELECT COUNT(*) FROM chat_group_messages gm
                   WHERE gm.group_id = g.id
                     AND gm.created_at > COALESCE(
                       (SELECT last_read_at FROM chat_group_reads gr WHERE gr.group_id = g.id AND gr.user_id = $1),
                       '1970-01-01'
                     )) AS unread
           FROM chat_groups g
           WHERE g.school_id = $2 AND g.access = ANY($3)
         ) sub`,
        [req.user.id, req.user.school_id, access]
      ),
    ]);
    const count = parseInt(dmRes.rows[0].count) + parseInt(groupRes.rows[0].count);
    res.json({ count });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
