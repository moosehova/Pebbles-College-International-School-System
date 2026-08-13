const router = require('express').Router();
const pool = require('../config/database');
const { authenticate } = require('../middleware/auth');
const lencoSandbox = require('../services/payments/lencoSandbox');

router.use(authenticate);

// Resolve a fee_payments-style write once a transaction succeeds. Registered
// once at module load — the sandbox provider calls this after its simulated
// delay, exactly like a real webhook handler would.
lencoSandbox.onComplete(async ({ external_id, status, failure_reason }) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const txRes = await client.query(
      `SELECT * FROM payment_transactions WHERE external_id = $1 AND status = 'pending' FOR UPDATE`,
      [external_id]
    );
    const tx = txRes.rows[0];
    if (!tx) { await client.query('ROLLBACK'); return; }

    await client.query(
      `UPDATE payment_transactions SET status = $1, failure_reason = $2, completed_at = NOW() WHERE id = $3`,
      [status, failure_reason || null, tx.id]
    );

    if (status === 'successful') {
      await client.query(`
        INSERT INTO fee_payments (invoice_id, student_id, amount, payment_method, reference_number, received_by, notes)
        VALUES ($1,$2,$3,'Lenco',$4,$5,'Paid via Lenco (parent portal)')
      `, [tx.invoice_id, tx.student_id, tx.amount, tx.external_id, tx.initiated_by]);

      await client.query(`
        UPDATE fee_invoices SET
          amount_paid = amount_paid + $1,
          status = CASE
            WHEN amount_paid + $1 >= amount_due THEN 'paid'
            WHEN amount_paid + $1 > 0 THEN 'partial'
            ELSE 'unpaid'
          END
        WHERE id = $2
      `, [tx.amount, tx.invoice_id]);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Lenco completion handling failed:', err.message);
  } finally {
    client.release();
  }
});

// POST /api/payments/lenco/initiate — student/parent-initiated fee payment
router.post('/lenco/initiate', async (req, res) => {
  try {
    const { invoice_id, phone, amount } = req.body;
    if (!invoice_id || !phone || !amount) {
      return res.status(400).json({ error: 'invoice_id, phone and amount are required' });
    }

    const invoiceRes = await pool.query(`
      SELECT fi.*, s.school_id FROM fee_invoices fi JOIN students s ON s.id = fi.student_id WHERE fi.id = $1
    `, [invoice_id]);
    const invoice = invoiceRes.rows[0];
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    if (invoice.school_id !== req.user.school_id) return res.status(403).json({ error: 'Not permitted' });

    // Parents may only pay invoices for their own linked children.
    if (req.user.role === 'parent') {
      const linkRes = await pool.query(`
        SELECT 1 FROM parents p
        JOIN parent_student_links psl ON psl.parent_id = p.id
        WHERE p.user_id = $1 AND psl.student_id = $2
      `, [req.user.id, invoice.student_id]);
      if (!linkRes.rows[0]) return res.status(403).json({ error: 'Not permitted' });
    }

    const { external_id } = await lencoSandbox.initiate({ phone, amount, reference: invoice_id });

    const txRes = await pool.query(`
      INSERT INTO payment_transactions (school_id, student_id, invoice_id, provider, external_id, phone, amount, initiated_by)
      VALUES ($1,$2,$3,'lenco_sandbox',$4,$5,$6,$7) RETURNING *
    `, [req.user.school_id, invoice.student_id, invoice_id, external_id, phone, amount, req.user.id]);

    res.status(201).json(txRes.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/payments/lenco/status/:id — poll a transaction (frontend calls this every couple seconds)
router.get('/lenco/status/:id', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM payment_transactions WHERE id = $1 AND school_id = $2',
      [req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Transaction not found' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/payments/lenco/collections — proxy to Lenco API for admin reconciliation
router.get('/lenco/collections', async (req, res) => {
  try {
    const apiKey = process.env.LENCO_API_KEY;
    if (!apiKey) return res.status(503).json({ error: 'Lenco API key not configured' });

    const params = new URLSearchParams();
    if (req.query.page)   params.set('page', req.query.page);
    if (req.query.from)   params.set('from', req.query.from);
    if (req.query.to)     params.set('to', req.query.to);
    if (req.query.status) params.set('status', req.query.status);
    if (req.query.type)   params.set('type', req.query.type);
    params.set('country', 'zm');

    const url = `https://api.lenco.co/access/v2/collections?${params}`;
    const upstream = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15000),
    });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err) {
    console.error('Lenco collections fetch failed:', err.message);
    res.status(502).json({ error: 'Failed to reach Lenco API' });
  }
});

module.exports = router;
