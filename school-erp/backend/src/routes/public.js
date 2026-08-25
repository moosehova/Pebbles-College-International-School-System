const router = require('express').Router();
const pool = require('../config/database');

// No authentication — these endpoints are open to the public website.

async function getDefaultSchool() {
  const r = await pool.query('SELECT id FROM schools LIMIT 1');
  return r.rows[0] || null;
}

// GET /api/public/events?count=6
router.get('/events', async (req, res) => {
  try {
    const school = await getDefaultSchool();
    if (!school) return res.json([]);
    const count = Math.min(parseInt(req.query.count) || 6, 20);
    const today = new Date().toISOString().split('T')[0];
    const r = await pool.query(`
      SELECT id, title, event_date, end_date, description, event_type, location
      FROM calendar_events
      WHERE school_id = $1
        AND audience IN ('all', 'parents', 'students')
        AND COALESCE(end_date, event_date) >= $2
      ORDER BY event_date
      LIMIT $3
    `, [school.id, today, count]);
    res.json(r.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/public/apply — online admission form submission
router.post('/apply', async (req, res) => {
  try {
    const school = await getDefaultSchool();
    if (!school) return res.status(500).json({ error: 'School not configured' });

    const { first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school } = req.body;
    if (!first_name?.trim() || !last_name?.trim() || !parent_name?.trim() || !parent_phone?.trim()) {
      return res.status(400).json({ error: 'Student name, parent name, and parent phone are required.' });
    }

    const r = await pool.query(`
      INSERT INTO admissions (school_id, first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING id, applied_at
    `, [
      school.id,
      first_name.trim(), last_name.trim(),
      date_of_birth || null,
      gender || null,
      grade_applied || null,
      parent_name.trim(), parent_phone.trim(),
      parent_email?.trim() || null,
      previous_school?.trim() || null,
    ]);

    res.status(201).json({ success: true, id: r.rows[0].id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
