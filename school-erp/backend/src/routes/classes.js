const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { validateThreeTermCalendar, validateTermWithinYear, validateTermAgainstSiblings } = require('../utils/academicCalendar');
router.use(authenticate);

// ── GRADE LEVELS ────────────────────────────────────
router.get('/grade-levels', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM grade_levels WHERE school_id=$1 ORDER BY sort_order, name',
      [req.user.school_id]
    );
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/grade-levels', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, sort_order } = req.body;
    if (!name) return res.status(400).json({ error: 'Name is required' });
    const result = await pool.query(
      'INSERT INTO grade_levels (school_id, name, sort_order) VALUES ($1,$2,$3) RETURNING *',
      [req.user.school_id, name, parseInt(sort_order) || 0]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── SUBJECTS ─────────────────────────────────────────
router.get('/subjects', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM subjects WHERE school_id=$1 ORDER BY name',
      [req.user.school_id]
    );
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/subjects', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, code, department } = req.body;
    if (!name) return res.status(400).json({ error: 'Name is required' });
    const result = await pool.query(
      'INSERT INTO subjects (school_id, name, code, department) VALUES ($1,$2,$3,$4) RETURNING *',
      [req.user.school_id, name, code, department]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.delete('/subjects/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    await pool.query('DELETE FROM subjects WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id]);
    res.json({ message: 'Subject removed' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── CLASSES ──────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { academic_year_id } = req.query;
    const params = [req.user.school_id];
    let filter = '';
    if (academic_year_id) { params.push(academic_year_id); filter = ` AND c.academic_year_id=$${params.length}`; }
    const result = await pool.query(`
      SELECT c.*, gl.name as grade_name, ay.name AS academic_year_name, ay.status AS academic_year_status, COUNT(DISTINCT e.id) as enrolled,
             ft.first_name as form_teacher_first_name, ft.last_name as form_teacher_last_name
      FROM classes c JOIN grade_levels gl ON gl.id=c.grade_level_id
      LEFT JOIN academic_years ay ON ay.id=c.academic_year_id AND ay.school_id=c.school_id
      LEFT JOIN enrollments e ON e.class_id=c.id AND e.status='active'
      LEFT JOIN staff ft ON ft.id = c.form_teacher_id
      WHERE c.school_id=$1${filter} GROUP BY c.id, gl.name, gl.sort_order, ft.first_name, ft.last_name, ay.name, ay.status ORDER BY gl.sort_order, c.name
    `, params);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/classes/my-classes — classes where the logged-in teacher is the form teacher
router.get('/my-classes', authorize('teacher', 'admin', 'super_admin'), async (req, res) => {
  try {
    const staffRes = await pool.query('SELECT id FROM staff WHERE user_id = $1', [req.user.id]);
    const staffId = staffRes.rows[0]?.id;
    if (!staffId) return res.json([]);

    const result = await pool.query(`
      SELECT c.*, gl.name as grade_name, COUNT(e.id) as enrolled
      FROM classes c JOIN grade_levels gl ON gl.id=c.grade_level_id
      LEFT JOIN enrollments e ON e.class_id=c.id
      WHERE c.form_teacher_id = $1
      GROUP BY c.id, gl.name, gl.sort_order ORDER BY gl.sort_order, c.name
    `, [staffId]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/classes/my-students — flat roster across all of the teacher's form classes
router.get('/my-students', authorize('teacher', 'admin', 'super_admin'), async (req, res) => {
  try {
    const staffRes = await pool.query('SELECT id FROM staff WHERE user_id = $1', [req.user.id]);
    const staffId = staffRes.rows[0]?.id;
    if (!staffId) return res.json([]);

    const result = await pool.query(`
      SELECT s.*, c.name as class_name, c.id as class_id, gl.name as grade_name
      FROM classes c
      JOIN enrollments e ON e.class_id = c.id
      JOIN students s ON s.id = e.student_id
      JOIN grade_levels gl ON gl.id = c.grade_level_id
      WHERE c.form_teacher_id = $1 AND s.is_active = true
      ORDER BY s.last_name, s.first_name
    `, [staffId]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, grade_level_id, capacity, academic_year_id } = req.body;
    if (!name || !grade_level_id) return res.status(400).json({ error: 'Name and grade level are required' });

    const gradeRes = await pool.query(
      'SELECT id FROM grade_levels WHERE id=$1 AND school_id=$2',
      [grade_level_id, req.user.school_id]
    );
    if (!gradeRes.rows[0]) return res.status(400).json({ error: 'Grade level does not belong to this school.' });

    let yearId = academic_year_id || null;
    if (yearId) {
      const yearRes = await pool.query(
        'SELECT id, status FROM academic_years WHERE id=$1 AND school_id=$2',
        [yearId, req.user.school_id]
      );
      if (!yearRes.rows[0]) return res.status(400).json({ error: 'Academic year does not belong to this school.' });
      if (yearRes.rows[0].status === 'completed') return res.status(409).json({ error: 'Classes cannot be added to a completed academic year.' });
    } else {
      const yearRes = await pool.query(
        "SELECT id FROM academic_years WHERE school_id=$1 AND status='active'",
        [req.user.school_id]
      );
      yearId = yearRes.rows[0]?.id || null;
    }
    if (!yearId) return res.status(409).json({ error: 'Select an academic year before creating a class section.' });

    const result = await pool.query(`
      INSERT INTO classes (school_id, grade_level_id, name, academic_year_id, capacity)
      VALUES ($1,$2,$3,$4,$5) RETURNING *
    `, [req.user.school_id, grade_level_id, name.trim(), yearId, parseInt(capacity) || 40]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[classes POST]', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

router.put('/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, grade_level_id, capacity, form_teacher_id } = req.body;
    const result = await pool.query(`
      UPDATE classes SET name=COALESCE($1,name), grade_level_id=COALESCE($2,grade_level_id), capacity=COALESCE($3,capacity),
        form_teacher_id=$6
      WHERE id=$4 AND school_id=$5 RETURNING *
    `, [name, grade_level_id, capacity ? parseInt(capacity) : null, req.params.id, req.user.school_id, form_teacher_id || null]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Class not found' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.delete('/:id', authorize('admin', 'super_admin'), async (req, res) => {
  const force = req.query.force === 'true';
  try {
    const enrolled = await pool.query(
      `SELECT COUNT(*) FROM enrollments WHERE class_id = $1 AND status = 'active'`,
      [req.params.id]
    );
    if (parseInt(enrolled.rows[0].count) > 0) {
      return res.status(409).json({ error: 'Cannot delete — this class has active students enrolled. Remove or transfer students first.' });
    }

    if (force) {
      // No active students — clean up orphaned class-level records in a transaction
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM grades WHERE assessment_id IN (SELECT id FROM assessments WHERE class_id=$1)', [req.params.id]);
        await client.query('DELETE FROM assessments WHERE class_id=$1', [req.params.id]);
        await client.query('DELETE FROM timetable_slots WHERE class_id=$1', [req.params.id]);
        await client.query('DELETE FROM attendance_records WHERE class_id=$1', [req.params.id]);
        await client.query('UPDATE calendar_events SET class_id=NULL WHERE class_id=$1', [req.params.id]);
        await client.query('DELETE FROM enrollments WHERE class_id=$1', [req.params.id]);
        const result = await client.query('DELETE FROM classes WHERE id=$1 AND school_id=$2 RETURNING id', [req.params.id, req.user.school_id]);
        if (!result.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Class not found' }); }
        await client.query('COMMIT');
        return res.json({ message: 'Class and orphaned records removed' });
      } catch (err2) {
        await client.query('ROLLBACK');
        console.error('[force-delete-class]', err2);
        return res.status(500).json({ error: err2.message || 'Server error' });
      } finally {
        client.release();
      }
    }

    const result = await pool.query('DELETE FROM classes WHERE id=$1 AND school_id=$2 RETURNING id', [req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Class not found' });
    res.json({ message: 'Class removed' });
  } catch (err) {
    if (err.code === '23503') return res.status(409).json({ error: 'Cannot delete — other records (grades, timetable, fees) still reference this class. If this class has no students, use force delete.', canForce: true });
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/:id/students', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT s.* FROM students s JOIN enrollments e ON e.student_id=s.id WHERE e.class_id=$1 AND s.is_active=true ORDER BY s.last_name
    `, [req.params.id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── ACADEMIC YEARS ───────────────────────────────────
router.get('/academic-years', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT ay.*,
        (SELECT COUNT(*)::int FROM terms t WHERE t.academic_year_id=ay.id) AS term_count
      FROM academic_years ay
      WHERE ay.school_id=$1
      ORDER BY ay.start_date DESC
    `, [req.user.school_id]);
    res.json(result.rows);
  } catch (err) {
    console.error('[academic-years GET]', err.message);
    res.status(500).json({ error: 'Could not load academic years' });
  }
});

// A new year is always planned. It does not deactivate the current year,
// copy class sections, or create a single full-year Term 1.
router.post('/academic-years', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { name, start_date, end_date, terms } = req.body;
    if (!String(name || '').trim()) return res.status(400).json({ error: 'Academic year name is required.' });
    const validationError = validateThreeTermCalendar({ start_date, end_date }, terms);
    if (validationError) return res.status(400).json({ error: validationError });

    await client.query('BEGIN');
    const duplicate = await client.query(
      'SELECT id FROM academic_years WHERE school_id=$1 AND LOWER(name)=LOWER($2)',
      [req.user.school_id, String(name).trim()]
    );
    if (duplicate.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'An academic year with that name already exists.' });
    }

    const overlap = await client.query(
      'SELECT id, name FROM academic_years WHERE school_id=$1 AND start_date <= $3 AND end_date >= $2 LIMIT 1',
      [req.user.school_id, start_date, end_date]
    );
    if (overlap.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Academic year dates overlap ' + overlap.rows[0].name + '.' });
    }

    const yearResult = await client.query(`
      INSERT INTO academic_years
        (school_id, name, start_date, end_date, is_current, status, calendar_confirmed)
      VALUES ($1,$2,$3,$4,false,'planned',false)
      RETURNING *
    `, [req.user.school_id, String(name).trim(), start_date, end_date]);
    const year = yearResult.rows[0];

    for (const term of [...terms].sort((a, b) => Number(a.term_number) - Number(b.term_number))) {
      await client.query(
        'INSERT INTO terms (academic_year_id, name, term_number, start_date, end_date, is_current) VALUES ($1,$2,$3,$4,$5,false)',
        [year.id, 'Term ' + Number(term.term_number), Number(term.term_number), term.start_date, term.end_date]
      );
    }

    await client.query('COMMIT');
    res.status(201).json({ ...year, status: 'planned', is_current: false, calendar_confirmed: false, term_count: 3 });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[academic-years POST]', err.message);
    res.status(500).json({ error: 'Could not create planned academic year' });
  } finally {
    client.release();
  }
});

// Copy every class section from the active year into this planned year.
// Skips any class whose (grade_level_id, name) pair already exists in the target year.
router.post('/academic-years/:id/copy-classes', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const targetRes = await client.query(
      "SELECT id, status FROM academic_years WHERE id=$1 AND school_id=$2",
      [req.params.id, req.user.school_id]
    );
    const target = targetRes.rows[0];
    if (!target) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Academic year not found.' }); }
    if (target.status !== 'planned') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Class sections can only be copied into a planned academic year.' }); }

    const sourceRes = await client.query(
      "SELECT id FROM academic_years WHERE school_id=$1 AND status='active' LIMIT 1",
      [req.user.school_id]
    );
    if (!sourceRes.rows[0]) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'No active academic year to copy classes from.' }); }
    const sourceYearId = sourceRes.rows[0].id;

    const copied = await client.query(`
      INSERT INTO classes (school_id, grade_level_id, name, academic_year_id, capacity, form_teacher_id)
      SELECT school_id, grade_level_id, name, $1, capacity, form_teacher_id
      FROM   classes
      WHERE  academic_year_id = $2 AND school_id = $3
      ON CONFLICT DO NOTHING
      RETURNING id
    `, [target.id, sourceYearId, req.user.school_id]);

    await client.query('COMMIT');
    res.json({ copied: copied.rowCount });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[copy-classes]', err.message);
    res.status(500).json({ error: 'Could not copy class sections' });
  } finally {
    client.release();
  }
});

// Calendar confirmation and year activation are two separate actions.
router.put('/academic-years/:id/confirm-calendar', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const yearResult = await client.query(
      'SELECT id, name, start_date, end_date FROM academic_years WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const year = yearResult.rows[0];
    if (!year) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Academic year not found.' });
    }
    const termsResult = await client.query(
      'SELECT id, term_number, name, start_date, end_date FROM terms WHERE academic_year_id=$1',
      [year.id]
    );
    const validationError = validateThreeTermCalendar(year, termsResult.rows);
    if (validationError) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: validationError });
    }
    const updated = await client.query(
      'UPDATE academic_years SET calendar_confirmed=true WHERE id=$1 RETURNING *',
      [year.id]
    );
    await client.query('COMMIT');
    res.json({ ...updated.rows[0], term_count: 3 });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[academic-years confirm]', err.message);
    res.status(500).json({ error: 'Could not confirm academic calendar' });
  } finally {
    client.release();
  }
});

