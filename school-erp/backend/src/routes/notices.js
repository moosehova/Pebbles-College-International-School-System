const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { sendMail } = require('../utils/mailer');
router.use(authenticate);

const AUDIENCE_ROLES = {
  students: ['student'],
  parents: ['parent'],
  staff: ['teacher'],
  admin: ['admin', 'super_admin'],
  all: ['admin', 'super_admin', 'teacher', 'parent', 'student'],
};

// Best-effort — a notice should still post even if email delivery fails.
async function notifyAudience(school_id, audience, notice) {
  try {
    const roles = AUDIENCE_ROLES[audience] || AUDIENCE_ROLES.all;
    const result = await pool.query(
      `SELECT email FROM users WHERE school_id=$1 AND is_active=true AND role = ANY($2::text[])`,
      [school_id, roles]
    );
    await Promise.allSettled(result.rows.map(u => sendMail({
      to: u.email,
      subject: `[${notice.priority.toUpperCase()}] ${notice.title}`,
      text: notice.body,
      html: `<p>${notice.body}</p>`,
    })));
  } catch (err) {
    console.error('notifyAudience failed:', err.message);
  }
}

router.get('/', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT n.*, u.email as posted_by_email FROM notices n LEFT JOIN users u ON u.id=n.posted_by
      WHERE n.school_id=$1 AND (n.expires_at IS NULL OR n.expires_at > NOW())
      ORDER BY n.created_at DESC LIMIT 50
    `, [req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/', authorize('admin','super_admin','teacher','admin_officer'), async (req, res) => {
  try {
    const { title, body, priority, audience, expires_at } = req.body;
    const result = await pool.query(`INSERT INTO notices (school_id,title,body,priority,audience,posted_by,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user.school_id, title, body, priority||'normal', audience||'all', req.user.id, expires_at||null]);
    res.status(201).json(result.rows[0]);
    notifyAudience(req.user.school_id, result.rows[0].audience, result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.delete('/:id', authorize('admin','super_admin'), async (req, res) => {
  try {
    await pool.query('DELETE FROM notices WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id]);
    res.json({ message: 'Notice deleted' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
