const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);

// ── Helpers ──────────────────────────────────────────────────────────

async function getSettings(schoolId) {
  const r = await pool.query('SELECT * FROM oshc_settings WHERE school_id=$1', [schoolId]);
  if (r.rows[0]) return r.rows[0];
  // Auto-create defaults on first access
  const ins = await pool.query(`
    INSERT INTO oshc_settings (school_id) VALUES ($1)
    ON CONFLICT (school_id) DO UPDATE SET updated_at=NOW()
    RETURNING *
  `, [schoolId]);
  return ins.rows[0];
}

// ── GET /api/oshc/settings — public info (parent, student, admin) ──
router.get('/settings', async (req, res) => {
  try {
    const s = await getSettings(req.user.school_id);
    res.json(s);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── PUT /api/oshc/settings — admin updates rates/times/days ──────
router.put('/settings', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { rate_enrolled, rate_nonenrolled, days_available, start_time, end_time, is_active } = req.body;
    const r = await pool.query(`
      INSERT INTO oshc_settings (school_id, rate_enrolled, rate_nonenrolled, days_available, start_time, end_time, is_active, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
      ON CONFLICT (school_id) DO UPDATE SET
        rate_enrolled=$2, rate_nonenrolled=$3, days_available=$4,
        start_time=$5, end_time=$6, is_active=$7, updated_at=NOW()
      RETURNING *
    `, [req.user.school_id, rate_enrolled, rate_nonenrolled, days_available, start_time, end_time, is_active ?? true]);
    res.json(r.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── GET /api/oshc/bookings — parent: own children's bookings ──────
router.get('/bookings', authorize('parent', 'admin', 'super_admin'), async (req, res) => {
  try {
    let query, params;
    if (req.user.role === 'parent') {
      const _pr = await pool.query('SELECT id FROM parents WHERE user_id=$1 AND school_id=$2', [req.user.id, req.user.school_id]);
      let parent_id = _pr.rows[0]?.id;
      if (!parent_id) {
        const _ur = (await pool.query('SELECT email FROM users WHERE id=$1', [req.user.id])).rows[0];
        if (_ur) {
          const _er = (await pool.query('SELECT id FROM parents WHERE school_id=$1 AND LOWER(email)=LOWER($2)', [req.user.school_id, _ur.email])).rows[0];
          if (_er) { parent_id = _er.id; pool.query('UPDATE parents SET user_id=$1 WHERE id=$2 AND (user_id IS NULL OR user_id!=$1)', [req.user.id, parent_id]).catch(()=>{}); }
        }
      }
      if (!parent_id) return res.json([]);
      query = `
        SELECT ob.*, s.first_name, s.last_name, s.student_number
        FROM oshc_bookings ob
        JOIN students s ON s.id = ob.student_id
        WHERE ob.parent_id = $1 AND ob.school_id = $2
        ORDER BY ob.week_start DESC
      `;
      params = [parent_id, req.user.school_id];
    } else {
      query = `
        SELECT ob.*, s.first_name, s.last_name, s.student_number,
               p_u.email as parent_email
        FROM oshc_bookings ob
        JOIN students s ON s.id = ob.student_id
        JOIN parents pa ON pa.id = ob.parent_id
        JOIN users p_u ON p_u.id = pa.user_id
        WHERE ob.school_id = $1
        ORDER BY ob.week_start DESC
      `;
      params = [req.user.school_id];
    }
    const r = await pool.query(query, params);
    res.json(r.rows);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── POST /api/oshc/book — parent creates/updates a weekly booking ─
router.post('/book', authorize('parent'), async (req, res) => {
  try {
    const { student_id, week_start, days, notes } = req.body;
    if (!student_id || !week_start || !Array.isArray(days) || days.length === 0) {
      return res.status(400).json({ error: 'student_id, week_start and at least one day are required' });
    }

    let parent_id = (await pool.query('SELECT id FROM parents WHERE user_id=$1 AND school_id=$2', [req.user.id, req.user.school_id])).rows[0]?.id;
    if (!parent_id) return res.status(403).json({ error: 'Parent record not found' });

    // Verify the student is linked to this parent
    const linkRes = await pool.query(
      'SELECT 1 FROM parent_student_links WHERE parent_id=$1 AND student_id=$2',
      [parent_id, student_id]
    );
    if (!linkRes.rows[0]) return res.status(403).json({ error: 'Student not linked to your account' });

    const settings = await getSettings(req.user.school_id);
    if (!settings.is_active) return res.status(400).json({ error: 'OSHC bookings are currently closed' });

    const rate = parseFloat(settings.rate_enrolled);
    const total_cost = days.length * rate;

    const r = await pool.query(`
      INSERT INTO oshc_bookings (school_id, student_id, parent_id, week_start, days, total_cost, notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (student_id, week_start) DO UPDATE SET
        days=$5, total_cost=$6, notes=$7, status='confirmed'
      RETURNING *
    `, [req.user.school_id, student_id, parent_id, week_start, days, total_cost, notes || null]);

    res.status(201).json(r.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── DELETE /api/oshc/bookings/:id — parent cancels a booking ─────
router.delete('/bookings/:id', authorize('parent'), async (req, res) => {
  try {
    const parent_id = (await pool.query('SELECT id FROM parents WHERE user_id=$1 AND school_id=$2', [req.user.id, req.user.school_id])).rows[0]?.id;
    if (!parent_id) return res.status(403).json({ error: 'Parent record not found' });

    const r = await pool.query(
      `UPDATE oshc_bookings SET status='cancelled' WHERE id=$1 AND parent_id=$2 AND school_id=$3 RETURNING *`,
      [req.params.id, parent_id, req.user.school_id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Booking not found' });
    res.json(r.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── GET /api/oshc/admin/week?week_start= — admin attendance view ─
router.get('/admin/week', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const week = req.query.week_start || new Date().toISOString().split('T')[0];
    const r = await pool.query(`
      SELECT ob.*, s.first_name, s.last_name, s.student_number, s.grade
      FROM oshc_bookings ob
      JOIN students s ON s.id = ob.student_id
      WHERE ob.school_id=$1 AND ob.week_start=$2 AND ob.status='confirmed'
      ORDER BY s.last_name, s.first_name
    `, [req.user.school_id, week]);
    res.json(r.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
