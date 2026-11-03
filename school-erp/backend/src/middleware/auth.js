const jwt = require('jsonwebtoken');
const pool = require('../config/database');

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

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
      SELECT u.id, u.school_id, u.email, u.role, u.is_active,
        COALESCE(r.base_portal, u.role) AS base_portal
      FROM users u
      LEFT JOIN roles r ON r.school_id = u.school_id AND r.slug = u.role
      WHERE u.id = $1
    `, [decoded.id]);

    if (!result.rows[0]) return res.status(401).json({ error: 'User not found' });
    if (!result.rows[0].is_active) return res.status(401).json({ error: 'Account is inactive' });

    if (!isBearer && !SAFE_METHODS.includes(req.method)) {
      const csrfCookie = req.cookies?.csrfToken;
      const csrfHeader = req.headers['x-csrf-token'];
      if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
        return res.status(403).json({ error: 'Invalid or missing CSRF token' });
      }
    }

    req.user = result.rows[0];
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

module.exports = { authenticate, authorize, requireStudentAccess, authorizeFinance, requireFinancialStudentAccess, FINANCIAL_ROLES };
