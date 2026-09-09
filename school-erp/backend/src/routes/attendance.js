const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess } = require('../middleware/auth');

router.use(authenticate);

// GET /api/attendance?class_id=&date=
router.get('/', async (req, res) => {
  try {
    const { class_id, date } = req.query;
    const result = await pool.query(`
      SELECT ar.*, s.first_name, s.last_name, s.student_number
      FROM attendance_records ar
      JOIN students s ON s.id = ar.student_id
      WHERE ar.class_id = $1 AND ar.date = $2
      ORDER BY s.last_name
    `, [class_id, date || new Date().toISOString().split('T')[0]]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/attendance/class/:class_id/students — get roster for marking
router.get('/class/:class_id/students', async (req, res) => {
  try {
    const { date } = req.query;
    const targetDate = date || new Date().toISOString().split('T')[0];
    const result = await pool.query(`
      SELECT s.id, s.first_name, s.last_name, s.student_number,
             ar.status, ar.notes
      FROM enrollments e
      JOIN students s ON s.id = e.student_id
      LEFT JOIN attendance_records ar ON ar.student_id = s.id AND ar.date = $2
      WHERE e.class_id = $1 AND s.is_active = true
      ORDER BY s.last_name, s.first_name
    `, [req.params.class_id, targetDate]);
    res.json({ students: result.rows, date: targetDate });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/attendance/bulk — mark attendance for entire class
router.post('/bulk', authorize('admin', 'teacher'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { class_id, date, records } = req.body;

    const classCheck = await client.query('SELECT 1 FROM classes WHERE id = $1 AND school_id = $2', [class_id, req.user.school_id]);
    if (!classCheck.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Class not found' });
    }

    // records: [{ student_id, status, notes }]
    for (const rec of records) {
      await client.query(`
        INSERT INTO attendance_records (student_id, class_id, date, status, marked_by, notes)
        VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (student_id, date) DO UPDATE SET status=$4, notes=$6
      `, [rec.student_id, class_id, date, rec.status, req.user.id, rec.notes || null]);
    }
    await client.query('COMMIT');
    res.json({ message: `Attendance marked for ${records.length} students` });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// GET /api/attendance/student/:id — student's attendance history
router.get('/student/:id', requireStudentAccess(), async (req, res) => {
  try {
    const { month, year } = req.query;
    let query = 'SELECT * FROM attendance_records WHERE student_id = $1';
    const params = [req.params.id];
    if (month && year) {
      params.push(year, month);
      query += ` AND EXTRACT(YEAR FROM date) = $${params.length - 1} AND EXTRACT(MONTH FROM date) = $${params.length}`;
    }
    query += ' ORDER BY date DESC';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/attendance/daily-report?date=
router.get('/daily-report', authorize('admin'), async (req, res) => {
  try {
    const date = req.query.date || new Date().toISOString().split('T')[0];
    const result = await pool.query(`
      SELECT c.name as class_name, gl.name as grade,
        COUNT(DISTINCT e.student_id) as total,
        COUNT(ar.id) FILTER (WHERE ar.status = 'present') as present,
        COUNT(ar.id) FILTER (WHERE ar.status = 'absent') as absent,
        COUNT(ar.id) FILTER (WHERE ar.status = 'late') as late,
        ROUND(COUNT(ar.id) FILTER (WHERE ar.status IN ('present','late')) * 100.0 / NULLIF(COUNT(DISTINCT e.student_id),0),1) as rate
      FROM classes c
      JOIN grade_levels gl ON gl.id = c.grade_level_id
      LEFT JOIN enrollments e ON e.class_id = c.id
      LEFT JOIN attendance_records ar ON ar.class_id = c.id AND ar.student_id = e.student_id AND ar.date = $2
      WHERE c.school_id = $1
      GROUP BY c.id, c.name, gl.name
      ORDER BY gl.name, c.name
    `, [req.user.school_id, date]);
    res.json({ date, classes: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
