const router = require('express').Router();
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess } = require('../middleware/auth');
const zra = require('../services/zraService');
const { logAudit } = require('../utils/auditLog');

router.use(authenticate);

// Best-effort ZRA sale submission — never throws, always resolves.
// Called after a payment is committed; failures are recorded on the
// payment row so an admin can retry via the resync endpoint.
async function syncPaymentToZra(schoolId, payment, studentName, feeType) {
  try {
    const settings = await zra.getSettings(schoolId);
    if (!zra.isInitialized(settings)) return;

    const result = await zra.submitSale(settings, {
      amount: payment.amount,
      payment_method: payment.payment_method,
      student_name: studentName,
      fee_type: feeType,
    });

    await pool.query(`
      UPDATE fee_payments SET
        zra_rcpt_no = $1, zra_intrl_data = $2, zra_rcpt_sign = $3,
        zra_sdc_id = $4, zra_mrc_no = $5, zra_synced_at = NOW(), zra_sync_error = NULL
      WHERE id = $6
    `, [result.rcptNo, result.intrlData, result.rcptSign, result.sdcId, result.mrcNo, payment.id]);

    await pool.query('UPDATE zra_settings SET last_sales_no = $1 WHERE school_id = $2', [result.invcNo, schoolId]);
  } catch (err) {
    await pool.query('UPDATE fee_payments SET zra_sync_error = $1 WHERE id = $2', [err.message, payment.id]).catch(() => {});
  }
}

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
    const amt = parseFloat(amount);

    if (!invoice_id || !student_id) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'invoice_id and student_id are required' });
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'amount must be a positive number' });
    }

    // Lock the invoice row and verify it genuinely belongs to this student
    // and this school before trusting anything else in the request body.
    const invoiceCheck = await client.query(`
      SELECT fi.* FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      WHERE fi.id = $1 AND fi.student_id = $2 AND s.school_id = $3
      FOR UPDATE
    `, [invoice_id, student_id, req.user.school_id]);
    const invoice = invoiceCheck.rows[0];
    if (!invoice) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Invoice not found for this student' });
    }
    if (invoice.status === 'paid') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This invoice is already fully paid' });
    }
    const outstanding = parseFloat(invoice.amount_due) - parseFloat(invoice.amount_paid);
    if (amt > outstanding + 0.005) { // small epsilon for float rounding
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Amount exceeds outstanding balance of K ${outstanding.toFixed(2)}` });
    }

    // Record payment
    const paymentRes = await client.query(`
      INSERT INTO fee_payments (invoice_id, student_id, amount, payment_method, reference_number, received_by, notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
    `, [invoice_id, student_id, amt, payment_method, reference_number, req.user.id, notes]);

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
    `, [amt, invoice_id]);

    await client.query('COMMIT');
    res.status(201).json({ payment: paymentRes.rows[0], invoice: invoiceRes.rows[0] });

    logAudit(req, {
      action: 'create', entityType: 'fee_payment', entityId: paymentRes.rows[0].id,
      entityLabel: `K ${amt.toFixed(2)} — ${invoiceRes.rows[0].fee_type}`,
      after: paymentRes.rows[0],
    });

    // Fire-and-forget: report the sale to ZRA if VSDC is configured. The
    // response is already sent above, so nothing here can affect the
    // client-visible payment result — a ZRA outage never blocks fee
    // collection, it just leaves zra_synced_at null for later retry.
    pool.query('SELECT first_name, last_name, school_id FROM students WHERE id = $1', [student_id])
      .then(studentRes => {
        const student = studentRes.rows[0];
        if (student) {
          return syncPaymentToZra(student.school_id, paymentRes.rows[0], `${student.first_name} ${student.last_name}`, invoiceRes.rows[0]?.fee_type);
        }
      })
      .catch(err => console.error('ZRA sync lookup failed:', err.message));
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// POST /api/fees/payments/:id/zra-resync — retry ZRA submission for a payment
router.post('/payments/:id/zra-resync', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT fp.*, s.first_name, s.last_name, s.school_id, fi.fee_type
      FROM fee_payments fp
      JOIN students s ON s.id = fp.student_id
      JOIN fee_invoices fi ON fi.id = fp.invoice_id
      WHERE fp.id = $1 AND s.school_id = $2
    `, [req.params.id, req.user.school_id]);
    const p = result.rows[0];
    if (!p) return res.status(404).json({ error: 'Payment not found' });

    await syncPaymentToZra(p.school_id, p, `${p.first_name} ${p.last_name}`, p.fee_type);

    const updated = await pool.query('SELECT * FROM fee_payments WHERE id = $1', [req.params.id]);
    res.json(updated.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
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
    const zraSettings = await zra.getSettings(req.user.school_id);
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

    if (p.zra_sdc_id) {
      const qrPayload = `TPIN:${zraSettings?.tpin || ''}|SDC:${p.zra_sdc_id}|RCPT:${p.zra_rcpt_no}|SIGN:${p.zra_rcpt_sign}`;
      const qrPng = await QRCode.toBuffer(qrPayload, { width: 110, margin: 1 });

      const boxTop = doc.y;
      doc.roundedRect(50, boxTop, doc.page.width - 100, 100, 6).fillAndStroke('#F1F5F9', '#E2E8F0');
      doc.image(qrPng, 60, boxTop + 10, { width: 80, height: 80 });

      const textX = 155;
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10).text('ZRA Smart Invoice — Fiscal Receipt', textX, boxTop + 10);
      doc.font('Helvetica').fontSize(8).fillColor('#475569');
      doc.text(`SDC ID: ${p.zra_sdc_id}   MRC No: ${p.zra_mrc_no || '—'}`, textX, boxTop + 28);
      doc.text(`Receipt No: ${p.zra_rcpt_no}`, textX, boxTop + 42);
      doc.text(`Signature: ${p.zra_rcpt_sign || '—'}`, textX, boxTop + 56, { width: doc.page.width - textX - 60 });
      doc.y = boxTop + 110;
    } else if (zraSettings?.vsdc_base_url) {
      doc.font('Helvetica').fontSize(8).fillColor('#94A3B8').text('ZRA fiscalisation pending — this receipt has not yet been confirmed by Smart Invoice.', { align: 'center' });
      doc.moveDown(0.5);
    }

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
