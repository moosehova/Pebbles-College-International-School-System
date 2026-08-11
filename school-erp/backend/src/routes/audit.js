const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate, authorize('admin', 'super_admin'));

// GET /api/audit-logs — recent audit trail for this school, optionally filtered
router.get('/', async (req, res) => {
  try {
    const { entity_type, action, limit = 100, page = 1 } = req.query;
    const offset = (page - 1) * limit;
    let query = `
      SELECT * FROM audit_logs WHERE school_id = $1
    `;
    const params = [req.user.school_id];

    if (entity_type) { params.push(entity_type); query += ` AND entity_type = $${params.length}`; }
    if (action) { params.push(action); query += ` AND action = $${params.length}`; }

    query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
