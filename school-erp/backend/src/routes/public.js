const router = require('express').Router();
const pool = require('../config/database');

// No authentication — these endpoints are open to the public website.

// Simple in-memory rate limiter for the verify endpoint (no redis dependency).
// Allows up to 10 lookups per IP per minute; resets every 60s.
// NOTE: each Node.js worker process has its own Map, so on multi-worker hosts
// (e.g. Render with --cluster) the effective limit multiplies by worker count.
// Replace with a Redis-backed counter if stricter rate-limiting is required.
const verifyRateMap = new Map();
function checkVerifyRate(ip) {
  const now = Date.now();
  const entry = verifyRateMap.get(ip) || { count: 0, reset: now + 60_000 };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + 60_000; }
  entry.count++;
  verifyRateMap.set(ip, entry);
  return entry.count <= 10;
}
// Prune stale entries every 5 minutes to prevent unbounded growth.
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of verifyRateMap) if (now > v.reset) verifyRateMap.delete(k);
}, 300_000).unref();

async function getDefaultSchool() {
  const r = await pool.query('SELECT id FROM schools LIMIT 1');
  return r.rows[0] || null;
}


/**
 * Read-only Admissions class catalogue.
 * Server-to-server only: callers must present the shared catalogue key.
 * Returns class metadata only; no student, staff, or enrolment information.
 */
router.get('/admissions-classes', async (req, res) => {
  const expected = process.env.ADMISSIONS_CATALOG_API_KEY;
  const supplied = req.get('x-admissions-catalog-key') || '';
  if (!expected || supplied.length !== expected.length ||
      !require('crypto').timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(401).json({ error: 'Unauthorised catalogue request' });
  }
  try {
    const school = await getDefaultSchool();
    if (!school) return res.status(503).json({ error: 'School catalogue unavailable' });
    const result = await pool.query(`
      SELECT c.id, c.name, gl.name AS grade_name, ay.name AS academic_year
      FROM classes c
      JOIN grade_levels gl ON gl.id = c.grade_level_id AND gl.school_id = c.school_id
      LEFT JOIN academic_years ay ON ay.id = c.academic_year_id AND ay.school_id = c.school_id
      WHERE c.school_id = $1
        AND (ay.is_current = true OR c.academic_year_id IS NULL)
      ORDER BY gl.sort_order, gl.name, c.name
    `, [school.id]);
    res.set('Cache-Control', 'private, max-age=300');
    res.json(result.rows);
  } catch (err) {
    console.error('[public admissions class catalogue]', err.message);
    res.status(500).json({ error: 'Could not load school class catalogue' });
  }
});

// GET /api/public/events?count=6
router.get('/events', async (req, res) => {
  try {
    const school = await getDefaultSchool();
    if (!school) return res.json([]);
    const count = Math.min(parseInt(req.query.count) || 6, 20);
    const today = new Date().toISOString().split('T')[0];
    const r = await pool.query(`
      SELECT id, title, description, event_date, end_date, type
      FROM calendar_events
      WHERE school_id = $1
        AND audience = 'all'
        AND COALESCE(end_date, event_date) >= $2
      ORDER BY event_date, title
      LIMIT $3
    `, [school.id, today, count]);
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json(r.rows);
  } catch (err) {
    console.error('[public school calendar]', err.message);
    res.status(500).json({ error: 'Could not load public school calendar' });
  }
});

// POST /api/public/apply — online admission form submission
router.post('/apply', async (req, res) => {
  try {
    const school = await getDefaultSchool();
    if (!school) return res.status(500).json({ error: 'School not configured' });

    const { first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school } = req.body;
    if (!first_name?.trim() || !last_name?.trim() || !parent_name?.trim() || !parent_phone?.trim()) {
      return res.status(400).json({ error: 'Student name, parent name, and parent phone are required.' });
    }

    const r = await pool.query(`
      INSERT INTO admissions (school_id, first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING id, applied_at
    `, [
      school.id,
      first_name.trim(), last_name.trim(),
      date_of_birth || null,
      gender || null,
      grade_applied || null,
      parent_name.trim(), parent_phone.trim(),
      parent_email?.trim() || null,
      previous_school?.trim() || null,
    ]);

    res.status(201).json({ success: true, id: r.rows[0].id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/public/verify/:token — document verification (no auth, rate-limited)
router.get('/verify/:token', async (req, res) => {
  res.set('X-Robots-Tag', 'noindex');
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!checkVerifyRate(ip)) return res.status(429).json({ error: 'Too many requests' });

  const { token } = req.params;
  if (!token || !/^[0-9a-f]{64}$/.test(token)) {
    return res.status(400).json({ status: 'not_found' });
  }

  try {
    const r = await pool.query(
      `SELECT di.id, di.document_type, di.document_number, di.issued_at, di.status,
              di.version, sc.name as school_name
       FROM document_issuances di
       JOIN schools sc ON sc.id = di.school_id
       WHERE di.token = $1`,
      [token]
    );
    const row = r.rows[0];
    if (!row) return res.json({ status: 'not_found' });

    if (row.status === 'revoked') {
      return res.json({ status: 'revoked', school_name: row.school_name });
    }
    if (row.status === 'superseded') {
      return res.json({ status: 'superseded', school_name: row.school_name });
    }

    // Payslips: return minimal info only (no amounts)
    if (row.document_type === 'payslip') {
      return res.json({
        status: 'verified',
        document_type: row.document_type,
        document_number: row.document_number,
        issued_at: row.issued_at,
        school_name: row.school_name,
      });
    }

    return res.json({
      status: 'verified',
      document_type: row.document_type,
      document_number: row.document_number,
      issued_at: row.issued_at,
      school_name: row.school_name,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ status: 'error' });
  }
});

module.exports = router;
