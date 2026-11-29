const jwt = require('jsonwebtoken');
const pool = require('../config/database');

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

// Fine-grained financial permission keys
const FINANCIAL_KEYS = [
  'fees.view', 'fees.documents.download', 'fees.payments.record',
  'fees.invoices.manage', 'fees.transactions.reverse',
  'payroll.view', 'payroll.documents.download', 'payroll.manage',
  'staff_loans.manage', 'reports.financial',
];

// Per-role defaults for financial permissions.
// super_admin always bypasses the DB check entirely.
// admin and finance default to full financial access.
// All other built-in roles default to no financial access.
const FINANCIAL_DEFAULTS = {
  admin: {
    'fees.view': true, 'fees.documents.download': true, 'fees.payments.record': true,
    'fees.invoices.manage': true, 'fees.transactions.reverse': true,
    'payroll.view': true, 'payroll.documents.download': true, 'payroll.manage': true,
    'staff_loans.manage': true, 'reports.financial': true,
  },
  finance: {
    'fees.view': true, 'fees.documents.download': true, 'fees.payments.record': true,
    'fees.invoices.manage': true, 'fees.transactions.reverse': true,
    'payroll.view': true, 'payroll.documents.download': true, 'payroll.manage': true,
    'staff_loans.manage': true, 'reports.financial': true,
  },
  admin_officer: {
    'fees.view': false, 'fees.documents.download': false, 'fees.payments.record': false,
    'fees.invoices.manage': false, 'fees.transactions.reverse': false,
    'payroll.view': false, 'payroll.documents.download': false, 'payroll.manage': false,
    'staff_loans.manage': false, 'reports.financial': false,
  },
  teacher: {
    'fees.view': false, 'fees.documents.download': false, 'fees.payments.record': false,
    'fees.invoices.manage': false, 'fees.transactions.reverse': false,
    'payroll.view': false, 'payroll.documents.download': false, 'payroll.manage': false,
    'staff_loans.manage': false, 'reports.financial': false,
  },
  librarian: {
    'fees.view': false, 'fees.documents.download': false, 'fees.payments.record': false,
    'fees.invoices.manage': false, 'fees.transactions.reverse': false,
    'payroll.view': false, 'payroll.documents.download': false, 'payroll.manage': false,
    'staff_loans.manage': false, 'reports.financial': false,
  },
  driver: {
    'fees.view': false, 'fees.documents.download': false, 'fees.payments.record': false,
    'fees.invoices.manage': false, 'fees.transactions.reverse': false,
    'payroll.view': false, 'payroll.documents.download': false, 'payroll.manage': false,
    'staff_loans.manage': false, 'reports.financial': false,
  },
};

// Resolves whether the calling user has a specific financial permission.
// Returns true/false. Throws on DB error (caller should handle as 403).
async function checkFinancialPermission(req, key) {
  const { role, school_id } = req.user;
  if (role === 'super_admin') return true;
  const defaults = FINANCIAL_DEFAULTS[role] || {};
  const row = await pool.query(
    'SELECT config FROM role_permissions WHERE school_id=$1 AND role=$2',
    [school_id, role]
  );
  const stored = row.rows[0]?.config || {};
  const effective = { ...defaults, ...stored };

  // Download implies the corresponding view permission
  if (key === 'fees.documents.download' && effective['fees.view'] !== true) return false;
  if (key === 'payroll.documents.download' && effective['payroll.view'] !== true) return false;

  return effective[key] === true;
}

// Middleware factory: checks a single financial permission key.
// super_admin always passes. All others hit the DB — fail closed on error.
const requirePermission = (key) => async (req, res, next) => {
  try {
    if (await checkFinancialPermission(req, key)) return next();
    return res.status(403).json({ error: 'Financial access restricted to authorised roles' });
  } catch (err) {
    console.error('requirePermission error:', err.message);
    return res.status(403).json({ error: 'Financial access restricted to authorised roles' });
  }
};

