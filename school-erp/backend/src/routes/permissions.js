const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize, FINANCIAL_DEFAULTS, FINANCIAL_KEYS } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');

// Sensible defaults for the built-in system roles. Any custom role not listed
// here starts with all modules disabled — the admin must turn them on.
// Financial permission keys (fees.view etc.) are merged from FINANCIAL_DEFAULTS.
const MODULE_DEFAULTS = {
  admin: {
    students:true, admissions:true, classes:true, promotions:true, attendance:true,
    grades:true, timetable:true, library:true, homework:true, transport:true,
    staff:true, staff_attendance:true, leave:true, staff_documents:true, staff_records:true,
    fees:true, payroll:true, expenses:true, accounts:true, zra:true, kiosk:true, oshc:true,
    notices:true, calendar:true, reports:true, audit:true,
  },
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

// Merged defaults: module access + financial permission keys per role
const DEFAULTS = Object.fromEntries(
  Object.entries(MODULE_DEFAULTS).map(([role, mods]) => [
    role, { ...mods, ...(FINANCIAL_DEFAULTS[role] || {}) }
  ])
);

// GET /api/permissions — returns merged defaults+stored config for all configurable roles
// Includes 'admin' so super_admin can configure its financial permissions.
router.get('/', authenticate, authorize('admin', 'super_admin'), async (req, res) => {
  try {
    // Get all roles for this school excluding super_admin and parent/student portals
    const rolesRes = await pool.query(`
      SELECT slug, label FROM roles
      WHERE school_id = $1
        AND slug NOT IN ('super_admin')
        AND base_portal NOT IN ('parent', 'student')
      ORDER BY is_system DESC, label ASC
    `, [req.user.school_id]);

    // Get stored overrides
    const storedRes = await pool.query(
      'SELECT role, config FROM role_permissions WHERE school_id = $1',
      [req.user.school_id]
    );
    const storedMap = Object.fromEntries(storedRes.rows.map(r => [r.role, r.config]));

    const result = {};
    for (const { slug, label } of rolesRes.rows) {
      const defaults = DEFAULTS[slug] || {};
      const stored = storedMap[slug] || {};
      result[slug] = { _label: label, ...defaults, ...stored };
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
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be boolean' });

  // Verify the role exists for this school
  const roleCheck = await pool.query(
    'SELECT 1 FROM roles WHERE school_id = $1 AND slug = $2',
    [req.user.school_id, role]
  );
  if (!roleCheck.rows[0]) return res.status(400).json({ error: 'Unknown role' });

  try {
    // Fetch current value for audit before/after
    const prev = await pool.query(
      'SELECT config FROM role_permissions WHERE school_id=$1 AND role=$2',
      [req.user.school_id, role]
    );
    const before = prev.rows[0]?.config || {};

    await pool.query(`
      INSERT INTO role_permissions (school_id, role, config)
      VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (school_id, role) DO UPDATE
        SET config = role_permissions.config || $3::jsonb
    `, [req.user.school_id, role, JSON.stringify({ [mod]: enabled })]);

    logAudit(req, {
      action: 'update', entityType: 'role_permission',
      entityId: null, entityLabel: `${role} — ${mod}`,
      before: { [mod]: before[mod] ?? null }, after: { [mod]: enabled },
    });
    res.json({ role, module: mod, enabled });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/permissions/my — current user's module permissions
router.get('/my', authenticate, async (req, res) => {
  const { role, school_id, base_portal } = req.user;
  if (role === 'super_admin' || base_portal === 'super_admin') {
    return res.json(null); // full access
  }
  // admin goes through normal path so its financial perms are DB-backed
  const defaults = DEFAULTS[role] || {};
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

// GET /api/permissions/my/financial — financial permission keys only for the current user
// Used by the frontend to drive fine-grained financial UI (buttons, sections).
router.get('/my/financial', authenticate, async (req, res) => {
  const { role, school_id } = req.user;
  if (role === 'super_admin') return res.json(null); // full access

  const { FINANCIAL_DEFAULTS: FD } = require('../middleware/auth');
  const defaults = FD[role] || {};
  try {
    const row = await pool.query(
      'SELECT config FROM role_permissions WHERE school_id=$1 AND role=$2',
      [school_id, role]
    );
    const stored = row.rows[0]?.config || {};
    const effective = { ...defaults, ...stored };

    // Return only the financial keys with boolean values
    const result = {};
    for (const key of FINANCIAL_KEYS) {
      result[key] = effective[key] === true;
    }
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
