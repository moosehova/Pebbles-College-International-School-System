const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

// Kiosk routes use PIN-based auth (x-kiosk-school and x-kiosk-pin headers)
// instead of user JWTs, so tablets can operate without a staff login.

async function kioskAuth(req, res, next) {
  const school_id = req.headers['x-kiosk-school'];
  const pin = req.headers['x-kiosk-pin'];
  if (!school_id || !pin) return res.status(401).json({ error: 'Kiosk credentials required' });

  const result = await pool.query('SELECT id, name FROM schools WHERE id=$1 AND kiosk_pin=$2', [school_id, pin]);
  if (!result.rows[0]) return res.status(403).json({ error: 'Invalid kiosk PIN' });

  req.kioskSchool = result.rows[0];
  next();
}

// POST /api/kiosk/verify — tablet calls this once with school_id + PIN to unlock
router.post('/verify', async (req, res) => {
  try {
    const { school_id, pin } = req.body;
    if (!school_id || !pin) return res.status(400).json({ error: 'school_id and pin required' });
    const result = await pool.query('SELECT id, name FROM schools WHERE id=$1 AND kiosk_pin=$2', [school_id, pin]);
    if (!result.rows[0]) return res.status(403).json({ error: 'Invalid PIN' });
    res.json({ school_id: result.rows[0].id, school_name: result.rows[0].name });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/kiosk/lookup — find student by student number
router.post('/lookup', kioskAuth, async (req, res) => {
  try {
    const { student_number } = req.body;
    if (!student_number) return res.status(400).json({ error: 'student_number required' });

    const result = await pool.query(`
      SELECT s.id, s.first_name, s.last_name, s.student_number, s.photo_url,
             c.name as class_name, gl.name as grade_name,
             ar.status as today_status
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      LEFT JOIN attendance_records ar ON ar.student_id = s.id AND ar.date = CURRENT_DATE
      WHERE s.school_id = $1 AND s.student_number = $2 AND s.is_active = true
    `, [req.kioskSchool.id, student_number.trim().toUpperCase()]);

    if (!result.rows[0]) return res.status(404).json({ error: 'Student not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/kiosk/checkin — record attendance for today
router.post('/checkin', kioskAuth, async (req, res) => {
  try {
    const { student_id } = req.body;
    if (!student_id) return res.status(400).json({ error: 'student_id required' });

    // Verify student belongs to this school
    const stuRes = await pool.query(`
      SELECT s.id, s.first_name, s.last_name,
             e.class_id
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      WHERE s.id = $1 AND s.school_id = $2 AND s.is_active = true
    `, [student_id, req.kioskSchool.id]);

    if (!stuRes.rows[0]) return res.status(404).json({ error: 'Student not found' });
    const stu = stuRes.rows[0];

    await pool.query(`
      INSERT INTO attendance_records (student_id, class_id, date, status, notes)
      VALUES ($1, $2, CURRENT_DATE, 'present', 'Kiosk check-in')
      ON CONFLICT (student_id, date)
      DO UPDATE SET status = 'present', notes = 'Kiosk check-in'
    `, [stu.id, stu.class_id]);

    res.json({
      success: true,
      student_name: `${stu.first_name} ${stu.last_name}`,
      time: new Date().toLocaleTimeString('en-ZM', { hour: '2-digit', minute: '2-digit' }),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/kiosk/pin — admin: get current kiosk PIN (or null if not set)
router.get('/pin', authenticate, authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query('SELECT id, kiosk_pin FROM schools WHERE id=$1', [req.user.school_id]);
    res.json({ school_id: req.user.school_id, kiosk_pin: result.rows[0]?.kiosk_pin || null });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/kiosk/pin/reset — admin: generate a new 6-digit PIN
router.post('/pin/reset', authenticate, authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const pin = String(Math.floor(100000 + Math.random() * 900000));
    await pool.query('UPDATE schools SET kiosk_pin=$1 WHERE id=$2', [pin, req.user.school_id]);
    res.json({ kiosk_pin: pin });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