const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const token = bearerToken || req.cookies?.token;
    const isBearer = !!bearerToken;

    if (!token) return res.status(401).json({ error: 'No token provided' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // JOIN the roles table so base_portal is available on req.user for every request.
    // COALESCE falls back to the raw role slug if the roles table doesn't have a row yet
    // (e.g. during a migration window or for legacy tokens).
    const result = await pool.query(`
      SELECT u.id, u.school_id, u.email, u.role, u.is_active, u.tokens_valid_after,
        COALESCE(r.base_portal, u.role) AS base_portal,
        EXISTS (
          SELECT 1 FROM parents p
          WHERE p.school_id = u.school_id
            AND (
              p.user_id = u.id
              OR (
                LOWER(p.email) = LOWER(u.email)
                AND (
                  p.user_id IS NULL
                  OR NOT EXISTS (
                    SELECT 1 FROM users linked_user
                    WHERE linked_user.id = p.user_id AND linked_user.is_active = true
                  )
                )
              )
            )
        ) AS parent_access,
        EXISTS (
          SELECT 1 FROM staff st
          WHERE st.user_id = u.id
            AND st.is_active = TRUE
            AND (
              st.employment_status = 'SEPARATED'
              OR (st.last_working_date IS NOT NULL AND st.last_working_date < ((CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lusaka')::date))
              OR (st.contract_end_date IS NOT NULL AND st.contract_end_date < ((CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lusaka')::date))
              OR (st.employment_status = 'PENDING' AND st.employment_date > ((CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Lusaka')::date))
            )
        ) AS staff_employment_access_blocked
      FROM users u
      LEFT JOIN roles r ON r.school_id = u.school_id AND r.slug = u.role
      WHERE u.id = $1
    `, [decoded.id]);

    if (!result.rows[0]) return res.status(401).json({ error: 'User not found' });
    if (!result.rows[0].is_active) return res.status(401).json({ error: 'Account is inactive' });

    const parentPortalSession = decoded.portal === 'parent';
    if (parentPortalSession && !result.rows[0].parent_access) {
      return res.status(401).json({ error: 'This account is no longer linked to a parent or guardian profile.' });
    }
    if (result.rows[0].staff_employment_access_blocked && !parentPortalSession) {
      return res.status(401).json({ error: 'Staff portal access is unavailable before employment starts or after employment ends.' });
    }

    // If a password reset has occurred after this token was issued, reject it.
    // decoded.iat is in epoch seconds; tokens_valid_after is a Date object.
    const tva = result.rows[0].tokens_valid_after;
    if (tva) {
      // tokens_valid_after is a VARCHAR in the deployed schema, so node-postgres
      // returns it as a string rather than a Date. Parse both Date and string
      // representations before comparing with JWT iat (epoch seconds).
      const tvaMs = tva instanceof Date ? tva.getTime() : Date.parse(String(tva));
      if (!Number.isFinite(tvaMs) || decoded.iat < Math.floor(tvaMs / 1000)) {
        return res.status(401).json({ error: 'Session invalidated — please log in again.' });
      }
    }

    if (!isBearer && !SAFE_METHODS.includes(req.method)) {
      const csrfCookie = req.cookies?.csrfToken;
      const csrfHeader = req.headers['x-csrf-token'];
      if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
        return res.status(403).json({ error: 'Invalid or missing CSRF token' });
      }
    }

    const sessionUser = {
      ...result.rows[0],
      portal: parentPortalSession ? 'parent' : null,
    };
    if (parentPortalSession) {
      // The effective role is session-scoped. The persisted staff role is
      // retained separately and remains untouched for CRM logins.
      sessionUser.account_role = sessionUser.role;
      sessionUser.role = 'parent';
      sessionUser.base_portal = 'parent';
      sessionUser.role_label = 'Parent / Guardian';
      sessionUser.parent_access = true;
    }

    req.user = sessionUser;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};

// authorize() checks both the role slug and the base_portal so that any custom
// role (e.g. 'bursar') whose base_portal is 'admin' passes authorize('admin').
const authorize = (...roles) => (req, res, next) => {
  const { role, base_portal } = req.user;
  if (!roles.includes(role) && !roles.includes(base_portal)) {
    return res.status(403).json({ error: 'Insufficient permissions' });
  }
  next();
};

// Financial access: ONLY the three canonical financial role slugs.
// base_portal is intentionally NOT checked — custom roles with base_portal='admin'
// must not gain access to financial data merely because of their portal type.
const FINANCIAL_ROLES = ['finance', 'admin', 'super_admin'];

const authorizeFinance = (req, res, next) => {
  if (!FINANCIAL_ROLES.includes(req.user.role)) {
    return res.status(403).json({ error: 'Financial access restricted to authorised roles' });
  }
  next();
};

// Like requireStudentAccess but restricts to financial roles OR parent/student ownership.
// Teachers, librarians, and other staff are explicitly excluded from financial data.
const requireFinancialStudentAccess = (paramName = 'id') => async (req, res, next) => {
  const { role } = req.user;
  if (FINANCIAL_ROLES.includes(role)) return next();

  const studentId = req.params[paramName];
  try {
    if (role === 'student') {
      const result = await pool.query('SELECT 1 FROM students WHERE id = $1 AND user_id = $2', [studentId, req.user.id]);
      if (result.rows[0]) return next();
    } else if (role === 'parent') {
      const result = await pool.query(`
        SELECT 1 FROM parents p JOIN parent_student_links psl ON psl.parent_id = p.id
        WHERE p.user_id = $1 AND psl.student_id = $2
      `, [req.user.id, studentId]);
      if (result.rows[0]) return next();
    }
    return res.status(403).json({ error: 'Financial access restricted to authorised roles' });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

// Gate access to a :studentId-scoped route to staff, or to the parent/student
// account linked to that specific student.
const requireStudentAccess = (paramName = 'id') => async (req, res, next) => {
  const { role, base_portal } = req.user;
  const staffPortals = ['admin', 'teacher', 'librarian'];
  if (staffPortals.includes(base_portal) || staffPortals.includes(role)) return next();

  const studentId = req.params[paramName];
  try {
    if (role === 'student') {
      const result = await pool.query('SELECT 1 FROM students WHERE id = $1 AND user_id = $2', [studentId, req.user.id]);
      if (result.rows[0]) return next();
    } else if (role === 'parent') {
      const result = await pool.query(`
        SELECT 1 FROM parents p JOIN parent_student_links psl ON psl.parent_id = p.id
        WHERE p.user_id = $1 AND psl.student_id = $2
      `, [req.user.id, studentId]);
      if (result.rows[0]) return next();
    }
    return res.status(403).json({ error: 'Not permitted' });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
};

module.exports = {
  authenticate, authorize, requireStudentAccess,
  authorizeFinance, requireFinancialStudentAccess, FINANCIAL_ROLES,
  requirePermission, checkFinancialPermission, FINANCIAL_DEFAULTS, FINANCIAL_KEYS,
};
