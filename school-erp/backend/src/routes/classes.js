const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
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
      SELECT c.*, gl.name as grade_name, COUNT(DISTINCT e.id) as enrolled,
             ft.first_name as form_teacher_first_name, ft.last_name as form_teacher_last_name
      FROM classes c JOIN grade_levels gl ON gl.id=c.grade_level_id
      LEFT JOIN enrollments e ON e.class_id=c.id AND e.status='active'
      LEFT JOIN staff ft ON ft.id = c.form_teacher_id
      WHERE c.school_id=$1${filter} GROUP BY c.id, gl.name, gl.sort_order, ft.first_name, ft.last_name ORDER BY gl.sort_order, c.name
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
      SELECT s.*, c.name as class_name, c.id as class_id, gl.name as grade_name,
             fi.amount_due - fi.amount_paid as balance
      FROM classes c
      JOIN enrollments e ON e.class_id = c.id
      JOIN students s ON s.id = e.student_id
      JOIN grade_levels gl ON gl.id = c.grade_level_id
      LEFT JOIN fee_invoices fi ON fi.student_id = s.id AND fi.status != 'paid'
      WHERE c.form_teacher_id = $1 AND s.is_active = true
      ORDER BY s.last_name, s.first_name
    `, [staffId]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, grade_level_id, capacity } = req.body;
    if (!name || !grade_level_id) return res.status(400).json({ error: 'Name and grade level are required' });

    const yearRes = await pool.query('SELECT id FROM academic_years WHERE school_id=$1 AND is_current=true', [req.user.school_id]);
    const result = await pool.query(`
      INSERT INTO classes (school_id, grade_level_id, name, academic_year_id, capacity)
      VALUES ($1,$2,$3,$4,$5) RETURNING *
    `, [req.user.school_id, grade_level_id, name, yearRes.rows[0]?.id, parseInt(capacity) || 40]);
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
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
    const result = await pool.query(
      'SELECT * FROM academic_years WHERE school_id=$1 ORDER BY start_date DESC',
      [req.user.school_id]
    );
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/classes/academic-years — starts a new academic year: copies every
// class section from the outgoing current year into the new one (same grade
// level, name, capacity, form teacher) so there's somewhere to promote
// students into, then makes the new year current.
router.post('/academic-years', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { name, start_date, end_date } = req.body;
    if (!name || !start_date || !end_date) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'name, start_date and end_date are required' });
    }

    const oldYearRes = await client.query(
      'SELECT id FROM academic_years WHERE school_id=$1 AND is_current=true', [req.user.school_id]
    );
    const oldYearId = oldYearRes.rows[0]?.id || null;

    await client.query('UPDATE academic_years SET is_current=false WHERE school_id=$1', [req.user.school_id]);

    const yearRes = await client.query(`
      INSERT INTO academic_years (school_id, name, start_date, end_date, is_current)
      VALUES ($1,$2,$3,$4,true) RETURNING *
    `, [req.user.school_id, name, start_date, end_date]);
    const newYear = yearRes.rows[0];

    await client.query(`
      INSERT INTO terms (academic_year_id, name, start_date, end_date, is_current)
      VALUES ($1,'Term 1',$2,$3,true)
    `, [newYear.id, start_date, end_date]);

    if (oldYearId) {
      await client.query(`
        INSERT INTO classes (school_id, grade_level_id, name, academic_year_id, capacity, form_teacher_id)
        SELECT school_id, grade_level_id, name, $1, capacity, form_teacher_id
        FROM classes WHERE academic_year_id = $2
      `, [newYear.id, oldYearId]);
    }

    await client.query('COMMIT');
    res.status(201).json(newYear);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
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
// Promotions close out the student's active enrollment(s) and open a fresh one
// in the target class (same call handles "promote to next grade" and "repeat
// the same grade" — the admin just picks a target class in either case).
// Withdrawals close out enrollments and deactivate the student (graduated / left).
router.post('/promote', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { promotions = [], withdrawals = [] } = req.body;

    const termRes = await client.query(`
      SELECT t.id as term_id, t.academic_year_id FROM terms t
      JOIN academic_years ay ON ay.id = t.academic_year_id
      WHERE ay.school_id = $1 AND ay.is_current = true AND t.is_current = true
      LIMIT 1
    `, [req.user.school_id]);
    const currentTerm = termRes.rows[0];
    if (!currentTerm) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'No current academic year/term set up' });
    }

    for (const p of promotions) {
      if (!p.student_id || !p.target_class_id) continue;

      const ownsBoth = await client.query(`
        SELECT
          (SELECT 1 FROM students WHERE id = $1 AND school_id = $3) as owns_student,
          (SELECT 1 FROM classes WHERE id = $2 AND school_id = $3) as owns_class
      `, [p.student_id, p.target_class_id, req.user.school_id]);
      if (!ownsBoth.rows[0]?.owns_student || !ownsBoth.rows[0]?.owns_class) continue;

      await client.query(
        `UPDATE enrollments e SET status='completed' FROM students s WHERE e.student_id=$1 AND e.status='active' AND e.student_id = s.id AND s.school_id = $2`,
        [p.student_id, req.user.school_id]
      );
      await client.query(`
        INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id, status)
        VALUES ($1,$2,$3,$4,'active')
        ON CONFLICT (student_id, class_id, academic_year_id) DO UPDATE SET status='active'
      `, [p.student_id, p.target_class_id, currentTerm.academic_year_id, currentTerm.term_id]);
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

// GET /api/classes/terms?academic_year_id= — list terms (scoped by school via join)
router.get('/terms', async (req, res) => {
  try {
    const { academic_year_id } = req.query;
    const params = [req.user.school_id];
    const filter = academic_year_id ? ` AND t.academic_year_id=$${params.push(academic_year_id)}` : '';
    const result = await pool.query(`
      SELECT t.*, ay.name as year_name, ay.id as academic_year_id
      FROM terms t
      JOIN academic_years ay ON ay.id = t.academic_year_id
      WHERE ay.school_id=$1${filter}
      ORDER BY ay.start_date DESC, t.start_date
    `, params);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/classes/terms
router.post('/terms', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { academic_year_id, name, start_date, end_date } = req.body;
    if (!academic_year_id || !name || !start_date || !end_date)
      return res.status(400).json({ error: 'academic_year_id, name, start_date and end_date are required' });
    const yearCheck = await pool.query('SELECT id FROM academic_years WHERE id=$1 AND school_id=$2', [academic_year_id, req.user.school_id]);
    if (!yearCheck.rows[0]) return res.status(404).json({ error: 'Academic year not found' });
    const result = await pool.query(
      'INSERT INTO terms (academic_year_id, name, start_date, end_date, is_current) VALUES ($1,$2,$3,$4,false) RETURNING *',
      [academic_year_id, name, start_date, end_date]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// PUT /api/classes/terms/:id
router.put('/terms/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, start_date, end_date } = req.body;
    const result = await pool.query(`
      UPDATE terms t SET name=$1, start_date=$2, end_date=$3
      FROM academic_years ay
      WHERE t.id=$4 AND t.academic_year_id=ay.id AND ay.school_id=$5
      RETURNING t.*
    `, [name, start_date, end_date, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Term not found' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// PUT /api/classes/terms/:id/set-current — unsets all other terms in same year first
router.put('/terms/:id/set-current', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const termRes = await client.query(`
      SELECT t.academic_year_id FROM terms t
      JOIN academic_years ay ON ay.id = t.academic_year_id
      WHERE t.id=$1 AND ay.school_id=$2
    `, [req.params.id, req.user.school_id]);
    if (!termRes.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Term not found' }); }
    await client.query('UPDATE terms SET is_current=false WHERE academic_year_id=$1', [termRes.rows[0].academic_year_id]);
    const result = await client.query('UPDATE terms SET is_current=true WHERE id=$1 RETURNING *', [req.params.id]);
    await client.query('COMMIT');
    res.json(result.rows[0]);
  } catch (err) { await client.query('ROLLBACK'); res.status(500).json({ error: 'Server error' }); }
  finally { client.release(); }
});

// DELETE /api/classes/terms/:id
router.delete('/terms/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      DELETE FROM terms t USING academic_years ay
      WHERE t.id=$1 AND t.academic_year_id=ay.id AND ay.school_id=$2
      RETURNING t.id
    `, [req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Term not found' });
    res.json({ message: 'Term deleted' });
  } catch (err) {
    if (err.code === '23503') return res.status(409).json({ error: 'Cannot delete — assessments or fee records reference this term' });
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
