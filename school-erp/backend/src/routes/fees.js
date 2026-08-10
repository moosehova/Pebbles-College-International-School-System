const router = require('express').Router();
const PDFDocument = require('pdfkit');
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess } = require('../middleware/auth');

router.use(authenticate);

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// GET /api/fees/summary — school-wide fee summary
router.get('/summary', authorize('admin','super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        SUM(fi.amount_due) as total_billed,
        SUM(fi.amount_paid) as total_collected,
        SUM(fi.amount_due - fi.amount_paid) as total_outstanding,
        COUNT(*) FILTER (WHERE fi.status = 'unpaid') as unpaid_count,
        COUNT(*) FILTER (WHERE fi.status = 'partial') as partial_count,
        COUNT(*) FILTER (WHERE fi.status = 'paid') as paid_count
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      WHERE s.school_id = $1
    `, [req.user.school_id]);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/fees/student/:id
router.get('/student/:id', requireStudentAccess(), async (req, res) => {
  try {
    const invoices = await pool.query(`
      SELECT fi.*, t.name as term_name
      FROM fee_invoices fi
      LEFT JOIN terms t ON t.id = fi.term_id
      WHERE fi.student_id = $1 ORDER BY fi.created_at DESC
    `, [req.params.id]);

    const payments = await pool.query(`
      SELECT fp.*, u.email as received_by_email, fi.fee_type
      FROM fee_payments fp
      LEFT JOIN users u ON u.id = fp.received_by
      LEFT JOIN fee_invoices fi ON fi.id = fp.invoice_id
      WHERE fp.student_id = $1 ORDER BY fp.payment_date DESC
    `, [req.params.id]);

    res.json({ invoices: invoices.rows, payments: payments.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/fees/invoice — create invoice
router.post('/invoice', authorize('admin','super_admin'), async (req, res) => {
  try {
    const { student_id, term_id, fee_type, amount_due, due_date } = req.body;
    const result = await pool.query(`
      INSERT INTO fee_invoices (student_id, term_id, fee_type, amount_due, due_date)
      VALUES ($1,$2,$3,$4,$5) RETURNING *
    `, [student_id, term_id, fee_type, amount_due, due_date]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/fees/payment — record a payment
router.post('/payment', authorize('admin','super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { invoice_id, student_id, amount, payment_method, reference_number, notes } = req.body;

    // Record payment
    const paymentRes = await client.query(`
      INSERT INTO fee_payments (invoice_id, student_id, amount, payment_method, reference_number, received_by, notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
    `, [invoice_id, student_id, amount, payment_method, reference_number, req.user.id, notes]);

    // Update invoice
    const invoiceRes = await client.query(`
      UPDATE fee_invoices SET
        amount_paid = amount_paid + $1,
        status = CASE
          WHEN amount_paid + $1 >= amount_due THEN 'paid'
          WHEN amount_paid + $1 > 0 THEN 'partial'
          ELSE 'unpaid'
        END
      WHERE id = $2 RETURNING *
    `, [amount, invoice_id]);

    await client.query('COMMIT');
    res.status(201).json({ payment: paymentRes.rows[0], invoice: invoiceRes.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// GET /api/fees/payments — recent payments
router.get('/payments', authorize('admin','super_admin'), async (req, res) => {
  try {
    const { limit = 20, page = 1 } = req.query;
    const offset = (page - 1) * limit;
    const result = await pool.query(`
      SELECT fp.*, s.first_name || ' ' || s.last_name as student_name,
             s.student_number, fi.fee_type, fi.amount_due
      FROM fee_payments fp
      JOIN students s ON s.id = fp.student_id
      JOIN fee_invoices fi ON fi.id = fp.invoice_id
      WHERE s.school_id = $1
      ORDER BY fp.payment_date DESC
      LIMIT $2 OFFSET $3
    `, [req.user.school_id, limit, offset]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/fees/payments/export.csv
router.get('/payments/export.csv', authorize('admin','super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT fp.payment_date, s.student_number, s.first_name, s.last_name,
             fi.fee_type, fp.amount, fp.payment_method, fp.reference_number
      FROM fee_payments fp
      JOIN students s ON s.id = fp.student_id
      JOIN fee_invoices fi ON fi.id = fp.invoice_id
      WHERE s.school_id = $1
      ORDER BY fp.payment_date DESC
    `, [req.user.school_id]);

    const header = ['Date', 'Student Number', 'First Name', 'Last Name', 'Fee Type', 'Amount (ZMW)', 'Method', 'Reference'];
    const lines = [header.join(',')];
    for (const r of result.rows) {
      lines.push([
        new Date(r.payment_date).toISOString().split('T')[0],
        r.student_number, r.first_name, r.last_name, r.fee_type, r.amount, r.payment_method, r.reference_number,
      ].map(csvCell).join(','));
    }

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="fee-payments-${new Date().toISOString().split('T')[0]}.csv"`);
    res.send(lines.join('\n'));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/fees/payments/:id/receipt.pdf — admin, or the payer's own parent/student account
router.get('/payments/:id/receipt.pdf', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT fp.*, s.first_name, s.last_name, s.student_number, s.user_id as student_user_id,
             fi.fee_type, fi.amount_due,
             sc.name as school_name, sc.address as school_address
      FROM fee_payments fp
      JOIN students s ON s.id = fp.student_id
      JOIN fee_invoices fi ON fi.id = fp.invoice_id
      JOIN schools sc ON sc.id = s.school_id
      WHERE fp.id = $1 AND s.school_id = $2
    `, [req.params.id, req.user.school_id]);
    const p = result.rows[0];
    if (!p) return res.status(404).json({ error: 'Payment not found' });

    if (!['admin', 'super_admin'].includes(req.user.role)) {
      if (req.user.role === 'student') {
        if (p.student_user_id !== req.user.id) return res.status(403).json({ error: 'Not permitted' });
      } else if (req.user.role === 'parent') {
        const linkRes = await pool.query(`
          SELECT 1 FROM parents pa JOIN parent_student_links psl ON psl.parent_id = pa.id
          WHERE pa.user_id = $1 AND psl.student_id = $2
        `, [req.user.id, p.student_id]);
        if (!linkRes.rows[0]) return res.status(403).json({ error: 'Not permitted' });
      } else {
        return res.status(403).json({ error: 'Not permitted' });
      }
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${p.reference_number || p.id}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    doc.pipe(res);

    doc.fontSize(18).font('Helvetica-Bold').text(p.school_name, { align: 'center' });
    doc.fontSize(10).font('Helvetica').fillColor('#64748B').text(p.school_address || '', { align: 'center' });
    doc.moveDown(1.5);
    doc.fillColor('#0F172A').fontSize(14).font('Helvetica-Bold').text('Payment Receipt', { align: 'center' });
    doc.moveDown(1.5);

    const row = (label, value) => {
      doc.font('Helvetica').fontSize(11).fillColor('#475569').text(label, { continued: true, width: 200 });
      doc.font('Helvetica-Bold').fillColor('#0F172A').text(value || '—');
    };

    row('Receipt No:', p.reference_number || p.id);
    row('Date:', new Date(p.payment_date).toLocaleDateString());
    row('Student:', `${p.first_name} ${p.last_name} (${p.student_number})`);
    row('Fee Type:', p.fee_type);
    row('Payment Method:', p.payment_method);
    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#1C4ED8').text(`Amount Paid: K ${parseFloat(p.amount).toLocaleString()}`);
    doc.moveDown(2);
    doc.font('Helvetica').fontSize(9).fillColor('#94A3B8').text('This is a system-generated receipt.', { align: 'center' });

    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/fees/structures
router.get('/structures', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT fs.*, gl.name as grade_name, t.name as term_name
      FROM fee_structures fs
      LEFT JOIN grade_levels gl ON gl.id = fs.grade_level_id
      LEFT JOIN terms t ON t.id = fs.term_id
      WHERE fs.school_id = $1 ORDER BY gl.sort_order, fs.fee_type
    `, [req.user.school_id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/fees/structures
router.post('/structures', authorize('admin','super_admin'), async (req, res) => {
  try {
    const { grade_level_id, term_id, fee_type, amount, is_mandatory } = req.body;
    const result = await pool.query(`
      INSERT INTO fee_structures (school_id, grade_level_id, term_id, fee_type, amount, is_mandatory)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *
    `, [req.user.school_id, grade_level_id, term_id, fee_type, amount, is_mandatory !== false]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
