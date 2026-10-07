const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess } = require('../middleware/auth');

router.use(authenticate);

// GET /api/homework?class_id=&term_id=&subject_id=&type= — admin/teacher list
router.get('/', async (req, res) => {
  const { role, base_portal } = req.user;
  if (!['admin', 'super_admin', 'teacher'].includes(role) && !['admin', 'super_admin', 'teacher'].includes(base_portal)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  try {
    const { class_id, term_id, subject_id, type } = req.query;
    const result = await pool.query(`
      SELECT h.*,
             c.name as class_name,
             sub.name as subject_name,
             t.name as term_name,
             st.first_name || ' ' || st.last_name as teacher_name,
             COUNT(DISTINCT e.student_id) as total_students,
             COUNT(DISTINCT hs.id) FILTER (WHERE hs.status IN ('submitted','late','reviewed')) as submitted_count
      FROM homework h
      JOIN classes c ON c.id = h.class_id
      LEFT JOIN subjects sub ON sub.id = h.subject_id
      LEFT JOIN terms t ON t.id = h.term_id
      LEFT JOIN staff st ON st.id = h.staff_id
      LEFT JOIN enrollments e ON e.class_id = h.class_id
      LEFT JOIN homework_submissions hs ON hs.homework_id = h.id
      WHERE h.school_id = $1
        AND ($2::uuid IS NULL OR h.class_id = $2)
        AND ($3::uuid IS NULL OR h.term_id = $3)
        AND ($4::uuid IS NULL OR h.subject_id = $4)
        AND ($5::text IS NULL OR h.type = $5)
      GROUP BY h.id, c.name, sub.name, t.name, st.first_name, st.last_name
      ORDER BY h.due_date DESC NULLS LAST, h.created_at DESC
    `, [req.user.school_id, class_id || null, term_id || null, subject_id || null, type || null]);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/homework — create; auto-seeds submission stubs for enrolled students
router.post('/', authorize('admin', 'super_admin', 'teacher'), async (req, res) => {
  try {
    const { class_id, subject_id, term_id, title, description, type, due_date, status, attachment_url, attachment_name } = req.body;
    if (!class_id || !title) return res.status(400).json({ error: 'class_id and title are required' });

    const staffRes = await pool.query('SELECT id FROM staff WHERE user_id = $1', [req.user.id]);
    const staff_id = staffRes.rows[0]?.id || null;

    const result = await pool.query(`
      INSERT INTO homework
        (school_id, class_id, subject_id, term_id, staff_id, title, description, type, due_date, status, attachment_url, attachment_name)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *
    `, [req.user.school_id, class_id, subject_id || null, term_id || null, staff_id, title,
        description || null, type || 'homework', due_date || null, status || 'active',
        attachment_url || null, attachment_name || null]);

    await pool.query(`
      INSERT INTO homework_submissions (homework_id, student_id, status)
      SELECT $1, e.student_id, 'not_submitted'
      FROM enrollments e WHERE e.class_id = $2
      ON CONFLICT (homework_id, student_id) DO NOTHING
    `, [result.rows[0].id, class_id]);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[homework list]', err);
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

// GET /api/homework/for-student/:studentId — homework for a student's class (student/parent/teacher/admin)
// MUST be registered before /:id to avoid Express matching "for-student" as :id
router.get('/for-student/:studentId', requireStudentAccess('studentId'), async (req, res) => {
  try {
    const { term_id, type } = req.query;
    const result = await pool.query(`
      SELECT h.*,
             sub.name as subject_name,
             t.name as term_name,
             st.first_name || ' ' || st.last_name as teacher_name,
             hs.status as submission_status,
             hs.teacher_comment
      FROM homework h
      JOIN enrollments e ON e.class_id = h.class_id AND e.student_id = $1
      LEFT JOIN subjects sub ON sub.id = h.subject_id
      LEFT JOIN terms t ON t.id = h.term_id
      LEFT JOIN staff st ON st.id = h.staff_id
      LEFT JOIN homework_submissions hs ON hs.homework_id = h.id AND hs.student_id = $1
      WHERE h.school_id = $2
        AND h.status = 'active'
        AND ($3::uuid IS NULL OR h.term_id = $3)
        AND ($4::text IS NULL OR h.type = $4)
      ORDER BY h.due_date ASC NULLS LAST, h.created_at DESC
    `, [req.params.studentId, req.user.school_id, term_id || null, type || null]);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/homework/:id — detail with submissions (admin/teacher)
router.get('/:id', async (req, res) => {
  const { role, base_portal } = req.user;
  if (!['admin', 'super_admin', 'teacher'].includes(role) && !['admin', 'super_admin', 'teacher'].includes(base_portal)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  try {
    const hwRes = await pool.query(`
      SELECT h.*,
             c.name as class_name,
             sub.name as subject_name,
             t.name as term_name,
             st.first_name || ' ' || st.last_name as teacher_name
      FROM homework h
      JOIN classes c ON c.id = h.class_id
      LEFT JOIN subjects sub ON sub.id = h.subject_id
      LEFT JOIN terms t ON t.id = h.term_id
      LEFT JOIN staff st ON st.id = h.staff_id
      WHERE h.id = $1 AND h.school_id = $2
    `, [req.params.id, req.user.school_id]);
    if (!hwRes.rows[0]) return res.status(404).json({ error: 'Not found' });

    const subsRes = await pool.query(`
      SELECT hs.*, s.first_name, s.last_name, s.student_number
      FROM homework_submissions hs
      JOIN students s ON s.id = hs.student_id
      WHERE hs.homework_id = $1
      ORDER BY s.last_name, s.first_name
    `, [req.params.id]);

    res.json({ ...hwRes.rows[0], submissions: subsRes.rows });
  } catch (err) {
    console.error('[homework detail]', err);
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

// PUT /api/homework/:id — update
router.put('/:id', authorize('admin', 'super_admin', 'teacher'), async (req, res) => {
  try {
    const { title, description, type, due_date, status, subject_id, term_id } = req.body;
    const result = await pool.query(`
      UPDATE homework
      SET title=$1, description=$2, type=$3, due_date=$4, status=$5, subject_id=$6, term_id=$7
      WHERE id=$8 AND school_id=$9 RETURNING *
    `, [title, description || null, type, due_date || null, status,
        subject_id || null, term_id || null, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/homework/:id
router.delete('/:id', authorize('admin', 'super_admin', 'teacher'), async (req, res) => {
  try {
    await pool.query('DELETE FROM homework WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id]);
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/homework/:id/submissions/:studentId — mark submission status + teacher comment
router.put('/:id/submissions/:studentId', authorize('admin', 'super_admin', 'teacher'), async (req, res) => {
  try {
    const { status, teacher_comment } = req.body;
    if (!status) return res.status(400).json({ error: 'status is required' });
    const result = await pool.query(`
      INSERT INTO homework_submissions (homework_id, student_id, status, teacher_comment, reviewed_at)
      VALUES ($1,$2,$3,$4, CASE WHEN $3 = 'reviewed' THEN NOW() ELSE NULL END)
      ON CONFLICT (homework_id, student_id) DO UPDATE SET
        status = $3,
        teacher_comment = $4,
        reviewed_at = CASE WHEN $3 = 'reviewed' THEN NOW() ELSE homework_submissions.reviewed_at END
      RETURNING *
    `, [req.params.id, req.params.studentId, status, teacher_comment || null]);
    res.json(result.rows[0]);
  } catch (err) {
    console.error('[homework submission]', err);
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

module.exports = router;
