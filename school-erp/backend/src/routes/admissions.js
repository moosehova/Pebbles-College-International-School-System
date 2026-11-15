const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');
router.use(authenticate);

router.get('/', async (req, res) => {
  try {
    const { status } = req.query;
    let q = 'SELECT * FROM admissions WHERE school_id=$1';
    const p = [req.user.school_id];
    if (status) { p.push(status); q += ` AND status=$${p.length}`; }
    q += ' ORDER BY applied_at DESC';
    const result = await pool.query(q, p);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/', async (req, res) => {
  try {
    const { first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school } = req.body;
    const result = await pool.query(`INSERT INTO admissions (school_id,first_name,last_name,date_of_birth,gender,grade_applied,parent_name,parent_phone,parent_email,previous_school) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [req.user.school_id, first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school]);
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// PUT /api/admissions/:id/status — approving (for the first time) converts the
// application into a real student record, and links/creates a guardian.
router.put('/:id/status', authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { status, notes, class_id } = req.body;

    const admissionRes = await client.query('SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE', [req.params.id, req.user.school_id]);
    const admission = admissionRes.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }

    let student = null;
    if (status === 'approved' && !admission.student_id) {
      const seqRes = await client.query("SELECT nextval('student_number_seq')");
      const num = String(seqRes.rows[0].nextval).padStart(4, '0');
      const student_number = `STU-${new Date().getFullYear()}-${num}`;

      const studentRes = await client.query(`
        INSERT INTO students (school_id, student_number, first_name, last_name, gender, date_of_birth, admission_date, class_id)
        VALUES ($1,$2,$3,$4,$5,$6,NOW(),$7) RETURNING *
      `, [req.user.school_id, student_number, admission.first_name, admission.last_name, admission.gender || null, admission.date_of_birth || null, class_id || null]);
      student = studentRes.rows[0];

      if (class_id) {
        const yearRes = await client.query('SELECT id FROM academic_years WHERE school_id=$1 AND is_current=true', [req.user.school_id]);
        const academicYearId = yearRes.rows[0]?.id ?? null;
        if (academicYearId) {
          const termRes = await client.query('SELECT id FROM terms WHERE academic_year_id=$1 AND is_current=true', [academicYearId]);
          await client.query(
            'INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id) VALUES ($1,$2,$3,$4)',
            [student.id, class_id, academicYearId, termRes.rows[0]?.id ?? null]
          );
        }
      }

      // Link to the guardian record. Priority:
      // 1. If the application came from the portal, use the parent_user_id FK
      //    so we find the right record even if parent_email differs.
      // 2. Fall back to email match for legacy/staff-entered applications.
      // 3. Create a contact-only record only when no existing record is found.
      if (admission.parent_user_id || admission.parent_email || admission.parent_name) {
        let parentId = null;
        if (admission.parent_user_id) {
          const byUser = await client.query('SELECT id FROM parents WHERE school_id=$1 AND user_id=$2', [req.user.school_id, admission.parent_user_id]);
          if (byUser.rows[0]) parentId = byUser.rows[0].id;
        }
        if (!parentId && admission.parent_email) {
          const existing = await client.query('SELECT id FROM parents WHERE school_id=$1 AND email=$2', [req.user.school_id, admission.parent_email]);
          if (existing.rows[0]) parentId = existing.rows[0].id;
        }
        if (!parentId) {
          const nameParts = (admission.parent_name || 'Parent Guardian').trim().split(/\s+/);
          const pFirst = nameParts[0];
          const pLast = nameParts.slice(1).join(' ') || '—';
          const parentRes = await client.query(
            'INSERT INTO parents (school_id, first_name, last_name, phone, email) VALUES ($1,$2,$3,$4,$5) RETURNING id',
            [req.user.school_id, pFirst, pLast, admission.parent_phone || null, admission.parent_email || null]
          );
          parentId = parentRes.rows[0].id;
        }
        await client.query(
          `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary) VALUES ($1,$2,'guardian',true)
           ON CONFLICT (parent_id, student_id) DO NOTHING`,
          [parentId, student.id]
        );
      }
    }

    const result = await client.query(`
      UPDATE admissions SET status=$1, notes=$2, reviewed_by=$3, reviewed_at=NOW(), student_id=COALESCE(student_id,$4)
      WHERE id=$5 AND school_id=$6 RETURNING *
    `, [status, notes || null, req.user.id, student?.id || null, req.params.id, req.user.school_id]);

    await client.query('COMMIT');
    logAudit(req, {
      action: status, entityType: 'admission', entityId: req.params.id,
      entityLabel: `${admission.first_name} ${admission.last_name}`,
      before: { status: admission.status }, after: { status, student_id: student?.id },
    });
    res.json({ ...result.rows[0], student });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Admissions enroll error:', err.message, err.detail || '');
    res.status(500).json({ error: err.detail || err.message || 'Server error' });
  } finally {
    client.release();
  }
});

module.exports = router;
