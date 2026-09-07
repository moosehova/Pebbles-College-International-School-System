const router = require('express').Router();
const path = require('path');
const multer = require('multer');
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { saveUploadedFile } = require('../utils/storage');

router.use(authenticate);

async function resolveOwnStaffId(userId) {
  const res = await pool.query('SELECT id FROM staff WHERE user_id = $1', [userId]);
  return res.rows[0]?.id || null;
}

// A non-admin may only touch their own staff_id's records.
async function requireOwnStaffOrAdmin(req, res, staffId) {
  if (['admin', 'super_admin'].includes(req.user.role)) return true;
  const ownId = await resolveOwnStaffId(req.user.id);
  if (ownId && ownId === staffId) return true;
  res.status(403).json({ error: 'Not permitted' });
  return false;
}

// ═══════════════════ LEAVE MANAGEMENT ═══════════════════

router.get('/leave-types', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM leave_types WHERE school_id = $1 ORDER BY name', [req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/leave-types', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, days_per_year, is_paid } = req.body;
    if (!name) return res.status(400).json({ error: 'name is required' });
    const result = await pool.query(
      'INSERT INTO leave_types (school_id, name, days_per_year, is_paid) VALUES ($1,$2,$3,$4) RETURNING *',
      [req.user.school_id, name, parseInt(days_per_year) || 0, is_paid !== false]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/hr/leave-requests — admin: all (optional ?status=); staff: their own only
router.get('/leave-requests', async (req, res) => {
  try {
    const { status } = req.query;
    let query = `
      SELECT lr.*, lt.name as leave_type_name, s.first_name, s.last_name, s.staff_number
      FROM leave_requests lr
      JOIN leave_types lt ON lt.id = lr.leave_type_id
      JOIN staff s ON s.id = lr.staff_id
      WHERE s.school_id = $1
    `;
    const params = [req.user.school_id];

    if (!['admin', 'super_admin'].includes(req.user.role)) {
      const ownId = await resolveOwnStaffId(req.user.id);
      if (!ownId) return res.status(404).json({ error: 'No staff record linked to your account' });
      params.push(ownId);
      query += ` AND lr.staff_id = $${params.length}`;
    }
    if (status) {
      params.push(status);
      query += ` AND lr.status = $${params.length}`;
    }
    query += ' ORDER BY lr.created_at DESC';

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/hr/leave-balance — the logged-in staff member's remaining days per leave type this year
router.get('/leave-balance', async (req, res) => {
  try {
    const staffId = await resolveOwnStaffId(req.user.id);
    if (!staffId) return res.status(404).json({ error: 'No staff record linked to your account' });

    const result = await pool.query(`
      SELECT lt.id, lt.name, lt.days_per_year,
             COALESCE(SUM(lr.days) FILTER (WHERE lr.status = 'approved' AND EXTRACT(YEAR FROM lr.start_date) = EXTRACT(YEAR FROM CURRENT_DATE)), 0) as days_used
      FROM leave_types lt
      LEFT JOIN leave_requests lr ON lr.leave_type_id = lt.id AND lr.staff_id = $1
      WHERE lt.school_id = $2
      GROUP BY lt.id, lt.name, lt.days_per_year
      ORDER BY lt.name
    `, [staffId, req.user.school_id]);

    res.json(result.rows.map(r => ({ ...r, days_remaining: r.days_per_year - parseInt(r.days_used) })));
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/leave-requests', async (req, res) => {
  try {
    const staffId = await resolveOwnStaffId(req.user.id);
    if (!staffId) return res.status(404).json({ error: 'No staff record linked to your account' });

    const { leave_type_id, start_date, end_date, reason } = req.body;
    if (!leave_type_id || !start_date || !end_date) {
      return res.status(400).json({ error: 'leave_type_id, start_date and end_date are required' });
    }
    const days = Math.round((new Date(end_date) - new Date(start_date)) / 86400000) + 1;
    if (days < 1) return res.status(400).json({ error: 'end_date must be on or after start_date' });

    const result = await pool.query(`
      INSERT INTO leave_requests (staff_id, leave_type_id, start_date, end_date, days, reason)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [staffId, leave_type_id, start_date, end_date, days, reason || null]);
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.put('/leave-requests/:id/approve', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      UPDATE leave_requests lr SET status = 'approved', approved_by = $1, approved_at = NOW()
      FROM staff s
      WHERE lr.id = $2 AND lr.status = 'pending' AND lr.staff_id = s.id AND s.school_id = $3
      RETURNING lr.*
    `, [req.user.id, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Request not found or already resolved' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.put('/leave-requests/:id/reject', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      UPDATE leave_requests lr SET status = 'rejected', approved_by = $1, approved_at = NOW()
      FROM staff s
      WHERE lr.id = $2 AND lr.status = 'pending' AND lr.staff_id = s.id AND s.school_id = $3
      RETURNING lr.*
    `, [req.user.id, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Request not found or already resolved' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ═══════════════════ STAFF DOCUMENTS ═══════════════════

const DOC_ALLOWED = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png'];
const uploadDoc = multer({
  storage: multer.memoryStorage(),
  // Kept under Vercel serverless functions' ~4.5MB request body cap.
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!DOC_ALLOWED.includes(ext)) return cb(new Error('Only PDF, Word or image files are allowed'));
    cb(null, true);
  },
});

router.get('/staff/:staffId/documents', async (req, res) => {
  try {
    if (!(await requireOwnStaffOrAdmin(req, res, req.params.staffId))) return;
    const result = await pool.query('SELECT * FROM staff_documents WHERE staff_id = $1 ORDER BY created_at DESC', [req.params.staffId]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/staff/:staffId/documents', authorize('admin', 'super_admin'), (req, res) => {
  uploadDoc.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    try {
      const { title, doc_type } = req.body;
      const fileUrl = await saveUploadedFile(req.file, 'staff-documents');
      const result = await pool.query(`
        INSERT INTO staff_documents (staff_id, school_id, title, doc_type, file_url, uploaded_by)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
      `, [req.params.staffId, req.user.school_id, title || req.file.originalname, doc_type || 'other', fileUrl, req.user.id]);
      res.status(201).json(result.rows[0]);
    } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); }
  });
});

// PATCH /hr/documents/:id — rename or retype a document
router.patch('/documents/:id', authorize('admin', 'super_admin'), async (req, res) => {
  const { title, doc_type } = req.body;
  if (!title && !doc_type) return res.status(400).json({ error: 'Provide title or doc_type' });
  try {
    const result = await pool.query(
      `UPDATE staff_documents SET
        title    = COALESCE($1, title),
        doc_type = COALESCE($2, doc_type)
       WHERE id = $3 AND school_id = $4 RETURNING *`,
      [title || null, doc_type || null, req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Document not found' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.delete('/documents/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM staff_documents WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Document not found' });
    res.json({ message: 'Document removed' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ═══════════════ DISCIPLINARY & PERFORMANCE ═══════════════

router.get('/staff/:staffId/records', async (req, res) => {
  try {
    if (!(await requireOwnStaffOrAdmin(req, res, req.params.staffId))) return;
    const result = await pool.query('SELECT * FROM staff_records WHERE staff_id = $1 ORDER BY record_date DESC', [req.params.staffId]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/staff/:staffId/records', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { record_type, title, description, record_date } = req.body;
    if (!record_type || !title) return res.status(400).json({ error: 'record_type and title are required' });
    const result = await pool.query(`
      INSERT INTO staff_records (staff_id, school_id, record_type, title, description, record_date, recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
    `, [req.params.staffId, req.user.school_id, record_type, title, description || null, record_date || new Date(), req.user.id]);
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.delete('/records/:id', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM staff_records WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Record not found' });
    res.json({ message: 'Record removed' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
