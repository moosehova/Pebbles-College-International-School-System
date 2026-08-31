const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

// Default permissions for each configurable role.
// admin / super_admin always get full access and are not stored here.
const DEFAULTS = {
  admin_officer: {
    students:true, admissions:true, classes:true, promotions:true, attendance:true,
    grades:true, timetable:true, library:true, homework:true, transport:true,
    staff:true, staff_attendance:true, leave:true, staff_documents:true, staff_records:true,
    fees:true, payroll:true, expenses:true, accounts:true, zra:true, kiosk:true, oshc:true,
    notices:true, calendar:true, reports:true, audit:true,
  },
  teacher: {
    students:true, classes:true, attendance:true, grades:true, timetable:true,
    homework:true, notices:true, calendar:true, leave:true,
    admissions:false, promotions:false, library:false, transport:false,
    staff:false, staff_attendance:false, staff_documents:false, staff_records:false,
    fees:false, payroll:false, expenses:false, accounts:false, zra:false,
    kiosk:false, oshc:false, reports:false, audit:false,
  },
  finance: {
    fees:true, payroll:true, expenses:true, accounts:true, zra:true,
    reports:true, students:true, calendar:true,
    admissions:false, classes:false, promotions:false, attendance:false,
    grades:false, timetable:false, homework:false, library:false, transport:false,
    staff:false, staff_attendance:false, leave:false, staff_documents:false,
    staff_records:false, kiosk:false, oshc:false, audit:false, notices:false,
  },
  librarian: {
    library:true, students:true, notices:true, calendar:true,
    admissions:false, classes:false, promotions:false, attendance:false,
    grades:false, timetable:false, homework:false, transport:false,
    staff:false, staff_attendance:false, leave:false, staff_documents:false,
    staff_records:false, fees:false, payroll:false, expenses:false,
    accounts:false, zra:false, kiosk:false, oshc:false, reports:false, audit:false,
  },
  driver: {
    transport:true, calendar:true,
    students:false, admissions:false, classes:false, promotions:false, attendance:false,
    grades:false, timetable:false, homework:false, library:false, staff:false,
    staff_attendance:false, leave:false, staff_documents:false, staff_records:false,
    fees:false, payroll:false, expenses:false, accounts:false, zra:false,
    kiosk:false, oshc:false, reports:false, audit:false, notices:false,
  },
};

// GET /api/permissions — returns the merged defaults + stored config for the school
router.get('/', authenticate, authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const rows = await pool.query(
      'SELECT role, config FROM role_permissions WHERE school_id = $1',
      [req.user.school_id]
    );
    // Merge stored config over defaults
    const result = {};
    for (const [role, defaults] of Object.entries(DEFAULTS)) {
      const stored = rows.rows.find(r => r.role === role)?.config || {};
      result[role] = { ...defaults, ...stored };
    }
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PATCH /api/permissions/:role/:module — toggle one module for a role
router.patch('/:role/:module', authenticate, authorize('admin', 'super_admin'), async (req, res) => {
  const { role, module: mod } = req.params;
  const { enabled } = req.body;
  if (!(role in DEFAULTS)) return res.status(400).json({ error: 'Unknown role' });
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be boolean' });
  try {
    await pool.query(`
      INSERT INTO role_permissions (school_id, role, config)
      VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (school_id, role) DO UPDATE
        SET config = role_permissions.config || $3::jsonb
    `, [req.user.school_id, role, JSON.stringify({ [mod]: enabled })]);
    res.json({ role, module: mod, enabled });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/permissions/my — returns the current user's module permissions (for non-admin roles)
router.get('/my', authenticate, async (req, res) => {
  const { role, school_id } = req.user;
  if (['admin', 'super_admin'].includes(role)) return res.json(null); // full access
  const defaults = DEFAULTS[role];
  if (!defaults) return res.json(null);
  try {
    const row = await pool.query(
      'SELECT config FROM role_permissions WHERE school_id=$1 AND role=$2',
      [school_id, role]
    );
    const stored = row.rows[0]?.config || {};
    res.json({ ...defaults, ...stored });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
