const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
router.use(authenticate);

router.get('/class/:class_id', async (req, res) => {
  try {
    const { term_id } = req.query;
    const result = await pool.query(`
      SELECT ts.*, sub.name as subject_name, sub.code,
             s.first_name || ' ' || s.last_name as teacher_name
      FROM timetable_slots ts
      JOIN subjects sub ON sub.id=ts.subject_id
      LEFT JOIN staff s ON s.id=ts.staff_id
      WHERE ts.class_id=$1 AND ($2::uuid IS NULL OR ts.term_id=$2)
      ORDER BY ts.day_of_week, ts.start_time
    `, [req.params.class_id, term_id || null]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/staff/:staff_id', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT ts.*, sub.name as subject_name, c.name as class_name
      FROM timetable_slots ts
      JOIN subjects sub ON sub.id=ts.subject_id
      JOIN classes c ON c.id=ts.class_id
      WHERE ts.staff_id=$1 ORDER BY ts.day_of_week, ts.start_time
    `, [req.params.staff_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/', authorize('admin','super_admin'), async (req, res) => {
  try {
    const { class_id, subject_id, day_of_week, start_time, end_time, room, term_id } = req.body;
    // "Unassigned" teacher and no explicit term both arrive as '' from the
    // form — an empty string isn't a valid UUID, so Postgres would reject it.
    const staff_id = req.body.staff_id || null;
    const termId = term_id || null;

    // Conflict check — only meaningful when a teacher is actually assigned.
    if (staff_id) {
      const conflict = await pool.query(`
        SELECT id FROM timetable_slots WHERE staff_id=$1 AND day_of_week=$2
        AND ((start_time < $3 AND end_time > $4) OR (start_time < $5 AND end_time > $6))
      `, [staff_id, day_of_week, end_time, start_time, end_time, start_time]);
      if (conflict.rows.length) return res.status(400).json({ error: 'Teacher has a conflict at this time' });
    }

    const result = await pool.query(`INSERT INTO timetable_slots (class_id,subject_id,staff_id,day_of_week,start_time,end_time,room,term_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [class_id, subject_id, staff_id, day_of_week, start_time, end_time, room, termId]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.delete('/:id', authorize('admin','super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      DELETE FROM timetable_slots ts USING classes c
      WHERE ts.id = $1 AND ts.class_id = c.id AND c.school_id = $2
    `, [req.params.id, req.user.school_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Slot not found' });
    res.json({ message: 'Slot removed' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
