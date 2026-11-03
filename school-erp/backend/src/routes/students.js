const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess, checkFinancialPermission } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');

router.use(authenticate);

// GET /api/students — list all students for school
router.get('/', async (req, res) => {
  try {
    const { search, grade, status, class_id, page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;
    const canSeeBalance = await checkFinancialPermission(req, 'fees.view').catch(() => false);
    let query = `
      SELECT s.*, gl.name as grade_name, c.name as class_name,
             u.email, u.is_active as portal_active
             ${canSeeBalance ? `, (SELECT SUM(fi.amount_due - fi.amount_paid) FROM fee_invoices fi WHERE fi.student_id = s.id) AS balance` : ''}
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      LEFT JOIN users u ON u.id = s.user_id
      WHERE s.school_id = $1
    `;
    const params = [req.user.school_id];

    if (search) {
      params.push(`%${search}%`);
      query += ` AND (s.first_name ILIKE $${params.length} OR s.last_name ILIKE $${params.length} OR s.student_number ILIKE $${params.length})`;
    }
    if (grade) {
      params.push(grade);
      query += ` AND gl.name = $${params.length}`;
    }
    if (class_id) {
      params.push(class_id);
      query += ` AND c.id = $${params.length}`;
    }
    if (status) {
      params.push(status === 'active');
      query += ` AND s.is_active = $${params.length}`;
    }

    query += ` ORDER BY s.last_name, s.first_name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    const result = await pool.query(query, params);

    // Build a count query matching the same filters (without LIMIT/OFFSET)
    let countQuery = `SELECT COUNT(*) FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      WHERE s.school_id = $1`;
    const countParams = [req.user.school_id];
    if (search) { countParams.push(`%${search}%`); countQuery += ` AND (s.first_name ILIKE $${countParams.length} OR s.last_name ILIKE $${countParams.length} OR s.student_number ILIKE $${countParams.length})`; }
    if (grade) { countParams.push(grade); countQuery += ` AND gl.name = $${countParams.length}`; }
    if (class_id) { countParams.push(class_id); countQuery += ` AND c.id = $${countParams.length}`; }
    if (status) { countParams.push(status === 'active'); countQuery += ` AND s.is_active = $${countParams.length}`; }

    const countResult = await pool.query(countQuery, countParams);

    res.json({ students: result.rows, total: parseInt(countResult.rows[0].count), total_filtered: parseInt(countResult.rows[0].count), page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/students/me — the logged-in student's own record
router.get('/me', authorize('student'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT s.*, gl.name as grade_name, c.name as class_name, c.id as class_id
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      WHERE s.user_id = $1
    `, [req.user.id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Student record not found' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/students/:id
router.get('/:id', requireStudentAccess(), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT s.*, gl.name as grade_name, c.name as class_name, c.id as class_id,
             u.email
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      LEFT JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.school_id = $2
    `, [req.params.id, req.user.school_id]);

    if (!result.rows[0]) return res.status(404).json({ error: 'Student not found' });

    // Get parents
    const parents = await pool.query(`
      SELECT p.*, psl.relationship FROM parents p
      JOIN parent_student_links psl ON psl.parent_id = p.id
      WHERE psl.student_id = $1
    `, [req.params.id]);

    res.json({ ...result.rows[0], parents: parents.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/students
router.post('/', authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const {
      first_name, last_name, gender, date_of_birth, address, admission_date, class_id, house, email, password, photo_url,
      blood_type, allergies, medical_conditions, medications, emergency_contact_name, emergency_contact_phone, medical_notes,
    } = req.body;

    // Generate student number — use MAX of the trailing sequence so gaps from
    // permanent deletes never produce a duplicate.
    const seqRes = await client.query(
      `SELECT COALESCE(MAX((regexp_match(student_number, E'-(\\\\d+)$'))[1]::int), 0) + 1 AS next_seq
       FROM students WHERE school_id = $1`,
      [req.user.school_id]
    );
    const num = String(seqRes.rows[0].next_seq).padStart(4, '0');
    const student_number = `STU-${new Date().getFullYear()}-${num}`;

    let user_id = null;
    if (email && password) {
      const bcrypt = require('bcryptjs');
      const normalEmail = email.toLowerCase().trim();
      const hash = await bcrypt.hash(password, 10);
      const existingUser = await client.query(
        'SELECT u.id, u.role, s.first_name, s.last_name, s.is_active FROM users u LEFT JOIN students s ON s.user_id = u.id WHERE LOWER(u.email) = $1 AND u.school_id = $2',
        [normalEmail, req.user.school_id]
      );
      if (existingUser.rows[0]) {
        await client.query('ROLLBACK');
        const existing = existingUser.rows[0];
        if (existing.role === 'student' && existing.first_name) {
          const status = existing.is_active === false ? 'archived' : 'active';
          return res.status(409).json({ error: `That email already belongs to ${status} student ${existing.first_name} ${existing.last_name}. Leave the Portal Email blank to skip portal setup, or use a different email.` });
        }
        return res.status(409).json({ error: `That email is already registered (as ${existing.role}). Leave the Portal Email blank to skip portal setup, or use a different email.` });
      }
      const userRes = await client.query(
        'INSERT INTO users (school_id, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id',
        [req.user.school_id, normalEmail, hash, 'student']
      );
      user_id = userRes.rows[0].id;
    }

    const studentRes = await client.query(`
      INSERT INTO students (
        user_id, school_id, student_number, first_name, last_name, gender, date_of_birth, address, admission_date, house, photo_url,
        blood_type, allergies, medical_conditions, medications, emergency_contact_name, emergency_contact_phone, medical_notes
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *
    `, [
      user_id, req.user.school_id, student_number, first_name, last_name, gender, date_of_birth, address, admission_date || new Date(), house||null, photo_url || null,
      blood_type || null, allergies || null, medical_conditions || null, medications || null, emergency_contact_name || null, emergency_contact_phone || null, medical_notes || null,
    ]);

    if (class_id) {
      const yearRes = await client.query('SELECT id FROM academic_years WHERE school_id = $1 AND is_current = true', [req.user.school_id]);
      const academicYearId = yearRes.rows[0]?.id || null;
      if (academicYearId) {
        const termRes = await client.query('SELECT id FROM terms WHERE academic_year_id = $1 AND is_current = true', [academicYearId]);
        await client.query(
          'INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id) VALUES ($1,$2,$3,$4)',
          [studentRes.rows[0].id, class_id, academicYearId, termRes.rows[0]?.id || null]
        );
      }
    }

    await client.query('COMMIT');
    res.status(201).json(studentRes.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    if (err.code === '23505') {
      if (err.detail?.includes('email') || err.constraint?.includes('email')) {
        return res.status(409).json({ error: 'That email is already in use. Leave the Portal Email blank to skip portal setup, or use a different email.' });
      }
      if (err.detail?.includes('student_number') || err.constraint?.includes('student_number')) {
        return res.status(409).json({ error: 'Student number conflict — please try submitting again.' });
      }
      return res.status(409).json({ error: 'A duplicate record was detected. Please try again.' });
    }
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// PUT /api/students/:id
router.put('/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const {
      first_name, last_name, gender, date_of_birth, address, house, is_active, photo_url,
      blood_type, allergies, medical_conditions, medications, emergency_contact_name, emergency_contact_phone, medical_notes,
    } = req.body;

    const before = await pool.query('SELECT * FROM students WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    if (!before.rows[0]) return res.status(404).json({ error: 'Student not found' });

    const result = await pool.query(`
      UPDATE students SET first_name=$1, last_name=$2, gender=$3, date_of_birth=$4, address=$5, house=$6, is_active=$7,
        photo_url = COALESCE($10, photo_url),
        blood_type=$11, allergies=$12, medical_conditions=$13, medications=$14,
        emergency_contact_name=$15, emergency_contact_phone=$16, medical_notes=$17
      WHERE id=$8 AND school_id=$9 RETURNING *
    `, [
      first_name, last_name, gender, date_of_birth, address, house||null, is_active, req.params.id, req.user.school_id, photo_url,
      blood_type || null, allergies || null, medical_conditions || null, medications || null, emergency_contact_name || null, emergency_contact_phone || null, medical_notes || null,
    ]);

    logAudit(req, {
      action: 'update', entityType: 'student', entityId: req.params.id,
      entityLabel: `${result.rows[0].first_name} ${result.rows[0].last_name}`,
      before: before.rows[0], after: result.rows[0],
    });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/students/:id/permanent — hard delete (only allowed on archived students)
router.delete('/:id/permanent', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const student = (await client.query('SELECT * FROM students WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id])).rows[0];
    if (!student) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Student not found' }); }
    if (student.is_active) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Archive the student before permanently deleting them.' }); }

    // Delete all associated records (order matters — children before parents)
    await client.query('DELETE FROM grades WHERE student_id=$1', [req.params.id]);
    await client.query('DELETE FROM homework_submissions WHERE student_id=$1', [req.params.id]);
    await client.query('DELETE FROM attendance_records WHERE student_id=$1', [req.params.id]);
    await client.query('DELETE FROM book_loans WHERE student_id=$1', [req.params.id]);
    await client.query('DELETE FROM payment_transactions WHERE student_id=$1', [req.params.id]);
    await client.query('DELETE FROM fee_payments WHERE student_id=$1', [req.params.id]);
    await client.query('DELETE FROM fee_invoices WHERE student_id=$1', [req.params.id]);
    await client.query('DELETE FROM enrollments WHERE student_id=$1', [req.params.id]);
    await client.query('DELETE FROM parent_student_links WHERE student_id=$1', [req.params.id]);
    await client.query('DELETE FROM student_transport WHERE student_id=$1', [req.params.id]);
    // Null out the admissions link (keep the application record itself)
    await client.query('UPDATE admissions SET student_id=NULL WHERE student_id=$1', [req.params.id]);
    if (student.user_id) await client.query('DELETE FROM users WHERE id=$1', [student.user_id]);
    await client.query('DELETE FROM students WHERE id=$1', [req.params.id]);

    logAudit(req, { action: 'permanent_delete', entityType: 'student', entityId: req.params.id, entityLabel: `${student.first_name} ${student.last_name}` });
    await client.query('COMMIT');
    res.json({ message: 'Student permanently deleted' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[permanent-delete-student]', err);
    res.status(500).json({ error: err.message || 'Server error' });
  } finally {
    client.release();
  }
});

// DELETE /api/students/:id — soft delete (archive). Keeps all fee/grade/attendance
// history intact; the student just drops out of active lists until restored.
router.delete('/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE students SET is_active = false, archived_at = NOW() WHERE id = $1 AND school_id = $2 RETURNING *`,
      [req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Student not found' });
    logAudit(req, {
      action: 'archive', entityType: 'student', entityId: req.params.id,
      entityLabel: `${result.rows[0].first_name} ${result.rows[0].last_name}`,
    });
    res.json({ message: 'Student archived', student: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/students/:id/enroll — change the student's current class
router.post('/:id/enroll', authorize('admin', 'super_admin'), async (req, res) => {
  const { class_id } = req.body;
  if (!class_id) return res.status(400).json({ error: 'class_id is required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const studentRes = await client.query('SELECT * FROM students WHERE id=$1 AND school_id=$2', [req.params.id, req.user.school_id]);
    const student = studentRes.rows[0];
    if (!student) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Student not found' }); }

    // Update class_id on student record directly
    await client.query('UPDATE students SET class_id=$1 WHERE id=$2', [class_id, student.id]);

    // Update existing active enrollment or create one if a current year exists
    const yearRes = await client.query('SELECT id FROM academic_years WHERE school_id=$1 AND is_current=true', [req.user.school_id]);
    const academicYearId = yearRes.rows[0]?.id || null;
    if (academicYearId) {
      const existing = await client.query(
        'SELECT id FROM enrollments WHERE student_id=$1 AND academic_year_id=$2',
        [student.id, academicYearId]
      );
      if (existing.rows[0]) {
        await client.query('UPDATE enrollments SET class_id=$1 WHERE id=$2', [class_id, existing.rows[0].id]);
      } else {
        const termRes = await client.query('SELECT id FROM terms WHERE academic_year_id=$1 AND is_current=true', [academicYearId]);
        await client.query(
          'INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id) VALUES ($1,$2,$3,$4)',
          [student.id, class_id, academicYearId, termRes.rows[0]?.id || null]
        );
      }
    }

    await client.query('COMMIT');
    res.json({ success: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: err.detail || err.message || 'Server error' });
  } finally {
    client.release();
  }
});

// POST /api/students/:id/restore
router.post('/:id/restore', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE students SET is_active = true, archived_at = NULL WHERE id = $1 AND school_id = $2 RETURNING *`,
      [req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Student not found' });
    logAudit(req, {
      action: 'restore', entityType: 'student', entityId: req.params.id,
      entityLabel: `${result.rows[0].first_name} ${result.rows[0].last_name}`,
    });
    res.json({ message: 'Student restored', student: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/students/:id/profile — bundles everything a profile view needs into one call
router.get('/:id/profile', requireStudentAccess(), async (req, res) => {
  try {
    const id = req.params.id;

    const studentRes = await pool.query(`
      SELECT s.*, gl.name as grade_name, c.name as class_name, c.id as class_id, u.email
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      LEFT JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.school_id = $2
    `, [id, req.user.school_id]);
    const student = studentRes.rows[0];
    if (!student) return res.status(404).json({ error: 'Student not found' });

    const canSeeFees = await checkFinancialPermission(req, 'fees.view').catch(() => false);

    const [parents, attendance, grades, transport, feesData] = await Promise.all([
      pool.query(`SELECT p.*, psl.relationship, psl.is_primary FROM parents p JOIN parent_student_links psl ON psl.parent_id = p.id WHERE psl.student_id = $1`, [id]),
      pool.query(`
        SELECT COUNT(*) FILTER (WHERE status = 'present') as present, COUNT(*) FILTER (WHERE status = 'absent') as absent,
               COUNT(*) FILTER (WHERE status = 'late') as late, COUNT(*) as total,
               ROUND(COUNT(*) FILTER (WHERE status IN ('present','late')) * 100.0 / NULLIF(COUNT(*),0), 1) as rate
        FROM attendance_records WHERE student_id = $1
      `, [id]),
      pool.query(`
        SELECT sub.name as subject, ROUND(AVG(g.score * 100.0 / a.max_score), 1) as average, COUNT(g.id) as assessment_count
        FROM grades g JOIN assessments a ON a.id = g.assessment_id JOIN subjects sub ON sub.id = a.subject_id
        WHERE g.student_id = $1 GROUP BY sub.name ORDER BY sub.name
      `, [id]),
      pool.query(`
        SELECT st.route_id, br.name as route_name, rs.name as stop_name, v.plate_number
        FROM student_transport st
        LEFT JOIN bus_routes br ON br.id = st.route_id
        LEFT JOIN route_stops rs ON rs.id = st.stop_id
        LEFT JOIN vehicles v ON v.id = br.vehicle_id
        WHERE st.student_id = $1
      `, [id]),
      canSeeFees
        ? Promise.all([
            pool.query(`SELECT fi.*, t.name as term_name FROM fee_invoices fi LEFT JOIN terms t ON t.id = fi.term_id WHERE fi.student_id = $1 ORDER BY fi.created_at DESC`, [id]),
            pool.query(`SELECT fp.* FROM fee_payments fp WHERE fp.student_id = $1 ORDER BY fp.payment_date DESC LIMIT 10`, [id]),
          ])
        : Promise.resolve(null),
    ]);

    const responseBody = {
      student,
      parents: parents.rows,
      attendance: attendance.rows[0],
      grades: grades.rows,
      transport: transport.rows[0] || null,
    };

    if (canSeeFees && feesData) {
      const [invoices, payments] = feesData;
      const balance = invoices.rows.reduce((sum, inv) => sum + (parseFloat(inv.amount_due) - parseFloat(inv.amount_paid)), 0);
      responseBody.fees = { invoices: invoices.rows, payments: payments.rows, balance };
    }

    res.json(responseBody);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/students/parent-lookup?email=xxx — check if a parent already exists (for form auto-fill)
router.get('/parent-lookup', authorize('admin', 'super_admin'), async (req, res) => {
  const { email } = req.query;
  if (!email) return res.json({ found: false });
  try {
    const result = await pool.query(
      'SELECT first_name, last_name, phone, user_id FROM parents WHERE school_id = $1 AND LOWER(email) = LOWER($2)',
      [req.user.school_id, email.trim()]
    );
    if (result.rows[0]) {
      const p = result.rows[0];
      return res.json({ found: true, first_name: p.first_name, last_name: p.last_name, phone: p.phone || '', has_portal: !!p.user_id });
    }
    res.json({ found: false });
  } catch (err) {
    res.status(500).json({ found: false });
  }
});

// POST /api/students/:id/link-parent — find-or-create a guardian and link them
router.post('/:id/link-parent', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { first_name, last_name, phone, relationship, password } = req.body;
    const email = (req.body.email || '').toLowerCase().trim();
    if (!email || !first_name || !last_name) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'email, first_name and last_name are required' });
    }

    const studentRes = await client.query('SELECT id FROM students WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    if (!studentRes.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Student not found' });
    }

    let parent = (await client.query('SELECT * FROM parents WHERE school_id = $1 AND LOWER(email) = $2', [req.user.school_id, email])).rows[0];

    // Helper: find-or-create the user account for this parent email
    const ensureParentUser = async () => {
      const existingUser = await client.query(
        'SELECT id, role FROM users WHERE LOWER(email) = $1 AND school_id = $2',
        [email, req.user.school_id]
      );
      if (existingUser.rows[0]) {
        if (existingUser.rows[0].role === 'student') {
          await client.query('ROLLBACK');
          return { error: 'That email is already registered as a student portal account. Please use a different email address for this parent.' };
        }
        if (existingUser.rows[0].role !== 'parent') {
          await client.query('UPDATE users SET role=$1 WHERE id=$2', ['parent', existingUser.rows[0].id]);
        }
        return { id: existingUser.rows[0].id };
      }
      const bcrypt = require('bcryptjs');
      const hash = await bcrypt.hash(password, 10);
      const userRes = await client.query(
        'INSERT INTO users (school_id, email, password_hash, role, first_name, last_name, phone) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [req.user.school_id, email, hash, 'parent', first_name, last_name, phone || null]
      );
      return { id: userRes.rows[0].id };
    };

    if (!parent) {
      let user_id = null;
      if (password) {
        const result = await ensureParentUser();
        if (result.error) return res.status(409).json({ error: result.error });
        user_id = result.id;
      }
      const parentRes = await client.query(
        'INSERT INTO parents (user_id, school_id, first_name, last_name, phone, email) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
        [user_id, req.user.school_id, first_name, last_name, phone || null, email]
      );
      parent = parentRes.rows[0];
    } else if (password && !parent.user_id) {
      // Parent record exists but has no portal account yet — create one and link it
      const result = await ensureParentUser();
      if (result.error) return res.status(409).json({ error: result.error });
      await client.query('UPDATE parents SET user_id=$1 WHERE id=$2', [result.id, parent.id]);
      parent = { ...parent, user_id: result.id };
    } else if (password && parent.user_id) {
      // Parent already has portal access — just update the password
      const bcrypt = require('bcryptjs');
      const hash = await bcrypt.hash(password, 10);
      await client.query('UPDATE users SET password_hash=$1 WHERE id=$2', [hash, parent.user_id]);
    }

    await client.query(
      `INSERT INTO parent_student_links (parent_id, student_id, relationship) VALUES ($1,$2,$3) ON CONFLICT (parent_id, student_id) DO NOTHING`,
      [parent.id, req.params.id, relationship || 'guardian']
    );

    await client.query('COMMIT');
    res.status(201).json(parent);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// POST /api/students/:id/portal-access — create or update student's portal login
router.post('/:id/portal-access', authorize('admin', 'super_admin'), async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const studentRes = await client.query(
      'SELECT * FROM students WHERE id = $1 AND school_id = $2',
      [req.params.id, req.user.school_id]
    );
    const student = studentRes.rows[0];
    if (!student) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Student not found' }); }

    const hash = await bcrypt.hash(password, 10);

    if (student.user_id) {
      await client.query('UPDATE users SET email=$1, password_hash=$2 WHERE id=$3', [email, hash, student.user_id]);
    } else {
      const existing = await client.query('SELECT id FROM users WHERE school_id=$1 AND email=$2', [req.user.school_id, email]);
      if (existing.rows[0]) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'That email is already used by another portal account' }); }
      const userRes = await client.query(
        'INSERT INTO users (school_id, email, password_hash, role, first_name, last_name) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [req.user.school_id, email, hash, 'student', student.first_name, student.last_name]
      );
      await client.query('UPDATE students SET user_id=$1 WHERE id=$2', [userRes.rows[0].id, student.id]);
    }

    await client.query('COMMIT');
    res.json({ success: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// POST /api/students/:studentId/link-parent/:parentId/portal-access — grant portal access to existing parent
router.post('/:studentId/link-parent/:parentId/portal-access', authorize('admin', 'super_admin'), async (req, res) => {
  const { password } = req.body;
  if (!password || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const parentRes = await client.query(
      `SELECT p.* FROM parents p
       JOIN parent_student_links psl ON psl.parent_id = p.id
       WHERE p.id = $1 AND p.school_id = $2 AND psl.student_id = $3`,
      [req.params.parentId, req.user.school_id, req.params.studentId]
    );
    const parent = parentRes.rows[0];
    if (!parent) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Parent not found' }); }

    const hash = await bcrypt.hash(password, 10);

    if (parent.user_id) {
      await client.query('UPDATE users SET password_hash=$1 WHERE id=$2', [hash, parent.user_id]);
    } else {
      const existing = await client.query('SELECT id FROM users WHERE school_id=$1 AND email=$2', [req.user.school_id, parent.email]);
      if (existing.rows[0]) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'That email is already used by another portal account' }); }
      const userRes = await client.query(
        'INSERT INTO users (school_id, email, password_hash, role, first_name, last_name) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [req.user.school_id, parent.email, hash, 'parent', parent.first_name, parent.last_name]
      );
      await client.query('UPDATE parents SET user_id=$1 WHERE id=$2', [userRes.rows[0].id, parent.id]);
    }

    await client.query('COMMIT');
    res.json({ success: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// DELETE /api/students/:id/link-parent/:parentId
router.delete('/:id/link-parent/:parentId', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      DELETE FROM parent_student_links psl USING students s
      WHERE psl.student_id = $1 AND psl.parent_id = $2 AND psl.student_id = s.id AND s.school_id = $3
    `, [req.params.id, req.params.parentId, req.user.school_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Link not found' });
    res.json({ message: 'Guardian unlinked' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/students/:id/attendance-summary
router.get('/:id/attendance-summary', requireStudentAccess(), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'present') as present,
        COUNT(*) FILTER (WHERE status = 'absent') as absent,
        COUNT(*) FILTER (WHERE status = 'late') as late,
        COUNT(*) as total,
        ROUND(COUNT(*) FILTER (WHERE status IN ('present','late')) * 100.0 / NULLIF(COUNT(*),0), 1) as rate
      FROM attendance_records WHERE student_id = $1
    `, [req.params.id]);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