router.put('/academic-years/:id/activate', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const targetResult = await client.query(
      'SELECT * FROM academic_years WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const target = targetResult.rows[0];
    if (!target) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Academic year not found.' });
    }
    if (target.status === 'completed') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A completed academic year cannot be activated again.' });
    }
    if (!target.calendar_confirmed) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Confirm all three term dates before activating this academic year.' });
    }
    const termsResult = await client.query(
      'SELECT term_number, name, start_date, end_date FROM terms WHERE academic_year_id=$1',
      [target.id]
    );
    const validationError = validateThreeTermCalendar(target, termsResult.rows);
    if (validationError) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: validationError });
    }
    const activeResult = await client.query(
      "SELECT id, name, end_date FROM academic_years WHERE school_id=$1 AND status='active' AND id<>$2 FOR UPDATE",
      [req.user.school_id, target.id]
    );
    const activeYear = activeResult.rows[0];
    if (activeYear && activeYear.end_date >= target.start_date) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'The current academic year (' + activeYear.name + ') must finish before this year can be activated.',
      });
    }
    const startCheck = await client.query('SELECT $1::date <= CURRENT_DATE AS can_start', [target.start_date]);
    if (!startCheck.rows[0].can_start) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This academic year cannot be activated before its opening date.' });
    }

    if (activeYear) {
      await client.query(
        "UPDATE academic_years SET status='completed', is_current=false WHERE id=$1",
        [activeYear.id]
      );
    }
    await client.query(
      "UPDATE academic_years SET status='active', is_current=true WHERE id=$1",
      [target.id]
    );
    await client.query(
      'UPDATE terms SET is_current=false WHERE academic_year_id IN (SELECT id FROM academic_years WHERE school_id=$1)',
      [req.user.school_id]
    );
    await client.query(
      'UPDATE terms SET is_current=true WHERE academic_year_id=$1 AND CURRENT_DATE BETWEEN start_date AND end_date',
      [target.id]
    );
    const updated = await client.query('SELECT * FROM academic_years WHERE id=$1', [target.id]);
    await client.query('COMMIT');
    res.json(updated.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[academic-years activate]', err.message);
    res.status(500).json({ error: 'Could not activate academic year' });
  } finally {
    client.release();
  }
});

