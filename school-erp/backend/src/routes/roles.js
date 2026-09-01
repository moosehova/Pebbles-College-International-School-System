const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

const VALID_PORTALS = ['admin', 'teacher', 'parent', 'student', 'driver', 'librarian', 'finance'];

// GET /api/roles — all roles for this school (any authenticated user)
router.get('/', authenticate, async (req, res) => {
  try {
    const rows = await pool.query(
      'SELECT * FROM roles WHERE school_id = $1 ORDER BY is_system DESC, label ASC',
      [req.user.school_id]
    );
    res.json(rows.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/roles — create a custom role (admin only)
router.post('/', authenticate, authorize('admin', 'super_admin'), async (req, res) => {
  const { label, base_portal } = req.body;
  if (!label?.trim()) return res.status(400).json({ error: 'label is required' });
  if (!VALID_PORTALS.includes(base_portal)) return res.status(400).json({ error: `base_portal must be one of: ${VALID_PORTALS.join(', ')}` });

  const slug = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (!slug) return res.status(400).json({ error: 'Invalid label' });

  try {
    const result = await pool.query(
      `INSERT INTO roles (school_id, slug, label, base_portal, is_system)
       VALUES ($1, $2, $3, $4, false) RETURNING *`,
      [req.user.school_id, slug, label.trim(), base_portal]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'A role with that name already exists' });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PATCH /api/roles/:id — rename a role's display label (slug stays unchanged)
router.patch('/:id', authenticate, authorize('admin', 'super_admin'), async (req, res) => {
  const { label } = req.body;
  if (!label?.trim()) return res.status(400).json({ error: 'label is required' });
  try {
    const result = await pool.query(
      'UPDATE roles SET label = $1 WHERE id = $2 AND school_id = $3 RETURNING *',
      [label.trim(), req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Role not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/roles/:id — delete a non-system role
// Users on this role have their role set to NULL (they lose portal access until reassigned).
router.delete('/:id', authenticate, authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const row = await pool.query(
      'SELECT slug, is_system FROM roles WHERE id = $1 AND school_id = $2',
      [req.params.id, req.user.school_id]
    );
    if (!row.rows[0]) return res.status(404).json({ error: 'Role not found' });
    if (row.rows[0].is_system) return res.status(400).json({ error: 'System roles cannot be deleted' });

    const { slug } = row.rows[0];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Clear role from any users — they lose portal access until reassigned
      await client.query(
        'UPDATE users SET role = NULL WHERE role = $1 AND school_id = $2',
        [slug, req.user.school_id]
      );
      // Remove stored permission config for this role
      await client.query(
        'DELETE FROM role_permissions WHERE school_id = $1 AND role = $2',
        [req.user.school_id, slug]
      );
      await client.query('DELETE FROM roles WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
      await client.query('COMMIT');
      res.json({ ok: true, slug });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
