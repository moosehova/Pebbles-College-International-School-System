const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
router.use(authenticate);

// GET /api/settings — school profile + bank details
router.get('/', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, address, phone, email, logo_url,
              bank_name, bank_account, bank_branch, swift_code, mobile_money, payment_instructions
       FROM schools WHERE id = $1`,
      [req.user.school_id]
    );
    res.json(result.rows[0] || {});
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/settings — update school profile + bank details
router.put('/', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const { name, address, phone, email, bank_name, bank_account, bank_branch, swift_code, mobile_money, payment_instructions } = req.body;
    const result = await pool.query(
      `UPDATE schools SET
        name = COALESCE($1, name),
        address = COALESCE($2, address),
        phone = COALESCE($3, phone),
        email = COALESCE($4, email),
        bank_name = $5,
        bank_account = $6,
        bank_branch = $7,
        swift_code = $8,
        mobile_money = $9,
        payment_instructions = $10
       WHERE id = $11 RETURNING *`,
      [name, address, phone, email, bank_name || null, bank_account || null, bank_branch || null, swift_code || null, mobile_money || null, payment_instructions || null, req.user.school_id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
