const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize, checkFinancialPermission } = require('../middleware/auth');

router.use(authenticate);

// GET /api/dashboard/admin
router.get('/admin', authorize('admin','super_admin'), async (req, res) => {
  try {
    const school_id = req.user.school_id;
    const today = new Date().toISOString().split('T')[0];

    const canSeeFinancials = await checkFinancialPermission(req, 'fees.view').catch(() => false);

    const baseQueries = [
      pool.query('SELECT COUNT(*) FILTER (WHERE is_active) as total, COUNT(*) FILTER (WHERE is_active) as active FROM students WHERE school_id=$1', [school_id]),
      pool.query('SELECT COUNT(*) as total FROM staff WHERE school_id=$1 AND is_active=true', [school_id]),
      pool.query(`SELECT ROUND(COUNT(*) FILTER (WHERE ar.status IN ('present','late')) * 100.0 / NULLIF(COUNT(*),0),1) as rate FROM attendance_records ar JOIN students s ON s.id=ar.student_id WHERE s.school_id=$1 AND ar.date=$2`, [school_id, today]),
      pool.query('SELECT COUNT(*) as unread FROM notices WHERE school_id=$1 AND created_at > NOW() - INTERVAL \'7 days\'', [school_id]),
      pool.query('SELECT COUNT(*) as pending FROM admissions WHERE school_id=$1 AND status=\'pending\'', [school_id]),
    ];

    const [students, staff, attendance, notices, admissions] = await Promise.all(baseQueries);

    const response = {
      total_students: parseInt(students.rows[0].total),
      active_students: parseInt(students.rows[0].active),
      total_staff: parseInt(staff.rows[0].total),
      today_attendance: parseFloat(attendance.rows[0].rate) || 0,
      recent_notices: parseInt(notices.rows[0].unread),
      pending_admissions: parseInt(admissions.rows[0].pending),
    };

    if (canSeeFinancials) {
      const [fees, feeByGrade] = await Promise.all([
        pool.query(`SELECT COALESCE(SUM(amount_due),0) as billed, COALESCE(SUM(amount_paid),0) as collected FROM fee_invoices fi JOIN students s ON s.id=fi.student_id WHERE s.school_id=$1`, [school_id]),
        pool.query(`
          SELECT gl.name as label,
                 COALESCE(SUM(fi.amount_due),0) as billed,
                 COALESCE(SUM(fi.amount_paid),0) as collected
          FROM grade_levels gl
          JOIN classes c ON c.grade_level_id = gl.id
          JOIN enrollments e ON e.class_id = c.id AND e.status = 'active'
          JOIN fee_invoices fi ON fi.student_id = e.student_id
          WHERE gl.school_id = $1
          GROUP BY gl.id, gl.name, gl.sort_order
          HAVING COALESCE(SUM(fi.amount_due),0) > 0
          ORDER BY gl.sort_order
        `, [school_id]),
      ]);
      response.total_billed    = parseFloat(fees.rows[0].billed);
      response.total_collected = parseFloat(fees.rows[0].collected);
      response.fee_by_grade    = feeByGrade.rows.map(g => ({
        label: g.label,
        pct: Math.min(100, Math.round((parseFloat(g.collected) / parseFloat(g.billed)) * 100)),
      }));
    }

    res.json(response);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/dashboard/teacher
router.get('/teacher', authorize('teacher','admin'), async (req, res) => {
  try {
    const staffRes = await pool.query('SELECT id FROM staff WHERE user_id=$1', [req.user.id]);
    const staff_id = staffRes.rows[0]?.id;
    if (!staff_id) return res.status(404).json({ error: 'Staff record not found' });

    const today = new Date().toISOString().split('T')[0];
    const nameRes = await pool.query('SELECT first_name, last_name FROM staff WHERE user_id=$1', [req.user.id]);
    const [classes, students, attendance, homework, recentGrades] = await Promise.all([
      pool.query(`
        SELECT DISTINCT c.id, c.name FROM timetable_slots ts JOIN classes c ON c.id=ts.class_id WHERE ts.staff_id=$1
        UNION
        SELECT c.id, c.name FROM classes c WHERE c.form_teacher_id=$1
      `, [staff_id]),
      pool.query(`SELECT COUNT(DISTINCT s.id) as total FROM classes c JOIN enrollments e ON e.class_id=c.id JOIN students s ON s.id=e.student_id WHERE c.form_teacher_id=$1 AND s.is_active=true`, [staff_id]),
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE ar.status='present') as present_today,
          COUNT(*) FILTER (WHERE ar.status='absent') as absent_today
        FROM attendance_records ar
        JOIN classes c ON c.id=ar.class_id
        WHERE c.form_teacher_id=$1 AND ar.date=$2
      `, [staff_id, today]),
      pool.query(`SELECT COUNT(*) as pending FROM assessments WHERE staff_id=$1 AND date <= $2`, [staff_id, today]),
      pool.query(`
        SELECT s.first_name, s.last_name, g.score, a.max_score, a.title
        FROM grades g
        JOIN assessments a ON a.id=g.assessment_id
        JOIN students s ON s.id=g.student_id
        WHERE a.staff_id=$1
        ORDER BY g.graded_at DESC LIMIT 5
      `, [staff_id]),
    ]);

    const n = nameRes.rows[0];
    res.json({
      teacher_name: n ? `${n.first_name} ${n.last_name}` : null,
      my_classes: classes.rows,
      my_students_count: parseInt(students.rows[0].total) || 0,
      present_today: parseInt(attendance.rows[0].present_today) || 0,
      absent_today: parseInt(attendance.rows[0].absent_today) || 0,
      pending_assessments: parseInt(homework.rows[0].pending) || 0,
      recent_grades: recentGrades.rows,
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/dashboard/parent
router.get('/parent', authorize('parent','admin'), async (req, res) => {
  try {
    let parent_id = (await pool.query(
      'SELECT id FROM parents WHERE user_id=$1 AND school_id=$2',
      [req.user.id, req.user.school_id]
    )).rows[0]?.id;
    if (!parent_id) {
      const uRow = (await pool.query('SELECT email FROM users WHERE id=$1', [req.user.id])).rows[0];
      if (uRow) {
        const pRow = (await pool.query(
          'SELECT id FROM parents WHERE school_id=$1 AND LOWER(email)=LOWER($2)',
          [req.user.school_id, uRow.email]
        )).rows[0];
        if (pRow) {
          parent_id = pRow.id;
          pool.query('UPDATE parents SET user_id=$1 WHERE id=$2 AND (user_id IS NULL OR user_id!=$1)',
            [req.user.id, parent_id]).catch(() => {});
        }
      }
    }
    if (!parent_id) return res.status(404).json({ error: 'Parent record not found' });

    const childrenRes = await pool.query(`
      SELECT s.*, psl.relationship FROM students s
      JOIN parent_student_links psl ON psl.student_id = s.id
      WHERE psl.parent_id = $1
    `, [parent_id]);

    res.json({ children: childrenRes.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/dashboard/admin-officer
router.get('/admin-officer', authorize('admin_officer','admin','super_admin'), async (req, res) => {
  try {
    const school_id = req.user.school_id;
    const today = new Date().toISOString().split('T')[0];

    const [students, admissions, recentAdmissions, notices, attendance] = await Promise.all([
      pool.query('SELECT COUNT(*) as total FROM students WHERE school_id=$1 AND is_active=true', [school_id]),
      pool.query(`SELECT status, COUNT(*) as count FROM admissions WHERE school_id=$1 GROUP BY status`, [school_id]),
      pool.query(`SELECT first_name,last_name,grade_applied,parent_name,parent_phone,status,applied_at FROM admissions WHERE school_id=$1 ORDER BY applied_at DESC LIMIT 6`, [school_id]),
      pool.query(`SELECT id,title,priority,created_at FROM notices WHERE school_id=$1 ORDER BY created_at DESC LIMIT 5`, [school_id]),
      pool.query(`SELECT ROUND(COUNT(*) FILTER (WHERE status IN ('present','late')) * 100.0 / NULLIF(COUNT(*),0),1) as rate FROM attendance_records ar JOIN students s ON s.id=ar.student_id WHERE s.school_id=$1 AND ar.date=$2`, [school_id, today]),
    ]);

    const admissionCounts = { pending: 0, approved: 0, rejected: 0, waitlisted: 0 };
    admissions.rows.forEach(r => { admissionCounts[r.status] = parseInt(r.count); });

    res.json({
      total_students: parseInt(students.rows[0].total),
      admissions: admissionCounts,
      recent_admissions: recentAdmissions.rows,
      recent_notices: notices.rows,
      today_attendance: parseFloat(attendance.rows[0].rate) || 0,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
