const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize, requirePermission } = require('../middleware/auth');

router.use(authenticate, requirePermission('reports.financial'));

const sid = (req) => req.user.school_id;

// ── Meta: filter dropdown data ────────────────────────────────────────────────
router.get('/meta', async (req, res) => {
  try {
    const [grades, years, terms, routes] = await Promise.all([
      pool.query('SELECT id, name FROM grade_levels WHERE school_id=$1 ORDER BY sort_order', [sid(req)]),
      pool.query('SELECT id, name FROM academic_years WHERE school_id=$1 ORDER BY name DESC', [sid(req)]),
      pool.query(`SELECT t.id, t.name, t.start_date, t.end_date, t.is_current, ay.name as year, ay.id as academic_year_id FROM terms t
                  JOIN academic_years ay ON ay.id=t.academic_year_id
                  WHERE ay.school_id=$1 ORDER BY ay.start_date DESC, t.start_date`, [sid(req)]),
      pool.query('SELECT id, name FROM bus_routes WHERE school_id=$1 ORDER BY name', [sid(req)]),
    ]);
    res.json({ grades: grades.rows, years: years.rows, terms: terms.rows, routes: routes.rows });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── Overview: school-wide KPIs ────────────────────────────────────────────────
router.get('/overview', async (req, res) => {
  try {
    const school = sid(req);
    const thirtyDaysAgo = new Date(); thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const start = thirtyDaysAgo.toISOString().split('T')[0];
    const today = new Date().toISOString().split('T')[0];

    const [students, staff, fees, attendance, admissions, byGrade] = await Promise.all([
      pool.query('SELECT COUNT(*) total, COUNT(*) FILTER (WHERE is_active) active FROM students WHERE school_id=$1', [school]),
      pool.query('SELECT COUNT(*) total FROM staff WHERE school_id=$1 AND is_active=true', [school]),
      pool.query(`SELECT COALESCE(SUM(fi.amount_due),0) billed, COALESCE(SUM(fi.amount_paid),0) collected
                  FROM fee_invoices fi JOIN students s ON s.id=fi.student_id WHERE s.school_id=$1`, [school]),
      pool.query(`SELECT COUNT(*) total,
                    COUNT(*) FILTER (WHERE ar.status IN ('present','late')) present
                  FROM attendance_records ar
                  JOIN students s ON s.id=ar.student_id
                  WHERE s.school_id=$1 AND ar.date BETWEEN $2 AND $3`, [school, start, today]),
      pool.query(`SELECT status, COUNT(*) cnt FROM admissions WHERE school_id=$1 GROUP BY status`, [school]),
      pool.query(`SELECT gl.name, gl.sort_order,
                    COUNT(DISTINCT e.student_id) students
                  FROM grade_levels gl
                  LEFT JOIN classes c ON c.grade_level_id=gl.id AND c.school_id=$1
                  LEFT JOIN enrollments e ON e.class_id=c.id AND e.status='active'
                  WHERE gl.school_id=$1
                  GROUP BY gl.id, gl.name, gl.sort_order
                  ORDER BY gl.sort_order`, [school]),
    ]);

    const admMap = {};
    admissions.rows.forEach(r => { admMap[r.status] = parseInt(r.cnt); });
    const att = attendance.rows[0];
    const f = fees.rows[0];

    res.json({
      students: { total: parseInt(students.rows[0].total), active: parseInt(students.rows[0].active) },
      staff: parseInt(staff.rows[0].total),
      fees: {
        billed: parseFloat(f.billed),
        collected: parseFloat(f.collected),
        outstanding: parseFloat(f.billed) - parseFloat(f.collected),
        rate: f.billed > 0 ? Math.round(parseFloat(f.collected) / parseFloat(f.billed) * 100) : 0,
      },
      attendance: {
        total: parseInt(att.total),
        present: parseInt(att.present),
        rate: att.total > 0 ? Math.round(parseInt(att.present) / parseInt(att.total) * 100) : 0,
      },
      admissions: {
        pending: admMap.pending || 0,
        approved: admMap.approved || 0,
        rejected: admMap.rejected || 0,
        waitlisted: admMap.waitlisted || 0,
      },
      byGrade: byGrade.rows,
    });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── Attendance report ─────────────────────────────────────────────────────────
router.get('/attendance', async (req, res) => {
  try {
    const school = sid(req);
    const { start = '', end = '', grade_level_id = '' } = req.query;
    const startDate = start || new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0];
    const endDate = end || new Date().toISOString().split('T')[0];

    // By-class summary
    const byClass = await pool.query(`
      SELECT c.name class_name, gl.name grade_name, gl.sort_order,
             COUNT(*) total,
             COUNT(*) FILTER (WHERE ar.status='present') present,
             COUNT(*) FILTER (WHERE ar.status='absent') absent,
             COUNT(*) FILTER (WHERE ar.status='late') late,
             COUNT(*) FILTER (WHERE ar.status='excused') excused,
             ROUND(COUNT(*) FILTER (WHERE ar.status IN ('present','late')) * 100.0 / NULLIF(COUNT(*),0), 1) rate
      FROM attendance_records ar
      JOIN students s ON s.id=ar.student_id
      JOIN enrollments e ON e.student_id=s.id AND e.status='active'
      JOIN classes c ON c.id=e.class_id
      JOIN grade_levels gl ON gl.id=c.grade_level_id
      WHERE s.school_id=$1 AND ar.date BETWEEN $2 AND $3
        ${grade_level_id ? 'AND gl.id=$4' : ''}
      GROUP BY c.id, c.name, gl.name, gl.sort_order
      ORDER BY gl.sort_order, c.name
    `, grade_level_id ? [school, startDate, endDate, grade_level_id] : [school, startDate, endDate]);

    // Daily trend (last 30 days or in range)
    const daily = await pool.query(`
      SELECT ar.date,
             COUNT(*) total,
             COUNT(*) FILTER (WHERE ar.status IN ('present','late')) present,
             ROUND(COUNT(*) FILTER (WHERE ar.status IN ('present','late')) * 100.0 / NULLIF(COUNT(*),0), 1) rate
      FROM attendance_records ar
      JOIN students s ON s.id=ar.student_id
      WHERE s.school_id=$1 AND ar.date BETWEEN $2 AND $3
      GROUP BY ar.date
      ORDER BY ar.date
    `, [school, startDate, endDate]);

    res.json({ byClass: byClass.rows, daily: daily.rows, startDate, endDate });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── Academic report ───────────────────────────────────────────────────────────
router.get('/academic', async (req, res) => {
  try {
    const school = sid(req);
    const { grade_level_id = '', term_id = '' } = req.query;

    // Per-class grade averages
    const byClass = await pool.query(`
      SELECT c.name class_name, gl.name grade_name, gl.sort_order,
             COUNT(DISTINCT g.student_id) students_graded,
             ROUND(AVG(g.score / NULLIF(a.max_score,0) * 100), 1) avg_pct,
             COUNT(*) FILTER (WHERE g.score / NULLIF(a.max_score,0) >= 0.5) passing,
             COUNT(*) total_grades
      FROM grades g
      JOIN assessments a ON a.id=g.assessment_id
      JOIN students s ON s.id=g.student_id
      JOIN enrollments e ON e.student_id=s.id AND e.status='active'
      JOIN classes c ON c.id=e.class_id
      JOIN grade_levels gl ON gl.id=c.grade_level_id
      WHERE s.school_id=$1
        ${grade_level_id ? 'AND gl.id=$2' : ''}
        ${term_id ? (grade_level_id ? 'AND a.term_id=$3' : 'AND a.term_id=$2') : ''}
      GROUP BY c.id, c.name, gl.name, gl.sort_order
      ORDER BY gl.sort_order, c.name
    `, [school, ...(grade_level_id ? [grade_level_id] : []), ...(term_id ? [term_id] : [])]);

    // Top performing students
    const topStudents = await pool.query(`
      SELECT s.first_name, s.last_name, s.student_number,
             c.name class_name, gl.name grade_name,
             ROUND(AVG(g.score / NULLIF(a.max_score,0) * 100), 1) avg_pct,
             COUNT(DISTINCT a.id) assessments
      FROM grades g
      JOIN assessments a ON a.id=g.assessment_id
      JOIN students s ON s.id=g.student_id
      JOIN enrollments e ON e.student_id=s.id AND e.status='active'
      JOIN classes c ON c.id=e.class_id
      JOIN grade_levels gl ON gl.id=c.grade_level_id
      WHERE s.school_id=$1
        ${grade_level_id ? 'AND gl.id=$2' : ''}
      GROUP BY s.id, s.first_name, s.last_name, s.student_number, c.name, gl.name
      HAVING COUNT(DISTINCT a.id) >= 1
      ORDER BY avg_pct DESC NULLS LAST
      LIMIT 10
    `, [school, ...(grade_level_id ? [grade_level_id] : [])]);

    res.json({ byClass: byClass.rows, topStudents: topStudents.rows });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── Fees report ───────────────────────────────────────────────────────────────
router.get('/fees', async (req, res) => {
  try {
    const school = sid(req);
    const today = new Date().toISOString().split('T')[0];
    const { grade_level_id = '', from = '', to = today } = req.query;
    const fromDate = from || '2000-01-01';

    // 1. Period summary: collected in date range + overall outstanding
    const summary = await pool.query(`
      SELECT
        COALESCE(SUM(fp.amount) FILTER (WHERE fp.payment_date BETWEEN $2 AND $3), 0) collected_period,
        COALESCE(SUM(fi.amount_due - fi.amount_paid), 0) outstanding_total,
        COUNT(DISTINCT fi.student_id) FILTER (WHERE fi.amount_paid >= fi.amount_due AND fi.amount_due > 0) students_paid,
        COUNT(DISTINCT fi.student_id) FILTER (WHERE fi.amount_due > fi.amount_paid) students_owing
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      LEFT JOIN fee_payments fp ON fp.invoice_id = fi.id
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      WHERE s.school_id = $1 AND s.is_active = true
        ${grade_level_id ? 'AND gl.id=$4' : ''}
    `, [school, fromDate, to, ...(grade_level_id ? [grade_level_id] : [])]);

    // 2. By grade breakdown (all time, for the grade filter)
    const byGrade = await pool.query(`
      SELECT gl.name grade_name, gl.sort_order,
             COUNT(DISTINCT e.student_id) students,
             COALESCE(SUM(fi.amount_due),0) billed,
             COALESCE(SUM(fi.amount_paid),0) collected,
             COALESCE(SUM(fi.amount_due),0) - COALESCE(SUM(fi.amount_paid),0) outstanding,
             ROUND(COALESCE(SUM(fi.amount_paid),0) * 100.0 / NULLIF(COALESCE(SUM(fi.amount_due),0),0), 1) rate
      FROM grade_levels gl
      JOIN classes c ON c.grade_level_id=gl.id AND c.school_id=$1
      JOIN enrollments e ON e.class_id=c.id AND e.status='active'
      LEFT JOIN fee_invoices fi ON fi.student_id=e.student_id
      WHERE gl.school_id=$1
        ${grade_level_id ? 'AND gl.id=$2' : ''}
      GROUP BY gl.id, gl.name, gl.sort_order
      ORDER BY gl.sort_order
    `, grade_level_id ? [school, grade_level_id] : [school]);

    // 3. By fee category (using invoice items description, period-filtered payments)
    const byCategory = await pool.query(`
      SELECT
        COALESCE(NULLIF(fii.description,''), fi.fee_type, 'Other') category,
        COALESCE(SUM(fii.amount), SUM(fi.amount_due)) billed,
        COALESCE(SUM(fp_period.paid_in_period), 0) collected_period,
        COALESCE(SUM(fi.amount_paid), 0) collected_total,
        COALESCE(SUM(fi.amount_due - fi.amount_paid), 0) outstanding
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      LEFT JOIN fee_invoice_items fii ON fii.invoice_id = fi.id
      LEFT JOIN (
        SELECT invoice_id, SUM(amount) paid_in_period
        FROM fee_payments
        WHERE payment_date BETWEEN $2 AND $3
        GROUP BY invoice_id
      ) fp_period ON fp_period.invoice_id = fi.id
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      WHERE s.school_id = $1 AND s.is_active = true
        ${grade_level_id ? 'AND gl.id=$4' : ''}
      GROUP BY COALESCE(NULLIF(fii.description,''), fi.fee_type, 'Other')
      ORDER BY collected_period DESC, outstanding DESC
    `, [school, fromDate, to, ...(grade_level_id ? [grade_level_id] : [])]);

    // 4. Payment activity in period
    const activity = await pool.query(`
      SELECT fp.payment_date, fp.amount, fp.payment_method,
             s.first_name, s.last_name, s.student_number,
             c.name class_name,
             COALESCE(fi.fee_type, 'Fee') fee_type
      FROM fee_payments fp
      JOIN fee_invoices fi ON fi.id = fp.invoice_id
      JOIN students s ON s.id = fi.student_id
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      WHERE s.school_id = $1 AND fp.payment_date BETWEEN $2 AND $3
        ${grade_level_id ? 'AND gl.id=$4' : ''}
      ORDER BY fp.payment_date DESC, fp.id DESC
      LIMIT 200
    `, [school, fromDate, to, ...(grade_level_id ? [grade_level_id] : [])]);

    // 5. Students with outstanding balance (full list)
    const outstanding = await pool.query(`
      SELECT s.first_name, s.last_name, s.student_number,
             c.name class_name, gl.name grade_name,
             COALESCE(SUM(fi.amount_due),0) - COALESCE(SUM(fi.amount_paid),0) balance,
             COALESCE(SUM(fi.amount_due),0) billed
      FROM students s
      JOIN enrollments e ON e.student_id=s.id AND e.status='active'
      JOIN classes c ON c.id=e.class_id
      JOIN grade_levels gl ON gl.id=c.grade_level_id
      LEFT JOIN fee_invoices fi ON fi.student_id=s.id
      WHERE s.school_id=$1 AND s.is_active=true
        ${grade_level_id ? 'AND gl.id=$2' : ''}
      GROUP BY s.id, s.first_name, s.last_name, s.student_number, c.name, gl.name
      HAVING COALESCE(SUM(fi.amount_due),0) - COALESCE(SUM(fi.amount_paid),0) > 0
      ORDER BY balance DESC
    `, grade_level_id ? [school, grade_level_id] : [school]);

    res.json({
      summary: summary.rows[0],
      byGrade: byGrade.rows,
      byCategory: byCategory.rows,
      activity: activity.rows,
      outstanding: outstanding.rows,
      fromDate,
      toDate: to,
    });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── Admissions report ─────────────────────────────────────────────────────────
router.get('/admissions', async (req, res) => {
  try {
    const school = sid(req);
    const { start = '', end = '' } = req.query;
    const startDate = start || new Date(Date.now() - 365 * 86400000).toISOString().split('T')[0];
    const endDate = end || new Date().toISOString().split('T')[0];

    const [byStatus, byGrade, byMonth, recent] = await Promise.all([
      pool.query(`SELECT status, COUNT(*) cnt FROM admissions WHERE school_id=$1 AND applied_at::date BETWEEN $2 AND $3 GROUP BY status`, [school, startDate, endDate]),
      pool.query(`SELECT grade_applied, COUNT(*) cnt, COUNT(*) FILTER (WHERE status='approved') approved
                  FROM admissions WHERE school_id=$1 AND applied_at::date BETWEEN $2 AND $3
                  GROUP BY grade_applied ORDER BY grade_applied`, [school, startDate, endDate]),
      pool.query(`SELECT TO_CHAR(applied_at,'YYYY-MM') month, COUNT(*) cnt,
                    COUNT(*) FILTER (WHERE status='approved') approved,
                    COUNT(*) FILTER (WHERE status='pending') pending
                  FROM admissions WHERE school_id=$1 AND applied_at::date BETWEEN $2 AND $3
                  GROUP BY month ORDER BY month`, [school, startDate, endDate]),
      pool.query(`SELECT first_name, last_name, grade_applied, status, parent_name, parent_phone,
                    applied_at::date applied_at
                  FROM admissions WHERE school_id=$1 AND applied_at::date BETWEEN $2 AND $3
                  ORDER BY applied_at DESC LIMIT 20`, [school, startDate, endDate]),
    ]);

    const totals = {};
    byStatus.rows.forEach(r => { totals[r.status] = parseInt(r.cnt); });

    res.json({
      totals,
      byGrade: byGrade.rows,
      byMonth: byMonth.rows,
      recent: recent.rows,
      startDate,
      endDate,
    });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── Payroll report ────────────────────────────────────────────────────────────
router.get('/payroll', async (req, res) => {
  try {
    const school = sid(req);

    const runs = await pool.query(`
      SELECT pr.id, pr.month, pr.year, pr.status,
             COALESCE(SUM(pi.gross_salary), 0) gross,
             COALESCE(SUM(pi.net_salary), 0) net,
             COUNT(DISTINCT pi.staff_id) staff_count
      FROM payroll_runs pr
      LEFT JOIN payroll_items pi ON pi.payroll_run_id=pr.id
      WHERE pr.school_id=$1
      GROUP BY pr.id, pr.month, pr.year, pr.status
      ORDER BY pr.year DESC, pr.month DESC
      LIMIT 12
    `, [school]);

    // Department breakdown for latest run
    let byDept = { rows: [] };
    if (runs.rows[0]) {
      byDept = await pool.query(`
        SELECT COALESCE(s.department, 'Other') dept,
               COUNT(DISTINCT pi.staff_id) staff,
               COALESCE(SUM(pi.gross_salary), 0) gross
        FROM payroll_items pi
        JOIN staff s ON s.id=pi.staff_id
        WHERE pi.payroll_run_id=$1
        GROUP BY dept ORDER BY gross DESC
      `, [runs.rows[0].id]);
    }

    res.json({ runs: runs.rows, byDept: byDept.rows });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// ── Transport report ──────────────────────────────────────────────────────────
router.get('/transport', async (req, res) => {
  try {
    const school = sid(req);
    const { start = '', end = '', route_id = '' } = req.query;
    const startDate = start || new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0];
    const endDate = end || new Date().toISOString().split('T')[0];

    const [summary, byRoute, manifest, compliance] = await Promise.all([
      // Overall summary
      pool.query(`
        SELECT
          (SELECT COUNT(*) FROM vehicles WHERE school_id=$1 AND is_active=true) active_vehicles,
          (SELECT COUNT(*) FROM bus_routes WHERE school_id=$1) total_routes,
          (SELECT COUNT(*) FROM student_transport st JOIN students s ON s.id=st.student_id WHERE s.school_id=$1 AND st.is_active=true) assigned_students,
          (SELECT COUNT(DISTINCT student_id) FROM transport_manifest tm
           JOIN bus_routes br ON br.id=tm.route_id WHERE br.school_id=$1
           AND tm.date BETWEEN $2 AND $3 AND tm.boarded_at IS NOT NULL) boarded
      `, [school, startDate, endDate]),

      // Per-route ridership
      pool.query(`
        SELECT br.name route_name, v.plate_number, v.driver_name,
               (SELECT COUNT(*) FROM student_transport st WHERE st.route_id=br.id AND st.is_active=true) assigned,
               (SELECT COUNT(DISTINCT tm.student_id)
                FROM transport_manifest tm
                WHERE tm.route_id=br.id AND tm.date BETWEEN $2 AND $3 AND tm.boarded_at IS NOT NULL) boarded
        FROM bus_routes br
        LEFT JOIN vehicles v ON v.id=br.vehicle_id
        WHERE br.school_id=$1
          ${route_id ? 'AND br.id=$3' : ''}
        ORDER BY br.name
      `, route_id ? [school, startDate, endDate, route_id] : [school, startDate, endDate]),

      // Recent manifest entries
      pool.query(`
        SELECT s.first_name, s.last_name, s.student_number,
               br.name route_name, rs.name stop_name,
               tm.date, tm.boarded_at, tm.dropped_at
        FROM transport_manifest tm
        JOIN students s ON s.id=tm.student_id
        JOIN bus_routes br ON br.id=tm.route_id
        LEFT JOIN student_transport st ON st.student_id=s.id
        LEFT JOIN route_stops rs ON rs.id=st.stop_id
        WHERE br.school_id=$1 AND tm.date BETWEEN $2 AND $3
          ${route_id ? 'AND br.id=$4' : ''}
        ORDER BY tm.date DESC, tm.boarded_at DESC
        LIMIT 50
      `, route_id ? [school, startDate, endDate, route_id] : [school, startDate, endDate]),

      // Compliance alerts (reuse alerts logic inline)
      pool.query(`
        SELECT plate_number, driver_name,
               insurance_expiry, road_tax_expiry, next_service_date,
               (insurance_expiry - CURRENT_DATE) ins_days,
               (road_tax_expiry - CURRENT_DATE) tax_days,
               (next_service_date - CURRENT_DATE) svc_days
        FROM vehicles WHERE school_id=$1 AND is_active=true
        AND (insurance_expiry < CURRENT_DATE + INTERVAL '30 days'
          OR road_tax_expiry < CURRENT_DATE + INTERVAL '30 days'
          OR next_service_date < CURRENT_DATE + INTERVAL '30 days')
        ORDER BY LEAST(insurance_expiry, road_tax_expiry, next_service_date)
      `, [school]),
    ]);

    const s = summary.rows[0];
    res.json({
      summary: {
        active_vehicles: parseInt(s.active_vehicles),
        total_routes: parseInt(s.total_routes),
        assigned_students: parseInt(s.assigned_students),
        boarded: parseInt(s.boarded),
      },
      byRoute: byRoute.rows,
      manifest: manifest.rows,
      compliance: compliance.rows,
      startDate,
      endDate,
    });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
