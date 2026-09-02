const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);

// ═══════════════════════════════════════════════════════
// MAINTENANCE REQUESTS
// ═══════════════════════════════════════════════════════

router.get('/requests', async (req, res) => {
  try {
    const { status, priority, category } = req.query;
    const params = [req.user.school_id];
    const where = ['mr.school_id = $1'];
    let idx = 2;
    if (status)   { where.push(`mr.status = $${idx++}`);   params.push(status); }
    if (priority) { where.push(`mr.priority = $${idx++}`); params.push(priority); }
    if (category) { where.push(`mr.category = $${idx++}`); params.push(category); }

    const result = await pool.query(`
      SELECT mr.*,
        ru.first_name || ' ' || ru.last_name AS reported_by_name,
        au.first_name || ' ' || au.last_name AS assigned_to_name
      FROM maintenance_requests mr
      LEFT JOIN users ru ON ru.id = mr.reported_by
      LEFT JOIN users au ON au.id = mr.assigned_to
      WHERE ${where.join(' AND ')}
      ORDER BY
        CASE mr.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END,
        mr.created_at DESC
    `, params);
    res.json(result.rows);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

router.post('/requests', async (req, res) => {
  try {
    const { title, description, location, category, priority, assigned_to, contractor_name, contractor_phone, estimated_cost, notes } = req.body;
    const result = await pool.query(`
      INSERT INTO maintenance_requests
        (school_id, title, description, location, category, priority, reported_by, assigned_to, contractor_name, contractor_phone, estimated_cost, notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *
    `, [req.user.school_id, title, description||null, location||null, category||'general', priority||'normal',
        req.user.id, assigned_to||null, contractor_name||null, contractor_phone||null, estimated_cost||null, notes||null]);
    res.status(201).json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

router.put('/requests/:id', async (req, res) => {
  try {
    const { title, description, location, category, priority, status, assigned_to, contractor_name, contractor_phone, estimated_cost, actual_cost, notes } = req.body;
    const result = await pool.query(`
      UPDATE maintenance_requests SET
        title = COALESCE($1, title),
        description = $2, location = $3,
        category = COALESCE($4, category),
        priority = COALESCE($5, priority),
        status = COALESCE($6, status),
        assigned_to = $7, contractor_name = $8, contractor_phone = $9,
        estimated_cost = $10, actual_cost = $11, notes = $12,
        resolved_at = CASE WHEN $6 = 'resolved' AND resolved_at IS NULL THEN NOW()
                           WHEN $6 IN ('open','in_progress','on_hold') THEN NULL
                           ELSE resolved_at END,
        updated_at = NOW()
      WHERE id = $13 AND school_id = $14 RETURNING *
    `, [title||null, description||null, location||null, category||null, priority||null, status||null,
        assigned_to||null, contractor_name||null, contractor_phone||null, estimated_cost||null, actual_cost||null,
        notes||null, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

router.get('/requests/:id/comments', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT mc.*, u.first_name || ' ' || u.last_name AS author_name
      FROM maintenance_comments mc
      LEFT JOIN users u ON u.id = mc.user_id
      WHERE mc.request_id = $1
        AND EXISTS (SELECT 1 FROM maintenance_requests WHERE id = $1 AND school_id = $2)
      ORDER BY mc.created_at ASC
    `, [req.params.id, req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/requests/:id/comments', async (req, res) => {
  try {
    const { comment } = req.body;
    const result = await pool.query(`
      INSERT INTO maintenance_comments (request_id, user_id, comment)
      SELECT $1, $2, $3 WHERE EXISTS (
        SELECT 1 FROM maintenance_requests WHERE id = $1 AND school_id = $4
      ) RETURNING *
    `, [req.params.id, req.user.id, comment, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ═══════════════════════════════════════════════════════
// ASSETS
// ═══════════════════════════════════════════════════════

router.get('/assets', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT a.*, s.first_name || ' ' || s.last_name AS assigned_to_name
      FROM assets a
      LEFT JOIN staff s ON s.id = a.assigned_to
      WHERE a.school_id = $1
      ORDER BY a.category, a.name
    `, [req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/assets', authorize('admin','super_admin','admin_officer','finance'), async (req, res) => {
  try {
    const { name, category, description, serial_number, brand, model, location, assigned_to, condition, purchase_date, purchase_price, supplier, warranty_expiry, notes } = req.body;
    const countRes = await pool.query('SELECT COUNT(*) FROM assets WHERE school_id = $1', [req.user.school_id]);
    const seq = String(parseInt(countRes.rows[0].count) + 1).padStart(4, '0');
    const asset_number = `AST-${new Date().getFullYear()}-${seq}`;
    const result = await pool.query(`
      INSERT INTO assets
        (school_id, asset_number, name, category, description, serial_number, brand, model, location, assigned_to, condition, purchase_date, purchase_price, supplier, warranty_expiry, notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *
    `, [req.user.school_id, asset_number, name, category||'other', description||null, serial_number||null,
        brand||null, model||null, location||null, assigned_to||null, condition||'good',
        purchase_date||null, purchase_price||null, supplier||null, warranty_expiry||null, notes||null]);
    res.status(201).json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

router.put('/assets/:id', authorize('admin','super_admin','admin_officer','finance'), async (req, res) => {
  try {
    const { name, category, description, serial_number, brand, model, location, assigned_to, condition, purchase_date, purchase_price, supplier, warranty_expiry, is_active, notes } = req.body;
    const result = await pool.query(`
      UPDATE assets SET
        name=$1, category=$2, description=$3, serial_number=$4, brand=$5, model=$6,
        location=$7, assigned_to=$8, condition=$9, purchase_date=$10, purchase_price=$11,
        supplier=$12, warranty_expiry=$13, is_active=$14, notes=$15, updated_at=NOW()
      WHERE id=$16 AND school_id=$17 RETURNING *
    `, [name, category, description||null, serial_number||null, brand||null, model||null,
        location||null, assigned_to||null, condition||'good', purchase_date||null, purchase_price||null,
        supplier||null, warranty_expiry||null, is_active !== false, notes||null,
        req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ═══════════════════════════════════════════════════════
// STORES / INVENTORY
// ═══════════════════════════════════════════════════════

router.get('/store/items', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM store_items WHERE school_id=$1 ORDER BY category, name',
      [req.user.school_id]
    );
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/store/items', authorize('admin','super_admin','admin_officer','finance'), async (req, res) => {
  try {
    const { name, category, unit, quantity_in_stock, reorder_level, unit_cost, location, notes } = req.body;
    const countRes = await pool.query('SELECT COUNT(*) FROM store_items WHERE school_id=$1', [req.user.school_id]);
    const item_code = `STR-${String(parseInt(countRes.rows[0].count) + 1).padStart(4, '0')}`;
    const result = await pool.query(`
      INSERT INTO store_items (school_id, item_code, name, category, unit, quantity_in_stock, reorder_level, unit_cost, location, notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *
    `, [req.user.school_id, item_code, name, category||'stationery', unit||'piece',
        quantity_in_stock||0, reorder_level||0, unit_cost||0, location||null, notes||null]);
    res.status(201).json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

router.put('/store/items/:id', authorize('admin','super_admin','admin_officer','finance'), async (req, res) => {
  try {
    const { name, category, unit, reorder_level, unit_cost, location, notes } = req.body;
    const result = await pool.query(`
      UPDATE store_items SET name=$1, category=$2, unit=$3, reorder_level=$4, unit_cost=$5, location=$6, notes=$7, updated_at=NOW()
      WHERE id=$8 AND school_id=$9 RETURNING *
    `, [name, category, unit, reorder_level||0, unit_cost||0, location||null, notes||null, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/store/transactions', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { item_id, type, quantity, reference, notes, issued_to } = req.body;
    if (!['in','out'].includes(type)) return res.status(400).json({ error: 'type must be in or out' });

    const itemRes = await client.query(
      'SELECT * FROM store_items WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [item_id, req.user.school_id]
    );
    if (!itemRes.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Item not found' }); }
    const item = itemRes.rows[0];

    if (type === 'out' && parseFloat(quantity) > parseFloat(item.quantity_in_stock)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Insufficient stock. Available: ${item.quantity_in_stock} ${item.unit}` });
    }

    const delta = type === 'in' ? parseFloat(quantity) : -parseFloat(quantity);
    await client.query('UPDATE store_items SET quantity_in_stock = quantity_in_stock + $1, updated_at=NOW() WHERE id=$2', [delta, item_id]);

    const txRes = await client.query(`
      INSERT INTO store_transactions (school_id, item_id, type, quantity, reference, notes, issued_to, recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
    `, [req.user.school_id, item_id, type, quantity, reference||null, notes||null, issued_to||null, req.user.id]);

    await client.query('COMMIT');
    res.status(201).json(txRes.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally { client.release(); }
});

router.get('/store/transactions', async (req, res) => {
  try {
    const { item_id } = req.query;
    const params = [req.user.school_id];
    let where = 'st.school_id = $1';
    if (item_id) { where += ' AND st.item_id = $2'; params.push(item_id); }
    const result = await pool.query(`
      SELECT st.*, si.name AS item_name, si.unit,
             u.first_name || ' ' || u.last_name AS recorded_by_name
      FROM store_transactions st
      JOIN store_items si ON si.id = st.item_id
      LEFT JOIN users u ON u.id = st.recorded_by
      WHERE ${where}
      ORDER BY st.created_at DESC LIMIT 300
    `, params);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ═══════════════════════════════════════════════════════
// PURCHASE REQUESTS
// ═══════════════════════════════════════════════════════

router.get('/purchase-requests', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT pr.*,
        ru.first_name || ' ' || ru.last_name AS requested_by_name,
        au.first_name || ' ' || au.last_name AS approved_by_name
      FROM purchase_requests pr
      LEFT JOIN users ru ON ru.id = pr.requested_by
      LEFT JOIN users au ON au.id = pr.approved_by
      WHERE pr.school_id = $1 ORDER BY pr.created_at DESC
    `, [req.user.school_id]);

    if (result.rows.length > 0) {
      const ids = result.rows.map(r => r.id);
      const itemsRes = await pool.query(
        'SELECT * FROM purchase_request_items WHERE request_id = ANY($1) ORDER BY sort_order',
        [ids]
      );
      const map = {};
      itemsRes.rows.forEach(i => { (map[i.request_id] = map[i.request_id] || []).push(i); });
      result.rows.forEach(r => { r.items = map[r.id] || []; });
    }
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/purchase-requests', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { title, department, notes, items } = req.body;
    const total = (items||[]).reduce((s, i) => s + (parseFloat(i.estimated_unit_cost)||0) * (parseFloat(i.quantity)||1), 0);
    const prRes = await client.query(`
      INSERT INTO purchase_requests (school_id, title, requested_by, department, notes, total_estimated)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [req.user.school_id, title, req.user.id, department||null, notes||null, total]);
    const pr = prRes.rows[0];
    for (let i = 0; i < (items||[]).length; i++) {
      const it = items[i];
      await client.query(
        'INSERT INTO purchase_request_items (request_id, description, quantity, unit, estimated_unit_cost, sort_order) VALUES ($1,$2,$3,$4,$5,$6)',
        [pr.id, it.description, it.quantity||1, it.unit||null, it.estimated_unit_cost||null, i]
      );
    }
    await client.query('COMMIT');
    res.status(201).json(pr);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally { client.release(); }
});

router.patch('/purchase-requests/:id/status', authorize('admin','super_admin','admin_officer','finance'), async (req, res) => {
  try {
    const { status, notes } = req.body;
    const result = await pool.query(`
      UPDATE purchase_requests SET
        status = $1,
        approved_by = CASE WHEN $1 = 'approved' THEN $2 ELSE approved_by END,
        approved_at = CASE WHEN $1 = 'approved' AND approved_at IS NULL THEN NOW() ELSE approved_at END,
        notes = COALESCE($3, notes),
        updated_at = NOW()
      WHERE id = $4 AND school_id = $5 RETURNING *
    `, [status, req.user.id, notes||null, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

module.exports = router;