// ── PROMOTION ────────────────────────────────────────
// GET /api/classes/:id/roster — a class's active students plus each one's
// current average (for the admin to eyeball before deciding who repeats).
router.get('/:id/roster', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT s.id, s.first_name, s.last_name, s.student_number, s.photo_url,
        (SELECT ROUND(AVG(g.score / a.max_score * 100), 1)
         FROM grades g JOIN assessments a ON a.id = g.assessment_id
         WHERE g.student_id = s.id AND a.class_id = $1) as average
      FROM students s
      JOIN enrollments e ON e.student_id = s.id AND e.class_id = $1 AND e.status = 'active'
      WHERE s.is_active = true
      ORDER BY s.last_name, s.first_name
    `, [req.params.id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/classes/promote — body: { promotions: [{ student_id, target_class_id }], withdrawals: [student_id, ...] }
//
// Promotion behaviour depends on the destination academic year's status:
//
//   planned  — Pre-enrol the student in the future year. Current (active year)
//               enrolments are NOT closed; students remain enrolled for the
//               remainder of the current year.
//   active   — The destination is the live year (same-year repeat or immediate
//               class change). Close the current active enrolment and open the
//               new one right away.
//
// Withdrawals always close the student's active enrolments and deactivate them.
router.post('/promote', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { promotions = [], withdrawals = [] } = req.body;

    for (const p of promotions) {
      if (!p.student_id || !p.target_class_id) continue;

      // Verify both the student and target class belong to this school.
      const ownsBoth = await client.query(`
        SELECT
          (SELECT 1 FROM students WHERE id = $1 AND school_id = $3) as owns_student,
          (SELECT 1 FROM classes  WHERE id = $2 AND school_id = $3) as owns_class
      `, [p.student_id, p.target_class_id, req.user.school_id]);
      if (!ownsBoth.rows[0]?.owns_student || !ownsBoth.rows[0]?.owns_class) continue;

      // Resolve the destination year and its first term.
      const destRes = await client.query(`
        SELECT ay.id AS academic_year_id, ay.status AS year_status,
               t.id AS term_id
        FROM   classes c
        JOIN   academic_years ay ON ay.id = c.academic_year_id
        LEFT JOIN terms t ON t.academic_year_id = ay.id
        WHERE  c.id = $1
        ORDER  BY t.term_number ASC NULLS LAST
        LIMIT  1
      `, [p.target_class_id]);
      const dest = destRes.rows[0];
      if (!dest) continue;

      if (dest.year_status === 'planned') {
        // Future year: pre-enrol without touching the student's current enrolment.
        await client.query(`
          INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id, status)
          VALUES ($1, $2, $3, $4, 'active')
          ON CONFLICT (student_id, class_id, academic_year_id) DO UPDATE SET status = 'active'
        `, [p.student_id, p.target_class_id, dest.academic_year_id, dest.term_id]);
      } else {
        // Active (or any other non-planned) year: close current active enrolments
        // and open the new one immediately.
        await client.query(
          `UPDATE enrollments e SET status = 'completed'
           FROM   students s
           WHERE  e.student_id = $1 AND e.status = 'active'
             AND  e.student_id = s.id AND s.school_id = $2`,
          [p.student_id, req.user.school_id]
        );
        await client.query(`
          INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id, status)
          VALUES ($1, $2, $3, $4, 'active')
          ON CONFLICT (student_id, class_id, academic_year_id) DO UPDATE SET status = 'active'
        `, [p.student_id, p.target_class_id, dest.academic_year_id, dest.term_id]);
      }
    }

    for (const studentId of withdrawals) {
      await client.query(
        `UPDATE enrollments e SET status='completed' FROM students s WHERE e.student_id=$1 AND e.status='active' AND e.student_id = s.id AND s.school_id = $2`,
        [studentId, req.user.school_id]
      );
      await client.query(`UPDATE students SET is_active=false WHERE id=$1 AND school_id=$2`, [studentId, req.user.school_id]);
    }

    await client.query('COMMIT');
    res.json({ promoted: promotions.length, withdrawn: withdrawals.length });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ── TERMS ────────────────────────────────────────────────────────────────────

router.get('/terms', async (req, res) => {
  try {
    const { academic_year_id } = req.query;
    const params = [req.user.school_id];
    const filter = academic_year_id ? ` AND t.academic_year_id=$${params.push(academic_year_id)}` : '';
    const result = await pool.query(`
      SELECT t.*, ay.name AS year_name, ay.id AS academic_year_id,
             ay.status AS year_status, ay.calendar_confirmed
      FROM terms t
      JOIN academic_years ay ON ay.id=t.academic_year_id
      WHERE ay.school_id=$1${filter}
      ORDER BY ay.start_date DESC, t.term_number, t.start_date
    `, params);
    res.json(result.rows);
  } catch (err) {
    console.error('[terms GET]', err.message);
    res.status(500).json({ error: 'Could not load terms' });
  }
});

router.post('/terms', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { academic_year_id, term_number, start_date, end_date } = req.body;
    if (!academic_year_id) return res.status(400).json({ error: 'Select an academic year.' });
    const yearResult = await pool.query(
      'SELECT * FROM academic_years WHERE id=$1 AND school_id=$2',
      [academic_year_id, req.user.school_id]
    );
    const year = yearResult.rows[0];
    if (!year) return res.status(404).json({ error: 'Academic year not found.' });
    if (year.status === 'completed') return res.status(409).json({ error: 'Completed academic years are read-only.' });

    const term = { term_number: Number(term_number), name: 'Term ' + Number(term_number), start_date, end_date };
    const existing = await pool.query(
      'SELECT id, term_number, start_date, end_date FROM terms WHERE academic_year_id=$1',
      [year.id]
    );
    const validationError = validateTermAgainstSiblings(year, term, existing.rows);
    if (validationError) return res.status(400).json({ error: validationError });

    const result = await pool.query(
      'INSERT INTO terms (academic_year_id, name, term_number, start_date, end_date, is_current) VALUES ($1,$2,$3,$4,$5,false) RETURNING *',
      [year.id, term.name, term.term_number, term.start_date, term.end_date]
    );
    await pool.query('UPDATE academic_years SET calendar_confirmed=false WHERE id=$1', [year.id]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[terms POST]', err.message);
    res.status(500).json({ error: 'Could not add term' });
  }
});

router.put('/terms/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { term_number, start_date, end_date } = req.body;
    const termResult = await pool.query(`
      SELECT t.*, ay.start_date AS year_start_date, ay.end_date AS year_end_date, ay.status AS year_status
      FROM terms t
      JOIN academic_years ay ON ay.id=t.academic_year_id
      WHERE t.id=$1 AND ay.school_id=$2
    `, [req.params.id, req.user.school_id]);
    const current = termResult.rows[0];
    if (!current) return res.status(404).json({ error: 'Term not found.' });
    if (current.year_status === 'completed') return res.status(409).json({ error: 'Completed academic years are read-only.' });

    const year = { start_date: current.year_start_date, end_date: current.year_end_date };
    const number = Number(term_number ?? current.term_number);
    const term = {
      term_number: number,
      name: 'Term ' + number,
      start_date: start_date || String(current.start_date).slice(0,10),
      end_date: end_date || String(current.end_date).slice(0,10),
    };
    const siblings = await pool.query(
      'SELECT id, term_number, start_date, end_date FROM terms WHERE academic_year_id=$1',
      [current.academic_year_id]
    );
    const validationError = validateTermAgainstSiblings(year, term, siblings.rows, current.id);
    if (validationError) return res.status(400).json({ error: validationError });

    const result = await pool.query(
      'UPDATE terms SET name=$1, term_number=$2, start_date=$3, end_date=$4, is_current=false WHERE id=$5 RETURNING *',
      [term.name, term.term_number, term.start_date, term.end_date, current.id]
    );
    await pool.query('UPDATE academic_years SET calendar_confirmed=false WHERE id=$1', [current.academic_year_id]);
    res.json(result.rows[0]);
  } catch (err) {
    console.error('[terms PUT]', err.message);
    res.status(500).json({ error: 'Could not update term' });
  }
});

router.put('/terms/:id/set-current', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const termRes = await client.query(`
      SELECT t.*, ay.school_id, ay.status AS year_status, ay.calendar_confirmed
      FROM terms t JOIN academic_years ay ON ay.id=t.academic_year_id
      WHERE t.id=$1 AND ay.school_id=$2 FOR UPDATE
    `, [req.params.id, req.user.school_id]);
    const term = termRes.rows[0];
    if (!term) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Term not found.' });
    }
    if (term.year_status !== 'active') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Only terms in the active academic year can be current.' });
    }
    if (!term.calendar_confirmed) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Confirm the academic calendar before setting a current term.' });
    }
    const termCheck = await client.query(
      'SELECT CURRENT_DATE BETWEEN start_date AND end_date AS in_session FROM terms WHERE id=$1',
      [term.id]
    );
    if (!termCheck.rows[0].in_session) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Only the term whose dates include today can be marked current.' });
    }
    await client.query(`
      UPDATE terms t SET is_current=false
      FROM academic_years ay
      WHERE t.academic_year_id=ay.id AND ay.school_id=$1
    `, [req.user.school_id]);
    const result = await client.query('UPDATE terms SET is_current=true WHERE id=$1 RETURNING *', [term.id]);
    await client.query('COMMIT');
    res.json(result.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[terms set-current]', err.message);
    res.status(500).json({ error: 'Could not update current term' });
  } finally {
    client.release();
  }
});

router.delete('/terms/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const termResult = await pool.query(`
      SELECT t.id, ay.status FROM terms t
      JOIN academic_years ay ON ay.id=t.academic_year_id
      WHERE t.id=$1 AND ay.school_id=$2
    `, [req.params.id, req.user.school_id]);
    if (!termResult.rows[0]) return res.status(404).json({ error: 'Term not found.' });
    if (termResult.rows[0].status !== 'planned') return res.status(409).json({ error: 'Only planned academic-year terms can be removed.' });
    const result = await pool.query('DELETE FROM terms WHERE id=$1 RETURNING id, academic_year_id', [req.params.id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Term not found.' });
    await pool.query('UPDATE academic_years SET calendar_confirmed=false WHERE id=$1', [result.rows[0].academic_year_id]);
    res.json({ message: 'Term removed' });
  } catch (err) {
    if (err.code === '23503') return res.status(409).json({ error: 'Cannot delete — assessments or fee records reference this term' });
    console.error('[terms DELETE]', err.message);
    res.status(500).json({ error: 'Could not remove term' });
  }
});

module.exports = router;
