const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
router.use(authenticate);

const AUDIENCE_FOR_ROLE = {
  student: ['all', 'students'],
  parent: ['all', 'parents'],
  teacher: ['all', 'staff'],
  driver: ['all', 'staff'],
  admin_officer: ['all', 'staff'],
  librarian: ['all', 'staff'],
};

// GET /api/calendar/events?month=YYYY-MM (defaults to current month) or ?from=&to=
router.get('/events', async (req, res) => {
  try {
    const { month, from, to } = req.query;
    let start, end;
    if (from && to) {
      start = from; end = to;
    } else {
      const [y, m] = (month || new Date().toISOString().slice(0, 7)).split('-').map(Number);
      start = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
      end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    }

    let query = `
      SELECT e.*, u.email as created_by_email, c.name as class_name
      FROM calendar_events e
      LEFT JOIN users u ON u.id = e.created_by
      LEFT JOIN classes c ON c.id = e.class_id
      WHERE e.school_id = $1
        AND e.event_date <= $3 AND COALESCE(e.end_date, e.event_date) >= $2
    `;
    const params = [req.user.school_id, start, end];

    const allowedAudiences = AUDIENCE_FOR_ROLE[req.user.role];
    if (allowedAudiences) {
      params.push(allowedAudiences);
      query += ` AND e.audience = ANY($${params.length})`;
    }
    query += ' ORDER BY e.event_date';

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/calendar/upcoming — next N events from today, for dashboard widgets
router.get('/upcoming', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 5, 20);
    let query = `
      SELECT e.*, c.name as class_name FROM calendar_events e
      LEFT JOIN classes c ON c.id = e.class_id
      WHERE e.school_id = $1 AND COALESCE(e.end_date, e.event_date) >= CURRENT_DATE
    `;
    const params = [req.user.school_id];

    const allowedAudiences = AUDIENCE_FOR_ROLE[req.user.role];
    if (allowedAudiences) {
      params.push(allowedAudiences);
      query += ` AND e.audience = ANY($${params.length})`;
    }
    params.push(limit);
    query += ` ORDER BY e.event_date LIMIT $${params.length}`;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/events', authorize('admin', 'super_admin', 'teacher'), async (req, res) => {
  try {
    const { title, description, event_date, end_date, type, audience, class_id } = req.body;
    if (!title || !event_date) return res.status(400).json({ error: 'title and event_date are required' });

    // Teachers can only post class-scoped events to their own form class.
    let scopedClassId = class_id || null;
    if (req.user.role === 'teacher') {
      if (scopedClassId) {
        const ownRes = await pool.query('SELECT c.id FROM classes c JOIN staff s ON s.id=c.form_teacher_id WHERE c.id=$1 AND s.user_id=$2', [scopedClassId, req.user.id]);
        if (!ownRes.rows[0]) return res.status(403).json({ error: 'You can only post events for your own class' });
      }
    }

    const result = await pool.query(`
      INSERT INTO calendar_events (school_id, title, description, event_date, end_date, type, audience, class_id, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *
    `, [req.user.school_id, title, description || null, event_date, end_date || null, type || 'other', audience || 'all', scopedClassId, req.user.id]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.delete('/events/:id', authorize('admin', 'super_admin', 'teacher'), async (req, res) => {
  try {
    let query = 'DELETE FROM calendar_events WHERE id=$1 AND school_id=$2';
    const params = [req.params.id, req.user.school_id];
    if (req.user.role === 'teacher') {
      query += ' AND created_by = (SELECT id FROM users WHERE id=$3)';
      params.push(req.user.id);
    }
    await pool.query(query, params);
    res.json({ message: 'Event removed' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
