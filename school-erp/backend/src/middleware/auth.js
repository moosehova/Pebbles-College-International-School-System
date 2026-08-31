const jwt = require('jsonwebtoken');
const pool = require('../config/database');

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

const authenticate = async (req, res, next) => {
  try {
    // Native Capacitor clients send a Bearer token (WKWebView doesn't reliably
    // persist cross-origin Set-Cookie from XHR responses). Web clients use the
    // httpOnly cookie. Prefer Bearer so a stale cookie never wins over a fresh
    // stored token.
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const token = bearerToken || req.cookies?.token;
    const isBearer = !!bearerToken;

    if (!token) return res.status(401).json({ error: 'No token provided' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const result = await pool.query('SELECT id, school_id, email, role, is_active FROM users WHERE id = $1', [decoded.id]);

    if (!result.rows[0]) return res.status(401).json({ error: 'User not found' });
    if (!result.rows[0].is_active) return res.status(401).json({ error: 'Account is inactive' });

    // Bearer auth via a custom Authorization header is inherently CSRF-safe —
    // cross-site scripts cannot set arbitrary headers (CORS preflight blocks it).
    // Cookie-based auth still needs the double-submit CSRF check.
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

const authorize = (...roles) => (req, res, next) => {
  const { role } = req.user;
  // college_manager (admin_officer) has the same backend access as admin
  const effective = role === 'admin_officer' ? 'admin' : role;
  if (!roles.includes(role) && !roles.includes(effective)) {
    return res.status(403).json({ error: 'Insufficient permissions' });
  }
  next();
};

// Gate access to a :studentId-scoped route to staff, or to a parent/student
// account linked to that specific student — prevents one family from
// reading another family's grades/attendance/fees.
const requireStudentAccess = (paramName = 'id') => async (req, res, next) => {
  if (['admin', 'super_admin', 'teacher', 'admin_officer', 'librarian'].includes(req.user.role)) return next();

  const studentId = req.params[paramName];
  try {
    if (req.user.role === 'student') {
      const result = await pool.query('SELECT 1 FROM students WHERE id = $1 AND user_id = $2', [studentId, req.user.id]);
      if (result.rows[0]) return next();
    } else if (req.user.role === 'parent') {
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

module.exports = { authenticate, authorize, requireStudentAccess };
