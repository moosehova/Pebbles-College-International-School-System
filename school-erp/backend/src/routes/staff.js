const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);

router.get('/', async (req, res) => {
  try {
    const { search, department } = req.query;
    let query = `SELECT s.*, u.email FROM staff s LEFT JOIN users u ON u.id=s.user_id WHERE s.school_id=$1`;
    const params = [req.user.school_id];
    if (search) { params.push(`%${search}%`); query += ` AND (s.first_name ILIKE $${params.length} OR s.last_name ILIKE $${params.length} OR s.staff_number ILIKE $${params.length})`; }
    if (department) { params.push(department); query += ` AND s.department=$${params.length}`; }
    query += ' ORDER BY s.last_name';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/:id', async (req, res) => {
  try {
    const result = await pool.query(`SELECT s.*, u.email FROM staff s LEFT JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.school_id=$2`, [req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/staff/:id/profile — bundles leave, documents, conduct records, check-in
// history and payroll history for a unified staff profile view (admin only).
router.get('/:id/profile', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const staffRes = await pool.query('SELECT s.*, u.email FROM staff s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.school_id = $2', [req.params.id, req.user.school_id]);
    const staff = staffRes.rows[0];
    if (!staff) return res.status(404).json({ error: 'Not found' });

    const [leaveBalance, leaveRequests, documents, records, attendanceHistory, payrollHistory] = await Promise.all([
      pool.query(`
        SELECT lt.id, lt.name, lt.days_per_year,
               COALESCE(SUM(lr.days) FILTER (WHERE lr.status = 'approved' AND EXTRACT(YEAR FROM lr.start_date) = EXTRACT(YEAR FROM CURRENT_DATE)), 0) as days_used
        FROM leave_types lt
        LEFT JOIN leave_requests lr ON lr.leave_type_id = lt.id AND lr.staff_id = $1
        WHERE lt.school_id = $2
        GROUP BY lt.id, lt.name, lt.days_per_year ORDER BY lt.name
      `, [req.params.id, req.user.school_id]),
      pool.query(`
        SELECT lr.*, lt.name as leave_type_name FROM leave_requests lr
        JOIN leave_types lt ON lt.id = lr.leave_type_id
        WHERE lr.staff_id = $1 ORDER BY lr.created_at DESC LIMIT 10
      `, [req.params.id]),
      pool.query('SELECT * FROM staff_documents WHERE staff_id = $1 ORDER BY created_at DESC', [req.params.id]),
      pool.query('SELECT * FROM staff_records WHERE staff_id = $1 ORDER BY record_date DESC', [req.params.id]),
      pool.query('SELECT * FROM staff_attendance WHERE staff_id = $1 ORDER BY date DESC LIMIT 30', [req.params.id]),
      pool.query(`
        SELECT pi.*, pr.month, pr.year, pr.status as run_status
        FROM payroll_items pi JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
        WHERE pi.staff_id = $1 ORDER BY pr.year DESC, pr.month DESC LIMIT 12
      `, [req.params.id]),
    ]);

    res.json({
      staff,
      leave: { balance: leaveBalance.rows.map(r => ({ ...r, days_remaining: r.days_per_year - parseInt(r.days_used) })), requests: leaveRequests.rows },
      documents: documents.rows,
      records: records.rows,
      attendance_history: attendanceHistory.rows,
      payroll_history: payrollHistory.rows,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/', authorize('admin','super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { first_name, last_name, gender, date_of_birth, phone, address, department, position, employment_date, employment_type, basic_salary, housing_allowance, transport_allowance, responsibility_allowance, email, password, photo_url, portal_role } = req.body;
    const countRes = await client.query('SELECT COUNT(*) FROM staff WHERE school_id=$1', [req.user.school_id]);
    const staff_number = `STF-${String(parseInt(countRes.rows[0].count)+1).padStart(3,'0')}`;
    let user_id = null;
    const allowedPortalRoles = ['teacher', 'admin_officer', 'librarian'];
    const role = allowedPortalRoles.includes(portal_role) ? portal_role : 'teacher';
    if (email && password) {
      const bcrypt = require('bcryptjs');
      const hash = await bcrypt.hash(password, 10);
      const u = await client.query('INSERT INTO users (school_id,email,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id', [req.user.school_id, email, hash, role]);
      user_id = u.rows[0].id;
    }
    const result = await client.query(`INSERT INTO staff (user_id,school_id,staff_number,first_name,last_name,gender,date_of_birth,phone,address,department,position,employment_date,employment_type,basic_salary,housing_allowance,transport_allowance,responsibility_allowance,photo_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
      [user_id, req.user.school_id, staff_number, first_name, last_name, gender, date_of_birth, phone, address, department, position, employment_date, employment_type||'permanent', basic_salary||0, housing_allowance||0, transport_allowance||0, responsibility_allowance||0, photo_url || null]);
    await client.query('COMMIT');
    res.status(201).json(result.rows[0]);
  } catch (err) { await client.query('ROLLBACK'); res.status(500).json({ error: 'Server error' }); }
  finally { client.release(); }
});

router.put('/:id', authorize('admin','super_admin'), async (req, res) => {
  try {
    const { first_name, last_name, phone, address, department, position, basic_salary, housing_allowance, transport_allowance, responsibility_allowance, is_active, photo_url } = req.body;
    const result = await pool.query(`UPDATE staff SET first_name=$1,last_name=$2,phone=$3,address=$4,department=$5,position=$6,basic_salary=$7,housing_allowance=$8,transport_allowance=$9,responsibility_allowance=$10,is_active=$11,photo_url=COALESCE($14,photo_url) WHERE id=$12 AND school_id=$13 RETURNING *`,
      [first_name, last_name, phone, address, department, position, basic_salary||0, housing_allowance||0, transport_allowance||0, responsibility_allowance||0, is_active, req.params.id, req.user.school_id, photo_url]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
