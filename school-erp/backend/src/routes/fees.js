const router = require('express').Router();
const path = require('path');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess, requireFinancialStudentAccess, requirePermission, checkFinancialPermission } = require('../middleware/auth');
const zra = require('../services/zraService');
const { logAudit } = require('../utils/auditLog');
const { sendMail } = require('../utils/mailer');
const { sendWhatsApp } = require('../utils/whatsapp');

const { getOrCreateIssuance } = require('../utils/documentIssuance');
const { MARGIN, BRAND, LOGO_PATH, FONT_REG, FONT_BOLD, registerFonts, fmtMoney, fmtDate, drawPageHeader, drawLabelValue, drawKeyFigureBox, drawTable, drawTotals, drawVerificationBlock, drawFooter } = require('../utils/pdfHelpers');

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
router.get('/summary', requirePermission('fees.view'), async (req, res) => {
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

// GET /api/fees/family — consolidated balances for all children linked to the logged-in parent
router.get('/family', authorize('parent'), async (req, res) => {
  try {
    // Primary lookup by user_id; email fallback heals stale/mismatched user_id
    let parent_id = (await pool.query(
      'SELECT id FROM parents WHERE user_id=$1 AND school_id=$2',
      [req.user.id, req.user.school_id]
    )).rows[0]?.id;
    if (!parent_id) {
      const uRow = (await pool.query('SELECT email FROM users WHERE id=$1', [req.user.id])).rows[0];
      if (uRow) {
        const pRow = (await pool.query(
          'SELECT id FROM parents WHERE school_id=$1 AND LOWER(email)=LOWER($2)',
          [req.user.school_id, uRow.email]
        )).rows[0];
        if (pRow) {
          parent_id = pRow.id;
          pool.query('UPDATE parents SET user_id=$1 WHERE id=$2 AND (user_id IS NULL OR user_id!=$1)',
            [req.user.id, parent_id]).catch(() => {});
        }
      }
    }
    if (!parent_id) return res.status(404).json({ error: 'Parent record not found' });

    const result = await pool.query(`
      SELECT
        s.id as student_id,
        s.first_name,
        s.last_name,
        s.student_number,
        lc.grade,
        lc.class_id,
        lc.class_name,
        COALESCE(SUM(fi.amount_due), 0) as total_billed,
        COALESCE(SUM(fi.amount_paid), 0) as total_paid,
        COALESCE(SUM(fi.amount_due - fi.amount_paid), 0) as balance,
        COUNT(fi.id) FILTER (WHERE fi.status != 'paid') as open_invoices
      FROM students s
      JOIN parent_student_links psl ON psl.student_id = s.id AND psl.parent_id = $1
      LEFT JOIN fee_invoices fi ON fi.student_id = s.id
      LEFT JOIN LATERAL (
        SELECT c.id as class_id, c.name as class_name, gl.name as grade
        FROM enrollments e
        JOIN classes c ON c.id = e.class_id
        JOIN grade_levels gl ON gl.id = c.grade_level_id
        WHERE e.student_id = s.id
        ORDER BY e.enrollment_date DESC LIMIT 1
      ) lc ON true
      GROUP BY s.id, s.first_name, s.last_name, s.student_number, lc.grade, lc.class_id, lc.class_name
      ORDER BY s.first_name
    `, [parent_id]);

    const children = result.rows.map(r => ({
      student_id: r.student_id,
      first_name: r.first_name,
      last_name: r.last_name,
      name: `${r.first_name} ${r.last_name}`,
      student_number: r.student_number,
      grade: r.grade,
      class_id: r.class_id,
      class_name: r.class_name,
      total_billed: parseFloat(r.total_billed),
      total_paid: parseFloat(r.total_paid),
      balance: parseFloat(r.balance),
      open_invoices: parseInt(r.open_invoices),
    }));

    const family_balance = children.reduce((sum, c) => sum + c.balance, 0);

    res.json({ children, family_balance });
  } catch (err) {
    console.error('[fees/family]', err);
    res.status(500).json({ error: 'Server error', detail: err.message });
  }
});

// GET /api/fees/invoices?status=unpaid,partial,paid — list all invoices for the school
router.get('/invoices', requirePermission('fees.view'), async (req, res) => {
  try {
    const { status } = req.query; // comma-separated statuses, default unpaid+partial
    const statuses = status ? status.split(',') : ['unpaid', 'partial'];
    const result = await pool.query(`
      SELECT fi.*, s.first_name, s.last_name, s.student_number,
             t.name as term_name, gl.name as grade_name, c.name as class_name,
             fi.amount_due - fi.amount_paid as balance
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      LEFT JOIN terms t ON t.id = fi.term_id
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      WHERE s.school_id = $1 AND fi.status = ANY($2)
      ORDER BY fi.created_at DESC
      LIMIT 200
    `, [req.user.school_id, statuses]);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/fees/student/:id
router.get('/student/:id', requireFinancialStudentAccess(), async (req, res) => {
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
// Accepts either:
//   items: [{description, amount}]  — multi-line invoice (preferred)
//   fee_type + amount_due           — legacy single-line
router.post('/invoice', requirePermission('fees.invoices.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { student_id, term_id, due_date, items, fee_type, amount_due } = req.body;

    let resolvedItems, total, label;
    if (Array.isArray(items) && items.length > 0) {
      resolvedItems = items.map(i => ({ description: String(i.description || '').trim(), amount: parseFloat(i.amount) || 0 }));
      total = resolvedItems.reduce((s, i) => s + i.amount, 0);
      label = resolvedItems.length === 1 ? resolvedItems[0].description : `${resolvedItems[0].description} + ${resolvedItems.length - 1} more`;
    } else {
      resolvedItems = [{ description: fee_type || 'Fee', amount: parseFloat(amount_due) || 0 }];
      total = resolvedItems[0].amount;
      label = resolvedItems[0].description;
    }

    const invRes = await client.query(`
      INSERT INTO fee_invoices (student_id, term_id, fee_type, amount_due, due_date)
      VALUES ($1,$2,$3,$4,$5) RETURNING *
    `, [student_id, term_id || null, label, total, due_date || null]);
    const inv = invRes.rows[0];

    for (let i = 0; i < resolvedItems.length; i++) {
      await client.query(`
        INSERT INTO fee_invoice_items (invoice_id, description, amount, sort_order)
        VALUES ($1,$2,$3,$4)
      `, [inv.id, resolvedItems[i].description, resolvedItems[i].amount, i]);
    }

    await client.query('COMMIT');
    res.status(201).json(inv);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// GET /api/fees/invoice/:id/items — fetch line items for an invoice
router.get('/invoice/:id/items', requirePermission('fees.view'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT fii.* FROM fee_invoice_items fii
      JOIN fee_invoices fi ON fi.id = fii.invoice_id
      JOIN students s ON s.id = fi.student_id
      WHERE fii.invoice_id = $1 AND s.school_id = $2
      ORDER BY fii.sort_order, fii.created_at
    `, [req.params.id, req.user.school_id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/fees/invoice/:id — edit invoice fields and/or line items
router.put('/invoice/:id', requirePermission('fees.invoices.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { due_date, term_id, items } = req.body;

    let setClause = `due_date = $1, term_id = $2`;
    const params = [due_date || null, term_id || null];
    let paramIdx = 3;

    if (Array.isArray(items) && items.length > 0) {
      const resolvedItems = items.map(i => ({ description: String(i.description || '').trim(), amount: parseFloat(i.amount) || 0 }));
      const total = resolvedItems.reduce((s, i) => s + i.amount, 0);
      const label = resolvedItems.length === 1 ? resolvedItems[0].description : `${resolvedItems[0].description} + ${resolvedItems.length - 1} more`;

      setClause += `, fee_type = $${paramIdx}, amount_due = $${paramIdx + 1}, status = CASE WHEN $${paramIdx + 1}::numeric <= amount_paid THEN 'paid' WHEN amount_paid > 0 THEN 'partial' ELSE 'unpaid' END`;
      params.push(label, total);
      paramIdx += 2;

      // Replace line items
      await client.query('DELETE FROM fee_invoice_items WHERE invoice_id = $1', [req.params.id]);
      for (let i = 0; i < resolvedItems.length; i++) {
        await client.query(`INSERT INTO fee_invoice_items (invoice_id, description, amount, sort_order) VALUES ($1,$2,$3,$4)`,
          [req.params.id, resolvedItems[i].description, resolvedItems[i].amount, i]);
      }
    } else {
      // Just update due_date / term_id — recalc status
      setClause += `, status = CASE WHEN amount_due <= amount_paid THEN 'paid' WHEN amount_paid > 0 THEN 'partial' ELSE 'unpaid' END`;
    }

    params.push(req.params.id, req.user.school_id);
    const result = await client.query(`
      UPDATE fee_invoices fi SET ${setClause}
      FROM students s
      WHERE fi.id = $${paramIdx} AND s.id = fi.student_id AND s.school_id = $${paramIdx + 1}
      RETURNING fi.*
    `, params);

    await client.query('COMMIT');
    if (!result.rows[0]) return res.status(404).json({ error: 'Invoice not found' });
    res.json(result.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// GET /api/fees/invoice/:id/pdf — generate professional invoice PDF
// Users with fees.documents.download permission (also requires fees.view), or a linked parent.
router.get('/invoice/:id/pdf', async (req, res) => {
  const { role } = req.user;
  if (role === 'parent') {
    try {
      const linkCheck = await pool.query(`
        SELECT 1 FROM fee_invoices fi
        JOIN students s ON s.id = fi.student_id
        JOIN parent_student_links psl ON psl.student_id = s.id
        JOIN parents p ON p.id = psl.parent_id
        WHERE fi.id = $1 AND s.school_id = $2 AND p.user_id = $3
      `, [req.params.id, req.user.school_id, req.user.id]);
      if (!linkCheck.rows[0]) return res.status(403).json({ error: 'Not permitted' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  } else {
    try {
      const allowed = await checkFinancialPermission(req, 'fees.documents.download');
      if (!allowed) return res.status(403).json({ error: 'Financial access restricted to authorised roles' });
    } catch (err) { return res.status(403).json({ error: 'Financial access restricted to authorised roles' }); }
  }
  try {
    const invRes = await pool.query(`
      SELECT fi.*, s.first_name, s.last_name, s.student_number,
             t.name as term_name, c.name as class_name, gl.name as grade_name,
             sc.name as school_name, sc.address as school_address, sc.phone as school_phone,
             sc.email as school_email, sc.logo_url,
             sc.bank_name, sc.bank_account, sc.bank_branch, sc.swift_code,
             sc.mobile_money, sc.payment_instructions
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      JOIN schools sc ON sc.id = s.school_id
      LEFT JOIN terms t ON t.id = fi.term_id
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      WHERE fi.id = $1 AND s.school_id = $2
    `, [req.params.id, req.user.school_id]);

    const inv = invRes.rows[0];
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });

    // Fetch line items; fall back to single fee_type row for old invoices
    const itemsRes = await pool.query(
      'SELECT description, amount FROM fee_invoice_items WHERE invoice_id = $1 ORDER BY sort_order, created_at',
      [req.params.id]
    );
    const lineItems = itemsRes.rows.length > 0
      ? itemsRes.rows
      : [{ description: inv.fee_type, amount: inv.amount_due }];

    const balance = parseFloat(inv.amount_due) - parseFloat(inv.amount_paid);
    const invoiceNo = `INV-${new Date(inv.created_at).getFullYear()}-${String(inv.id).slice(-6).toUpperCase()}`;

    // Stable issuance record — creates on first download, returns same token on repeat.
    // Snapshot captures all financial figures so re-downloads render the original issued values.
    const { issuance: invIssuance, token: invToken } = await getOrCreateIssuance(pool, {
      schoolId: req.user.school_id,
      documentType: 'invoice',
      sourceId: inv.id,
      documentNumber: invoiceNo,
      issuedBy: req.user.id,
      snapshot: {
        student: `${inv.first_name} ${inv.last_name}`,
        amount_due: inv.amount_due,
        amount_paid: inv.amount_paid,
        balance,
        status: inv.status,
        line_items: lineItems,
      },
    });
    const sn = invIssuance.snapshot || {};
    const snBalance    = sn.balance    ?? balance;
    const snAmountDue  = sn.amount_due ?? inv.amount_due;
    const snAmountPaid = sn.amount_paid ?? inv.amount_paid;
    const snStatus     = sn.status     ?? inv.status;
    const snLineItems  = sn.line_items ?? lineItems;

    const invVerifyUrl = `${(process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '')}/verify/${invToken}`;
    const invQrPng = await QRCode.toBuffer(invVerifyUrl, { width: 120, margin: 1 });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${invoiceNo}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    registerFonts(doc);
    doc.pipe(res);

    const pageW = doc.page.width;
    const marginX = MARGIN;
    const contentW = pageW - marginX * 2;

    // Header
    const statusLabel = snStatus === 'paid' ? 'PAID' : snStatus === 'partial' ? 'PARTIAL' : 'UNPAID';
    drawPageHeader(doc, {
      schoolName:    inv.school_name,
      schoolAddress: inv.school_address,
      schoolContact: [inv.school_phone, inv.school_email].filter(Boolean).join('  |  '),
      docTitle: 'FEE INVOICE',
      docRef:   invoiceNo,
    });

    // Meta grid — 2 columns × 3 rows
    const metaY   = doc.y;  // 199pt
    const metaR   = Math.round(pageW * 0.537);  // right column start ≈ 320pt
    const metaLW  = metaR - marginX - 10;
    const metaRW  = pageW - marginX - metaR - 4;
    const rowPitch = 46;

    drawLabelValue(doc, 'Student',      `${inv.first_name} ${inv.last_name}`,                                       marginX, metaY,              metaLW);
    drawLabelValue(doc, 'Invoice Date', fmtDate(inv.created_at),                                                    metaR,   metaY,              metaRW);
    drawLabelValue(doc, 'Student No.',  inv.student_number || '—',                                                  marginX, metaY + rowPitch,   metaLW);
    drawLabelValue(doc, 'Due Date',     inv.due_date ? fmtDate(inv.due_date) : 'On receipt',                        metaR,   metaY + rowPitch,   metaRW);
    drawLabelValue(doc, 'Class / Year', inv.class_name ? `${inv.grade_name ? inv.grade_name + ' — ' : ''}${inv.class_name}` : '—', marginX, metaY + rowPitch * 2, metaLW);
    drawLabelValue(doc, 'Academic Term', inv.term_name || statusLabel,                                              metaR,   metaY + rowPitch * 2, metaRW);
    doc.y = metaY + rowPitch * 3 + 8;

    // Balance due box — rendered from snapshot so re-downloads show original issued figures
    drawKeyFigureBox(doc, {
      label:  'Balance Due',
      amount: snBalance,
    });

    // Line items table
    drawTable(doc, {
      columns: [
        { label: 'Description', key: 'description', width: 0.7 },
        { label: 'Amount (ZMW)', key: '_amt', width: 0.3, align: 'right', bold: true },
      ],
      rows: snLineItems.map(it => ({ ...it, _amt: fmtMoney(it.amount) })),
    });

    // Totals block
    drawTotals(doc, [
      { label: 'Amount Due', value: fmtMoney(snAmountDue) },
      { label: 'Amount Paid', value: fmtMoney(snAmountPaid), color: BRAND.green },
      { divider: true },
      { label: 'Balance Due', value: fmtMoney(snBalance), bold: true, color: snBalance > 0 ? BRAND.red : BRAND.green },
    ]);

    // Payment information section
    const hasBank = inv.bank_name || inv.bank_account || inv.mobile_money || inv.payment_instructions;
    if (hasBank) {
      doc.moveDown(0.5);
      doc.font(FONT_BOLD).fontSize(8.5).fillColor(BRAND.blue)
        .text('PAYMENT INFORMATION', marginX, doc.y, { lineBreak: false });
      doc.moveDown(0.4);
      const pdItems = [];
      if (inv.bank_name)    pdItems.push(['Bank', inv.bank_name]);
      if (inv.bank_account) pdItems.push(['Account Number', inv.bank_account]);
      if (inv.bank_branch)  pdItems.push(['Branch', inv.bank_branch]);
      if (inv.swift_code)   pdItems.push(['SWIFT / Sort Code', inv.swift_code]);
      if (inv.mobile_money) pdItems.push(['Mobile Money', inv.mobile_money]);
      for (const [lbl, val] of pdItems) {
        const rowY = doc.y;
        doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
          .text(lbl + ':', marginX, rowY, { width: contentW * 0.35, lineBreak: false });
        doc.font(FONT_BOLD).fontSize(9).fillColor(BRAND.navy)
          .text(val, marginX + contentW * 0.37, rowY, { width: contentW * 0.6, lineBreak: false });
        doc.y = rowY + 16;
      }
      if (inv.payment_instructions) {
        doc.moveDown(0.3);
        doc.font(FONT_REG).fontSize(8.5).fillColor(BRAND.slate)
          .text(inv.payment_instructions, marginX, doc.y, { width: contentW * 0.7 });
      }
      doc.moveDown(1);
    } else {
      doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
        .text('Please contact the school finance office for payment methods and bank details.', marginX, doc.y, { width: contentW, align: 'center' });
      doc.moveDown(1);
    }

    // School document verification QR
    drawVerificationBlock(doc, invQrPng);

    // Footer
    drawFooter(doc, {
      schoolName: inv.school_name,
      docLabel: invoiceNo,
      tagLine: `Generated ${fmtDate(new Date())} · System-generated invoice`,
    });

    doc.end();
  } catch (err) {
    if (err.code === 'ISSUANCE_NOT_ACTIVE') {
      return res.status(410).json({ error: `Invoice has been ${err.issuanceStatus} and cannot be downloaded.` });
    }
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'PDF generation failed' });
  }
});

// POST /api/fees/bulk-generate — generate invoices for all enrolled students in a grade (skips existing)
router.post('/bulk-generate', requirePermission('fees.invoices.manage'), async (req, res) => {
  try {
    const { grade_level_id, term_id, fee_type, amount_due, due_date } = req.body;
    if (!fee_type || !amount_due) return res.status(400).json({ error: 'fee_type and amount_due are required' });

    // Get all active enrolled students in the given grade (or all grades if none specified)
    let studentQuery = `
      SELECT DISTINCT s.id FROM students s
      JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      JOIN classes c ON c.id = e.class_id
      WHERE s.school_id = $1 AND s.is_active = true
    `;
    const params = [req.user.school_id];
    if (grade_level_id) {
      params.push(grade_level_id);
      studentQuery += ` AND c.grade_level_id = $${params.length}`;
    }

    const studentRes = await pool.query(studentQuery, params);
    if (studentRes.rows.length === 0) return res.json({ created: 0, skipped: 0, message: 'No enrolled students found for the selected grade' });

    let created = 0, skipped = 0;
    for (const { id: student_id } of studentRes.rows) {
      // Skip if an invoice already exists for this student + term + fee_type
      const existing = await pool.query(
        `SELECT id FROM fee_invoices WHERE student_id=$1 AND fee_type=$2 AND ($3::uuid IS NULL OR term_id=$3)`,
        [student_id, fee_type, term_id || null]
      );
      if (existing.rows.length > 0) { skipped++; continue; }

      await pool.query(
        `INSERT INTO fee_invoices (student_id, term_id, fee_type, amount_due, due_date) VALUES ($1,$2,$3,$4,$5)`,
        [student_id, term_id || null, fee_type, amount_due, due_date || null]
      );
      created++;
    }

    res.json({ created, skipped, message: `Generated ${created} invoice${created !== 1 ? 's' : ''}${skipped ? `, skipped ${skipped} (already had one)` : ''}` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/fees/invoice/:id/notify — send invoice reminder via email + WhatsApp to parent(s)
router.post('/invoice/:id/notify', requirePermission('fees.invoices.manage'), async (req, res) => {
  try {
    // Load invoice + student + school (including bank details for the message)
    const invRes = await pool.query(`
      SELECT fi.*, s.first_name as student_first, s.last_name as student_last,
             s.student_number, sc.name as school_name,
             sc.bank_name, sc.bank_account, sc.bank_branch, sc.swift_code,
             sc.mobile_money, sc.payment_instructions
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      JOIN schools sc ON sc.id = s.school_id
      WHERE fi.id = $1 AND s.school_id = $2
    `, [req.params.id, req.user.school_id]);

    const inv = invRes.rows[0];
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });

    const balance = parseFloat(inv.amount_due) - parseFloat(inv.amount_paid);
    const studentName = `${inv.student_first} ${inv.student_last}`;
    const dueDate = inv.due_date ? new Date(inv.due_date).toLocaleDateString('en-ZM', { day: 'numeric', month: 'long', year: 'numeric' }) : 'N/A';

    // Find parent(s) linked to this student
    const parentRes = await pool.query(`
      SELECT u.email, u.phone, u.first_name, u.last_name
      FROM parent_student_links psl
      JOIN parents p ON p.id = psl.parent_id
      JOIN users u ON u.id = p.user_id
      WHERE psl.student_id = $1
    `, [inv.student_id]);

    if (parentRes.rows.length === 0) {
      return res.status(404).json({ error: 'No parent linked to this student' });
    }

    const results = { email: [], whatsapp: [] };

    const bankLines = [];
    if (inv.bank_name) bankLines.push(`🏦 Bank: ${inv.bank_name}`);
    if (inv.bank_account) bankLines.push(`🔢 Account: ${inv.bank_account}`);
    if (inv.bank_branch) bankLines.push(`📍 Branch: ${inv.bank_branch}`);
    if (inv.swift_code) bankLines.push(`🌐 SWIFT: ${inv.swift_code}`);
    if (inv.mobile_money) bankLines.push(`📱 Mobile Money: ${inv.mobile_money}`);
    if (inv.payment_instructions) bankLines.push(``, inv.payment_instructions);

    const waMessage = [
      `*${inv.school_name}*`,
      `Fee Invoice`,
      ``,
      `Dear Parent/Guardian,`,
      ``,
      `Please find below the fee invoice for ${studentName} (${inv.student_number}):`,
      ``,
      `📋 Fee Type: ${inv.fee_type}`,
      `💰 Amount Due: K ${parseFloat(inv.amount_due).toLocaleString()}`,
      `💳 Amount Paid: K ${parseFloat(inv.amount_paid).toLocaleString()}`,
      `⚠️ Balance: K ${balance.toLocaleString()}`,
      `📅 Due Date: ${dueDate}`,
      ...(bankLines.length ? [``, `*Payment Details*`, ...bankLines] : [``, `Please contact the school finance office to arrange payment.`]),
      ``,
      `Thank you.`,
    ].join('\n');

    const emailHtml = `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden">
        <div style="background:#0F172A;padding:28px 32px">
          <h2 style="color:#fff;margin:0;font-size:18px">${inv.school_name}</h2>
          <p style="color:#93c5fd;margin:4px 0 0;font-size:12px;text-transform:uppercase;letter-spacing:.05em">Fee Invoice Reminder</p>
        </div>
        <div style="padding:28px 32px">
          <p style="color:#475569;margin:0 0 20px">Dear Parent/Guardian,</p>
          <p style="color:#475569;margin:0 0 20px">This is a reminder regarding <strong>${studentName}</strong> (${inv.student_number})'s outstanding fee invoice:</p>
          <table style="width:100%;border-collapse:collapse;margin-bottom:24px">
            <tr style="background:#f8fafc"><td style="padding:10px 14px;color:#64748b;font-size:13px">Fee Type</td><td style="padding:10px 14px;font-weight:600;color:#0f172a">${inv.fee_type}</td></tr>
            <tr><td style="padding:10px 14px;color:#64748b;font-size:13px">Amount Due</td><td style="padding:10px 14px;font-weight:600;color:#0f172a">K ${parseFloat(inv.amount_due).toLocaleString()}</td></tr>
            <tr style="background:#f8fafc"><td style="padding:10px 14px;color:#64748b;font-size:13px">Amount Paid</td><td style="padding:10px 14px;color:#059669;font-weight:600">K ${parseFloat(inv.amount_paid).toLocaleString()}</td></tr>
            <tr style="background:#fef2f2"><td style="padding:10px 14px;color:#64748b;font-size:13px">Balance Outstanding</td><td style="padding:10px 14px;font-weight:700;color:#dc2626">K ${balance.toLocaleString()}</td></tr>
            <tr style="background:#f8fafc"><td style="padding:10px 14px;color:#64748b;font-size:13px">Due Date</td><td style="padding:10px 14px;color:#0f172a">${dueDate}</td></tr>
          </table>
          <p style="color:#475569;font-size:14px">Please contact the school finance office to arrange payment at your earliest convenience.</p>
          <p style="color:#94a3b8;font-size:12px;margin-top:32px;border-top:1px solid #e2e8f0;padding-top:16px">${inv.school_name} · This is an automated message. Please do not reply directly to this email.</p>
        </div>
      </div>
    `;

    for (const parent of parentRes.rows) {
      const parentName = `${parent.first_name || ''} ${parent.last_name || ''}`.trim() || 'Parent';

      // Email
      if (parent.email) {
        try {
          await sendMail({ to: parent.email, subject: `Fee Invoice Reminder — ${studentName} (${inv.fee_type})`, html: emailHtml });
          results.email.push({ to: parent.email, status: 'sent' });
        } catch (err) {
          results.email.push({ to: parent.email, status: 'failed', error: err.message });
        }
      }

      // WhatsApp
      if (parent.phone) {
        try {
          await sendWhatsApp({ to: parent.phone, message: waMessage });
          results.whatsapp.push({ to: parent.phone, status: 'sent' });
        } catch (err) {
          results.whatsapp.push({ to: parent.phone, status: 'failed', error: err.message });
        }
      }
    }

    logAudit(req, { action: 'notify', entityType: 'fee_invoice', entityId: inv.id, entityLabel: `${studentName} — ${inv.fee_type}`, after: results });
    res.json({ results, student: studentName, invoice: { fee_type: inv.fee_type, balance } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/fees/payment — record a payment
router.post('/payment', requirePermission('fees.payments.record'), async (req, res) => {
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
router.post('/payments/:id/zra-resync', requirePermission('fees.payments.record'), async (req, res) => {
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
router.get('/payments', requirePermission('fees.view'), async (req, res) => {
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
router.get('/payments/export.csv', requirePermission('fees.view'), async (req, res) => {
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
             fi.fee_type, fi.amount_due, fi.amount_paid as invoice_amount_paid,
             fi.status as invoice_status, fi.id as invoice_id, fi.due_date as invoice_due_date,
             t.name as term_name,
             sc.name as school_name, sc.address as school_address,
             sc.phone as school_phone, sc.email as school_email
      FROM fee_payments fp
      JOIN students s ON s.id = fp.student_id
      JOIN fee_invoices fi ON fi.id = fp.invoice_id
      LEFT JOIN terms t ON t.id = fi.term_id
      JOIN schools sc ON sc.id = s.school_id
      WHERE fp.id = $1 AND s.school_id = $2
    `, [req.params.id, req.user.school_id]);
    const zraSettings = await zra.getSettings(req.user.school_id);
    const p = result.rows[0];
    if (!p) return res.status(404).json({ error: 'Payment not found' });

    const { role } = req.user;
    if (role === 'student') {
      if (p.student_user_id !== req.user.id) return res.status(403).json({ error: 'Not permitted' });
    } else if (role === 'parent') {
      const linkRes = await pool.query(`
        SELECT 1 FROM parents pa JOIN parent_student_links psl ON psl.parent_id = pa.id
        WHERE pa.user_id = $1 AND psl.student_id = $2
      `, [req.user.id, p.student_id]);
      if (!linkRes.rows[0]) return res.status(403).json({ error: 'Not permitted' });
    } else {
      try {
        const allowed = await checkFinancialPermission(req, 'fees.documents.download');
        if (!allowed) return res.status(403).json({ error: 'Financial access restricted to authorised roles' });
      } catch (err) { return res.status(403).json({ error: 'Financial access restricted to authorised roles' }); }
    }

    // Auto-generate system numbers from UUIDs (no DB migration needed)
    const receiptYear = new Date(p.payment_date).getFullYear();
    const receiptNo = `RCP-${receiptYear}-${p.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const invoiceNo = `INV-${receiptYear}-${p.invoice_id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

    // Balance figures (all from the live invoice row, not just this payment)
    const invoiceTotal   = parseFloat(p.amount_due);
    const totalPaid      = parseFloat(p.invoice_amount_paid);  // includes this payment
    const thisPayment    = parseFloat(p.amount);
    const previouslyPaid = totalPaid - thisPayment;
    const outstanding    = invoiceTotal - totalPaid;

    // Fetch stored invoice line items — these are the actual fee descriptions.
    // Only itemise amounts when the payment fully settles the invoice (otherwise
    // we cannot truthfully allocate a partial amount across items).
    const invoiceItemsRes = await pool.query(
      'SELECT description, amount FROM fee_invoice_items WHERE invoice_id = $1 ORDER BY sort_order, created_at',
      [p.invoice_id]
    );
    const isFullPayment = Math.abs(thisPayment - invoiceTotal) < 0.005;
    let receiptLineItems;
    if (invoiceItemsRes.rows.length > 0) {
      if (isFullPayment) {
        receiptLineItems = invoiceItemsRes.rows.map(it => ({ description: it.description, amount: parseFloat(it.amount) }));
      } else {
        receiptLineItems = invoiceItemsRes.rows.map(it => ({ description: it.description, amount: null }));
      }
    } else {
      receiptLineItems = [{ description: p.fee_type || 'School Fees', amount: thisPayment }];
    }

    // Stable issuance record for this payment.
    // Snapshot captures all financial figures so re-downloads render the original issued values.
    const { issuance: rctIssuance, token: rctToken } = await getOrCreateIssuance(pool, {
      schoolId: req.user.school_id,
      documentType: 'receipt',
      sourceId: p.id,
      documentNumber: receiptNo,
      issuedBy: req.user.id,
      snapshot: {
        student: `${p.first_name} ${p.last_name}`,
        amount: p.amount,
        invoice_id: p.invoice_id,
        this_payment: thisPayment,
        line_items: receiptLineItems,
      },
    });
    const rsn = rctIssuance.snapshot || {};
    const snThisPayment  = rsn.this_payment ?? thisPayment;
    // Use snapshot line items on re-download; fall back to live items on first issue.
    const snRctLineItems = rsn.line_items ?? receiptLineItems;

    const rctVerifyUrl = `${(process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '')}/verify/${rctToken}`;
    const rctQrPng = await QRCode.toBuffer(rctVerifyUrl, { width: 120, margin: 1 });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${receiptNo}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    registerFonts(doc);
    doc.pipe(res);

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const marginX = MARGIN;
    const contentW = pageW - marginX * 2;

    // Header
    drawPageHeader(doc, {
      schoolName:    p.school_name,
      schoolAddress: p.school_address,
      schoolContact: [p.school_phone, p.school_email].filter(Boolean).join('  |  '),
      docTitle: 'PAYMENT RECEIPT',
      docRef:   receiptNo,
    });

    // Meta grid — 2 columns × 3 rows
    const rctMetaY  = doc.y;  // 199pt
    const rctMetaR  = Math.round(pageW * 0.537);
    const rctMetaLW = rctMetaR - marginX - 10;
    const rctMetaRW = pageW - marginX - rctMetaR - 4;
    const rowPitch  = 46;

    const paymentFor = [p.fee_type, p.term_name].filter(Boolean).join(' — ');
    drawLabelValue(doc, 'Received From',    `${p.first_name} ${p.last_name}`,  marginX,  rctMetaY,              rctMetaLW);
    drawLabelValue(doc, 'Payment Date',     fmtDate(p.payment_date),           rctMetaR, rctMetaY,              rctMetaRW);
    drawLabelValue(doc, 'Student Number',   p.student_number || '—',           marginX,  rctMetaY + rowPitch,   rctMetaLW);
    drawLabelValue(doc, 'Payment Method',   p.payment_method || '—',           rctMetaR, rctMetaY + rowPitch,   rctMetaRW);
    drawLabelValue(doc, 'Payment For',      paymentFor || '—',                 marginX,  rctMetaY + rowPitch * 2, rctMetaLW);
    drawLabelValue(doc, 'Trans. Reference', p.reference_number || 'Not provided', rctMetaR, rctMetaY + rowPitch * 2, rctMetaRW);
    doc.y = rctMetaY + rowPitch * 3 + 8;

    // Payment notes — free-text admin note, shown only when present
    if (p.notes) {
      const notesY = doc.y;
      doc.roundedRect(marginX, notesY, contentW, 1, 0).fillColor(BRAND.border).fill();
      doc.y = notesY + 8;
      doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.slate)
        .text('PAYMENT NOTES', marginX, doc.y);
      doc.moveDown(0.3);
      doc.font(FONT_REG).fontSize(9).fillColor(BRAND.navy)
        .text(p.notes, marginX, doc.y, { width: contentW });
      doc.moveDown(0.6);
    }

    // Amount received box — rendered from snapshot so re-downloads show original issued figures
    drawKeyFigureBox(doc, {
      label: 'Amount Received',
      amount: snThisPayment,
    });

    // Payment allocation (line items from the invoice)
    drawTable(doc, {
      columns: [
        { label: 'Description', key: 'description', width: 0.7 },
        { label: 'Amount (ZMW)', key: '_amt', width: 0.3, align: 'right', bold: true },
      ],
      rows: snRctLineItems.map(it => ({ ...it, _amt: it.amount != null ? fmtMoney(it.amount) : '—' })),
    });

    // Receipt summary — single row acknowledging only this payment
    drawTotals(doc, [
      { label: 'Amount Received', value: fmtMoney(snThisPayment), color: BRAND.green, bold: true },
    ]);

    // Thank-you note
    doc.moveDown(0.5);
    doc.font(FONT_REG).fontSize(10).fillColor(BRAND.slate)
      .text('Thank you for your payment.', marginX, doc.y, { width: contentW });
    doc.moveDown(1);

    if (p.zra_sdc_id) {
      const qrPayload = `TPIN:${zraSettings?.tpin || ''}|SDC:${p.zra_sdc_id}|RCPT:${p.zra_rcpt_no}|SIGN:${p.zra_rcpt_sign}`;
      const qrPng = await QRCode.toBuffer(qrPayload, { width: 110, margin: 1 });

      const boxTop = doc.y;
      doc.roundedRect(marginX, boxTop, contentW, 100, 7).fillAndStroke('#F8FAFC', BRAND.border);
      doc.image(qrPng, marginX + 10, boxTop + 10, { width: 80, height: 80 });

      const textX = marginX + 105;
      doc.fillColor(BRAND.navy).font(FONT_BOLD).fontSize(10).text('ZRA Smart Invoice — Fiscal Receipt', textX, boxTop + 10);
      doc.font(FONT_REG).fontSize(8).fillColor(BRAND.slate);
      doc.text(`SDC ID: ${p.zra_sdc_id}   MRC No: ${p.zra_mrc_no || '—'}`, textX, boxTop + 28);
      doc.text(`Receipt No: ${p.zra_rcpt_no}`, textX, boxTop + 42);
      doc.text(`Signature: ${p.zra_rcpt_sign || '—'}`, textX, boxTop + 56, { width: pageW - textX - marginX });
      doc.y = boxTop + 116;
    } else if (zraSettings?.vsdc_base_url) {
      doc.font(FONT_REG).fontSize(8).fillColor(BRAND.muted)
        .text('ZRA fiscalisation pending — this receipt has not yet been confirmed by Smart Invoice.', marginX, doc.y, { width: contentW, align: 'center' });
      doc.moveDown(1);
    }

    // School document verification QR (below ZRA section)
    drawVerificationBlock(doc, rctQrPng);

    // Footer
    drawFooter(doc, {
      schoolName: p.school_name,
      docLabel: receiptNo,
      tagLine: `Generated ${fmtDate(new Date())} · System-generated receipt`,
    });

    doc.end();
  } catch (err) {
    if (err.code === 'ISSUANCE_NOT_ACTIVE') {
      return res.status(410).json({ error: `Receipt has been ${err.issuanceStatus} and cannot be downloaded.` });
    }
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/fees/student/:id/statement.pdf — dated ledger for a single student
// Access: finance/admin/super_admin, or the student's own account, or a linked parent
router.get('/student/:id/statement.pdf', requireFinancialStudentAccess(), async (req, res) => {
  try {
    const { from, to } = req.query;
    const fromDate = from || null;
    const toDate   = to   || null;

    const stuRes = await pool.query(`
      SELECT s.id, s.first_name, s.last_name, s.student_number,
             c.name AS class_name, gl.name AS grade_name,
             sc.name AS school_name, sc.address AS school_address,
             sc.phone AS school_phone, sc.email AS school_email
      FROM students s
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      JOIN schools sc ON sc.id = s.school_id
      WHERE s.id = $1 AND s.school_id = $2
      LIMIT 1
    `, [req.params.id, req.user.school_id]);

    const stu = stuRes.rows[0];
    if (!stu) return res.status(404).json({ error: 'Student not found' });

    // Opening balance: all charges incurred before the period start minus all payments made before it
    let openingBalance = 0;
    if (fromDate) {
      const obRes = await pool.query(`
        SELECT
          COALESCE((SELECT SUM(amount_due) FROM fee_invoices WHERE student_id = $1 AND created_at::date < $2::date), 0) AS charges_before,
          COALESCE((SELECT SUM(amount)     FROM fee_payments WHERE student_id = $1 AND payment_date::date < $2::date), 0) AS paid_before
      `, [req.params.id, fromDate]);
      const ob = obRes.rows[0];
      openingBalance = parseFloat(ob.charges_before) - parseFloat(ob.paid_before);
    }

    // In-period charges
    const chParams = [req.params.id];
    const chWhere = [];
    if (fromDate) { chParams.push(fromDate); chWhere.push(`fi.created_at::date >= $${chParams.length}::date`); }
    if (toDate)   { chParams.push(toDate);   chWhere.push(`fi.created_at::date <= $${chParams.length}::date`); }
    const chFilter = chWhere.length ? ' AND ' + chWhere.join(' AND ') : '';

    const chargesRes = await pool.query(`
      SELECT fi.id, fi.fee_type, fi.amount_due, fi.created_at, t.name AS term_name
      FROM fee_invoices fi
      LEFT JOIN terms t ON t.id = fi.term_id
      WHERE fi.student_id = $1${chFilter}
      ORDER BY fi.created_at
    `, chParams);

    // In-period payments
    const pyParams = [req.params.id];
    const pyWhere = [];
    if (fromDate) { pyParams.push(fromDate); pyWhere.push(`fp.payment_date::date >= $${pyParams.length}::date`); }
    if (toDate)   { pyParams.push(toDate);   pyWhere.push(`fp.payment_date::date <= $${pyParams.length}::date`); }
    const pyFilter = pyWhere.length ? ' AND ' + pyWhere.join(' AND ') : '';

    const paymentsRes = await pool.query(`
      SELECT fp.id, fp.amount, fp.payment_date, fp.payment_method, fp.reference_number
      FROM fee_payments fp
      WHERE fp.student_id = $1${pyFilter}
      ORDER BY fp.payment_date
    `, pyParams);

    // Merge charges and payments into a date-sorted ledger with running balance
    const ledgerEntries = [];
    for (const ch of chargesRes.rows) {
      ledgerEntries.push({
        date: ch.created_at,
        description: [ch.fee_type, ch.term_name].filter(Boolean).join(' — '),
        debit: parseFloat(ch.amount_due),
        credit: 0,
      });
    }
    for (const py of paymentsRes.rows) {
      const desc = ['Payment', py.payment_method].filter(Boolean).join(' · ') +
                   (py.reference_number ? ` (Ref: ${py.reference_number})` : '');
      ledgerEntries.push({ date: py.payment_date, description: desc, debit: 0, credit: parseFloat(py.amount) });
    }
    ledgerEntries.sort((a, b) => new Date(a.date) - new Date(b.date));

    let runningBalance = openingBalance;
    const tableRows = ledgerEntries.map(row => {
      runningBalance += row.debit - row.credit;
      return {
        date: fmtDate(row.date),
        description: row.description,
        charges:  row.debit  > 0 ? fmtMoney(row.debit)  : '—',
        payments: row.credit > 0 ? fmtMoney(row.credit) : '—',
        balance: runningBalance < 0
          ? `${fmtMoney(Math.abs(runningBalance))} CR`
          : fmtMoney(runningBalance),
      };
    });
    const closingBalance  = runningBalance;
    const totalCharges  = chargesRes.rows.reduce((s, r) => s + parseFloat(r.amount_due), 0);
    const totalPayments = paymentsRes.rows.reduce((s, r) => s + parseFloat(r.amount), 0);

    const statementNo = `STM-${new Date().getFullYear()}-${stu.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const periodLabel = fromDate || toDate
      ? [fromDate ? `From ${fmtDate(fromDate)}` : null, toDate ? `To ${fmtDate(toDate)}` : null].filter(Boolean).join(' · ')
      : 'All time';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${statementNo}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    registerFonts(doc);
    doc.pipe(res);

    const marginX = MARGIN;
    const contentW = doc.page.width - marginX * 2;

    drawPageHeader(doc, {
      schoolName:    stu.school_name,
      schoolAddress: stu.school_address,
      schoolContact: [stu.school_phone, stu.school_email].filter(Boolean).join('  |  '),
      docTitle:   'STUDENT FEE STATEMENT',
      titleSize:  14,
      docRef:     statementNo,
    });

    // Student meta — 2 columns × 3 rows
    const metaY   = doc.y;  // 199pt
    const metaR   = Math.round(doc.page.width * 0.537);
    const metaLW  = metaR - marginX - 10;
    const metaRW  = doc.page.width - marginX - metaR - 4;
    const rowPitch = 46;

    drawLabelValue(doc, 'Student Name',   `${stu.first_name} ${stu.last_name}`,                                metaR,   metaY,              metaRW);
    drawLabelValue(doc, 'Statement Date', fmtDate(new Date()),                                                  marginX, metaY,              metaLW);
    drawLabelValue(doc, 'Student Number', stu.student_number || '—',                                           metaR,   metaY + rowPitch,   metaRW);
    drawLabelValue(doc, 'Period',         periodLabel,                                                          marginX, metaY + rowPitch,   metaLW);
    drawLabelValue(doc, 'Class / Year',   [stu.grade_name, stu.class_name].filter(Boolean).join(' · ') || '—', metaR, metaY + rowPitch * 2, metaRW);
    drawLabelValue(doc, 'Reference',      statementNo,                                                          marginX, metaY + rowPitch * 2, metaLW);
    doc.y = metaY + rowPitch * 3 + 8;

    // Opening balance — date is period start when set, else "before first transaction"
    {
      if (fromDate) {
        doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
          .text(`Opening balance as at ${fmtDate(fromDate)}: `, marginX, doc.y, { continued: true });
      } else {
        doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
          .text('Opening balance before first transaction: ', marginX, doc.y, { continued: true });
      }
      doc.font(FONT_BOLD)
        .fillColor(openingBalance < 0 ? BRAND.green : openingBalance > 0 ? BRAND.navy : BRAND.muted)
        .text(openingBalance < 0 ? `${fmtMoney(Math.abs(openingBalance))} CR` : fmtMoney(openingBalance));
      doc.moveDown(0.5);
    }

    // Ledger table
    if (tableRows.length > 0) {
      drawTable(doc, {
        columns: [
          { label: 'Date',        key: 'date',        width: 0.15 },
          { label: 'Description', key: 'description', width: 0.42 },
          { label: 'Charges',     key: 'charges',     width: 0.15, align: 'right' },
          { label: 'Payments',    key: 'payments',    width: 0.15, align: 'right' },
          { label: 'Balance',     key: 'balance',     width: 0.13, align: 'right', bold: true },
        ],
        rows: tableRows,
      });
    } else {
      doc.font(FONT_REG).fontSize(10).fillColor(BRAND.muted)
        .text('No transactions in the selected period.', marginX, doc.y, { width: contentW, align: 'center' });
      doc.moveDown(1);
    }

    // Closing summary
    drawTotals(doc, [
      { label: 'Total Charges',  value: fmtMoney(totalCharges) },
      { label: 'Total Payments', value: fmtMoney(totalPayments), color: BRAND.green },
      { divider: true },
      {
        label: closingBalance < 0 ? 'Credit Balance' : closingBalance === 0 ? 'Balance' : 'Outstanding Balance',
        value: closingBalance < 0 ? `${fmtMoney(Math.abs(closingBalance))} CR` : fmtMoney(closingBalance),
        bold: true,
        color: closingBalance < 0 ? BRAND.green : closingBalance === 0 ? BRAND.muted : BRAND.navy,
      },
    ]);

    drawFooter(doc, {
      schoolName: stu.school_name,
      docLabel: statementNo,
      tagLine: `Generated ${fmtDate(new Date())} · Student fee statement`,
    });

    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/fees/structures
router.get('/structures', requirePermission('fees.view'), async (req, res) => {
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
router.post('/structures', requirePermission('fees.invoices.manage'), async (req, res) => {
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

// PUT /api/fees/structures/:id — edit a fee structure
router.put('/structures/:id', requirePermission('fees.invoices.manage'), async (req, res) => {
  const { fee_type, amount } = req.body;
  if (!fee_type && !amount) return res.status(400).json({ error: 'Provide fee_type or amount to update' });
  try {
    const result = await pool.query(`
      UPDATE fee_structures SET
        fee_type   = COALESCE($1, fee_type),
        amount     = COALESCE($2::numeric, amount)
      WHERE id = $3 AND school_id = $4 RETURNING *
    `, [fee_type || null, amount || null, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Fee structure not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/fees/structures/:id — remove a fee structure entry
router.delete('/structures/:id', requirePermission('fees.invoices.manage'), async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM fee_structures WHERE id = $1 AND school_id = $2 RETURNING id',
      [req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Fee structure not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/fees/invoice/:id — delete an unpaid invoice (no payments may exist)
router.delete('/invoice/:id', requirePermission('fees.invoices.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Verify ownership and check for recorded payments
    const invRes = await client.query(`
      SELECT fi.id, fi.status, fi.fee_type, COUNT(fp.id) as payment_count
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      LEFT JOIN fee_payments fp ON fp.invoice_id = fi.id
      WHERE fi.id = $1 AND s.school_id = $2
      GROUP BY fi.id, fi.status, fi.fee_type
    `, [req.params.id, req.user.school_id]);
    const inv = invRes.rows[0];
    if (!inv) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Invoice not found' }); }
    if (parseInt(inv.payment_count) > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Cannot delete an invoice that has payments recorded. Delete the payments first.' });
    }
    await client.query('DELETE FROM fee_invoice_items WHERE invoice_id = $1', [req.params.id]);
    await client.query('DELETE FROM fee_invoices WHERE id = $1', [req.params.id]);
    await client.query('COMMIT');
    logAudit(req, { action: 'delete', entityType: 'fee_invoice', entityId: req.params.id, entityLabel: inv.fee_type });
    res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// DELETE /api/fees/payments/:id — reverse/delete a payment and correct the invoice balance
router.delete('/payments/:id', requirePermission('fees.transactions.reverse'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Fetch payment with school guard
    const pmtRes = await client.query(`
      SELECT fp.*, s.school_id FROM fee_payments fp
      JOIN students s ON s.id = fp.student_id
      WHERE fp.id = $1 AND s.school_id = $2
    `, [req.params.id, req.user.school_id]);
    const pmt = pmtRes.rows[0];
    if (!pmt) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Payment not found' }); }

    // Reverse the payment amount on the invoice
    await client.query(`
      UPDATE fee_invoices SET
        amount_paid = GREATEST(0, amount_paid - $1),
        status = CASE
          WHEN GREATEST(0, amount_paid - $1) = 0 THEN 'unpaid'
          WHEN GREATEST(0, amount_paid - $1) < amount_due THEN 'partial'
          ELSE 'paid'
        END
      WHERE id = $2
    `, [pmt.amount, pmt.invoice_id]);

    await client.query('DELETE FROM fee_payments WHERE id = $1', [req.params.id]);
    // Revoke the receipt issuance so the QR verification page returns 'revoked'
    await client.query(
      `UPDATE document_issuances SET status = 'revoked'
       WHERE document_type = 'receipt' AND source_id = $1 AND status = 'active'`,
      [req.params.id]
    );
    await client.query('COMMIT');
    logAudit(req, { action: 'delete', entityType: 'fee_payment', entityId: req.params.id, entityLabel: `K ${pmt.amount} reversal` });
    res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// GET /api/fees/parents/search?q= — find parents in this school by name
router.get('/parents/search', requirePermission('fees.view'), async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const result = await pool.query(`
      SELECT DISTINCT p.id, p.first_name, p.last_name, p.email, p.phone,
             COUNT(DISTINCT psl.student_id) AS child_count
      FROM parents p
      JOIN parent_student_links psl ON psl.parent_id = p.id
      JOIN students s ON s.id = psl.student_id
      WHERE s.school_id = $1
        AND ($2 = '' OR (p.first_name || ' ' || p.last_name) ILIKE $3)
      GROUP BY p.id, p.first_name, p.last_name, p.email, p.phone
      ORDER BY p.last_name, p.first_name
      LIMIT 15
    `, [req.user.school_id, q, `%${q}%`]);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/fees/family/:parentId/pdf — period-based account statement for all children of a parent
router.get('/family/:parentId/pdf', requirePermission('fees.documents.download'), async (req, res) => {
  try {
    const { from, to } = req.query;
    const fromDate = from || null;
    const toDate   = to   || null;

    // Parent + school info (join through a child to get school)
    const parentRes = await pool.query(`
      SELECT DISTINCT p.id, p.first_name, p.last_name, p.email, p.phone,
             sc.name AS school_name, sc.address AS school_address,
             sc.phone AS school_phone, sc.email AS school_email
      FROM parents p
      JOIN parent_student_links psl ON psl.parent_id = p.id
      JOIN students s ON s.id = psl.student_id
      JOIN schools sc ON sc.id = s.school_id
      WHERE p.id = $1 AND s.school_id = $2
      LIMIT 1
    `, [req.params.parentId, req.user.school_id]);

    const parent = parentRes.rows[0];
    if (!parent) return res.status(404).json({ error: 'Parent not found' });

    // All active children of this parent enrolled in this school
    const childrenRes = await pool.query(`
      SELECT s.id, s.first_name, s.last_name, s.student_number,
             c.name AS class_name, gl.name AS grade_name
      FROM students s
      JOIN parent_student_links psl ON psl.student_id = s.id
      LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN grade_levels gl ON gl.id = c.grade_level_id
      WHERE psl.parent_id = $1 AND s.school_id = $2 AND s.is_active = true
      ORDER BY s.last_name, s.first_name
    `, [req.params.parentId, req.user.school_id]);

    if (childrenRes.rows.length === 0) {
      return res.status(404).json({ error: 'No children found for this parent' });
    }

    // Build per-child ledgers
    const childData = [];
    for (const child of childrenRes.rows) {
      // Opening balance (charges before period - payments before period)
      let openingBalance = 0;
      if (fromDate) {
        const obRes = await pool.query(`
          SELECT
            COALESCE((SELECT SUM(amount_due) FROM fee_invoices WHERE student_id = $1 AND created_at::date < $2::date), 0) AS charges_before,
            COALESCE((SELECT SUM(amount)     FROM fee_payments WHERE student_id = $1 AND payment_date::date < $2::date), 0) AS paid_before
        `, [child.id, fromDate]);
        const ob = obRes.rows[0];
        openingBalance = parseFloat(ob.charges_before) - parseFloat(ob.paid_before);
      }

      const chParams = [child.id];
      const chWhere = [];
      if (fromDate) { chParams.push(fromDate); chWhere.push(`fi.created_at::date >= $${chParams.length}::date`); }
      if (toDate)   { chParams.push(toDate);   chWhere.push(`fi.created_at::date <= $${chParams.length}::date`); }
      const chFilter = chWhere.length ? ' AND ' + chWhere.join(' AND ') : '';

      const invRes = await pool.query(`
        SELECT fi.id, fi.fee_type, fi.amount_due, fi.created_at, t.name AS term_name
        FROM fee_invoices fi
        LEFT JOIN terms t ON t.id = fi.term_id
        WHERE fi.student_id = $1${chFilter}
        ORDER BY fi.created_at
      `, chParams);

      const pyParams = [child.id];
      const pyWhere = [];
      if (fromDate) { pyParams.push(fromDate); pyWhere.push(`fp.payment_date::date >= $${pyParams.length}::date`); }
      if (toDate)   { pyParams.push(toDate);   pyWhere.push(`fp.payment_date::date <= $${pyParams.length}::date`); }
      const pyFilter = pyWhere.length ? ' AND ' + pyWhere.join(' AND ') : '';

      const payRes = await pool.query(`
        SELECT fp.id, fp.amount, fp.payment_date, fp.payment_method, fp.reference_number
        FROM fee_payments fp
        WHERE fp.student_id = $1${pyFilter}
        ORDER BY fp.payment_date
      `, pyParams);

      const ledgerEntries = [];
      for (const ch of invRes.rows) {
        ledgerEntries.push({
          date: ch.created_at,
          description: [ch.fee_type, ch.term_name].filter(Boolean).join(' — '),
          debit: parseFloat(ch.amount_due),
          credit: 0,
        });
      }
      for (const py of payRes.rows) {
        const desc = ['Payment', py.payment_method].filter(Boolean).join(' · ') +
                     (py.reference_number ? ` (${py.reference_number})` : '');
        ledgerEntries.push({ date: py.payment_date, description: desc, debit: 0, credit: parseFloat(py.amount) });
      }
      ledgerEntries.sort((a, b) => new Date(a.date) - new Date(b.date));

      let runningBalance = openingBalance;
      const tableRows = ledgerEntries.map(row => {
        runningBalance += row.debit - row.credit;
        return {
          date: fmtDate(row.date),
          description: row.description,
          charges:  row.debit  > 0 ? fmtMoney(row.debit)  : '—',
          payments: row.credit > 0 ? fmtMoney(row.credit) : '—',
          balance: runningBalance < 0
            ? `${fmtMoney(Math.abs(runningBalance))} CR`
            : fmtMoney(runningBalance),
        };
      });

      childData.push({
        ...child,
        openingBalance,
        tableRows,
        closingBalance: runningBalance,
      });
    }

    const grandTotal = childData.reduce((s, c) => s + c.closingBalance, 0);
    const statementNo = `FAM-${new Date().getFullYear()}-${parent.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const periodLabel = fromDate || toDate
      ? [fromDate ? `From ${fmtDate(fromDate)}` : null, toDate ? `To ${fmtDate(toDate)}` : null].filter(Boolean).join(' · ')
      : 'All time';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${statementNo}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    registerFonts(doc);
    doc.pipe(res);

    const marginX = MARGIN;
    const contentW = doc.page.width - marginX * 2;

    drawPageHeader(doc, {
      schoolName:    parent.school_name,
      schoolAddress: parent.school_address,
      schoolContact: [parent.school_phone, parent.school_email].filter(Boolean).join('  |  '),
      docTitle:  'FAMILY ACCOUNT STATEMENT',
      titleSize: 14,
      docRef:    statementNo,
    });

    // Account holder meta — 2 columns × 3 rows
    const metaY    = doc.y;  // 199pt
    const metaR    = Math.round(doc.page.width * 0.537);
    const metaLW   = metaR - marginX - 10;
    const metaRW   = doc.page.width - marginX - metaR - 4;
    const rowPitch = 46;

    const parentContact = [parent.email, parent.phone].filter(Boolean).join('  ·  ');
    drawLabelValue(doc, 'Account Holder',   `${parent.first_name} ${parent.last_name}`, marginX, metaY,              metaLW);
    drawLabelValue(doc, 'Statement Date',   fmtDate(new Date()),                        metaR,   metaY,              metaRW);
    drawLabelValue(doc, 'Contact',          parentContact || '—',                       marginX, metaY + rowPitch,   metaLW);
    drawLabelValue(doc, 'Period',           periodLabel,                                metaR,   metaY + rowPitch,   metaRW);
    drawLabelValue(doc, 'Family Reference', statementNo,                                marginX, metaY + rowPitch * 2, metaLW);
    drawLabelValue(doc, 'Children',         String(childData.length),                  metaR,   metaY + rowPitch * 2, metaRW);
    doc.y = metaY + rowPitch * 3 + 8;

    // Per-child sections
    for (const child of childData) {
      if (doc.y > doc.page.height - 200) { doc.addPage(); doc.y = 40; }

      // Child header bar
      const childY = doc.y;
      doc.rect(marginX, childY, contentW, 26).fill('#E0E7FF');
      doc.font(FONT_BOLD).fontSize(10).fillColor(BRAND.navy)
        .text(`${child.first_name} ${child.last_name}`, marginX + 12, childY + 7, { width: contentW * 0.55, lineBreak: false });
      const childMeta = [child.student_number, child.grade_name, child.class_name].filter(Boolean).join(' · ');
      doc.font(FONT_REG).fontSize(9).fillColor(BRAND.slate)
        .text(childMeta, marginX + contentW * 0.55, childY + 8, { width: contentW * 0.45 - 12, align: 'right', lineBreak: false });
      doc.y = childY + 36;

      // Opening balance — date is period start when set, else "before first transaction"
      {
        if (fromDate) {
          doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
            .text(`Opening balance as at ${fmtDate(fromDate)}: `, marginX, doc.y, { continued: true });
        } else {
          doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
            .text('Opening balance before first transaction: ', marginX, doc.y, { continued: true });
        }
        doc.font(FONT_BOLD)
          .fillColor(child.openingBalance < 0 ? BRAND.green : child.openingBalance > 0 ? BRAND.navy : BRAND.muted)
          .text(child.openingBalance < 0 ? `${fmtMoney(Math.abs(child.openingBalance))} CR` : fmtMoney(child.openingBalance));
        doc.moveDown(0.4);
      }

      if (child.tableRows.length > 0) {
        drawTable(doc, {
          columns: [
            { label: 'Date',        key: 'date',        width: 0.13 },
            { label: 'Description', key: 'description', width: 0.44 },
            { label: 'Charges',     key: 'charges',     width: 0.15, align: 'right' },
            { label: 'Payments',    key: 'payments',    width: 0.15, align: 'right' },
            { label: 'Balance',     key: 'balance',     width: 0.13, align: 'right', bold: true },
          ],
          rows: child.tableRows,
        });
      } else {
        doc.font(FONT_REG).fontSize(9).fillColor(BRAND.muted)
          .text('No transactions in the selected period.', marginX, doc.y, { width: contentW });
        doc.moveDown(0.5);
      }

      // Child closing balance
      const bal = child.closingBalance;
      doc.font(FONT_REG).fontSize(9).fillColor(BRAND.slate)
        .text('Closing balance: ', marginX, doc.y, { continued: true });
      doc.font(FONT_BOLD)
        .fillColor(bal < 0 ? BRAND.green : bal === 0 ? BRAND.muted : BRAND.navy)
        .text(bal < 0 ? `${fmtMoney(Math.abs(bal))} CR` : fmtMoney(bal));
      doc.moveDown(1.2);
    }

    // Grand total banner — ensure it plus QR/footer (~130pt) fit on the current page
    if (doc.y + 130 > doc.page.height - 36) { doc.addPage(); doc.y = 40; }
    const gtY = doc.y;
    doc.roundedRect(marginX, gtY, contentW, 56, 8).fill(BRAND.navy);
    doc.font(FONT_REG).fontSize(8.5).fillColor('#FFFFFF').opacity(0.6)
      .text(grandTotal < 0 ? 'TOTAL CREDIT — ALL CHILDREN' : 'TOTAL OUTSTANDING — ALL CHILDREN',
            marginX + 20, gtY + 11, { lineBreak: false });
    doc.opacity(1).font(FONT_BOLD).fontSize(22).fillColor('#FFFFFF')
      .text(grandTotal < 0 ? `K ${Math.abs(grandTotal).toLocaleString()} CR` : `K ${grandTotal.toLocaleString()}`,
            marginX + 20, gtY + 24, { lineBreak: false });
    doc.font(FONT_REG).fontSize(10).fillColor('#93C5FD')
      .text(`${childData.length} student${childData.length !== 1 ? 's' : ''}`,
            marginX + contentW * 0.55, gtY + 28,
            { width: contentW * 0.45 - 16, align: 'right', lineBreak: false });
    doc.y = gtY + 56 + 20;

    drawFooter(doc, {
      schoolName: parent.school_name,
      docLabel: statementNo,
      tagLine: `Generated ${fmtDate(new Date())} · Family account statement`,
    });

    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/fees/bulk-remind — send reminders to all parents with outstanding invoices
router.post('/bulk-remind', requirePermission('fees.invoices.manage'), async (req, res) => {
  try {
    // Find all outstanding invoices with parent contact info, grouped by student
    const invoicesRes = await pool.query(`
      SELECT
        fi.id as invoice_id, fi.fee_type, fi.amount_due, fi.amount_paid, fi.due_date,
        s.id as student_id, s.first_name, s.last_name, s.student_number,
        sch.name as school_name
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      JOIN schools sch ON sch.id = s.school_id
      WHERE s.school_id = $1
        AND s.is_active = true
        AND fi.amount_due - fi.amount_paid > 0
        AND fi.status NOT IN ('paid', 'waived')
      ORDER BY s.last_name, s.first_name, fi.fee_type
    `, [req.user.school_id]);

    if (invoicesRes.rows.length === 0) {
      return res.json({ sent: 0, skipped: 0, failed: 0, message: 'No outstanding invoices found.' });
    }

    // Group invoices by student
    const byStudent = {};
    for (const row of invoicesRes.rows) {
      if (!byStudent[row.student_id]) byStudent[row.student_id] = { ...row, invoices: [] };
      byStudent[row.student_id].invoices.push(row);
    }

    let sent = 0, skipped = 0, failed = 0;

    for (const studentData of Object.values(byStudent)) {
      const { first_name, last_name, student_number, student_id, school_name, invoices } = studentData;
      const studentName = `${first_name} ${last_name}`;

      // Get parents for this student
      const parentsRes = await pool.query(`
        SELECT p.email, p.phone, p.first_name, p.last_name
        FROM parents p JOIN parent_student_links psl ON psl.parent_id = p.id
        WHERE psl.student_id = $1 AND (p.email IS NOT NULL OR p.phone IS NOT NULL)
      `, [student_id]);

      if (parentsRes.rows.length === 0) { skipped++; continue; }

      const totalBalance = invoices.reduce((s, i) => s + (parseFloat(i.amount_due) - parseFloat(i.amount_paid)), 0);

      const itemRows = invoices.map(i => {
        const bal = parseFloat(i.amount_due) - parseFloat(i.amount_paid);
        const due = i.due_date ? new Date(i.due_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
        return `<tr style="border-bottom:1px solid #f1f5f9"><td style="padding:8px 12px;color:#475569;font-size:13px">${i.fee_type}</td><td style="padding:8px 12px;text-align:right;font-weight:600;color:#dc2626">K ${bal.toLocaleString()}</td><td style="padding:8px 12px;text-align:right;color:#64748b;font-size:12px">${due}</td></tr>`;
      }).join('');

      const emailHtml = `
        <div style="font-family:sans-serif;max-width:560px;margin:0 auto;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden">
          <div style="background:#0F172A;padding:28px 32px">
            <h2 style="color:#fff;margin:0;font-size:18px">${school_name}</h2>
            <p style="color:#93c5fd;margin:4px 0 0;font-size:12px;text-transform:uppercase;letter-spacing:.05em">Fee Invoice Reminder</p>
          </div>
          <div style="padding:28px 32px">
            <p style="color:#475569;margin:0 0 16px">Dear Parent/Guardian,</p>
            <p style="color:#475569;margin:0 0 20px">This is a reminder that the following fees for <strong>${studentName}</strong> (${student_number}) are outstanding:</p>
            <table style="width:100%;border-collapse:collapse;margin-bottom:20px;border:1px solid #e2e8f0;border-radius:6px;overflow:hidden">
              <thead><tr style="background:#f8fafc"><th style="padding:8px 12px;text-align:left;font-size:12px;color:#64748b;font-weight:600">Fee</th><th style="padding:8px 12px;text-align:right;font-size:12px;color:#64748b;font-weight:600">Balance</th><th style="padding:8px 12px;text-align:right;font-size:12px;color:#64748b;font-weight:600">Due</th></tr></thead>
              <tbody>${itemRows}</tbody>
              <tfoot><tr style="background:#fef2f2"><td style="padding:10px 12px;font-weight:700;color:#0f172a">Total Outstanding</td><td colspan="2" style="padding:10px 12px;text-align:right;font-weight:700;color:#dc2626;font-size:16px">K ${totalBalance.toLocaleString()}</td></tr></tfoot>
            </table>
            <p style="color:#475569;font-size:14px">Please contact the school finance office to arrange payment at your earliest convenience.</p>
            <p style="color:#94a3b8;font-size:12px;margin-top:28px;border-top:1px solid #e2e8f0;padding-top:16px">${school_name} · This is an automated reminder. Please do not reply to this email.</p>
          </div>
        </div>
      `;

      for (const parent of parentsRes.rows) {
        if (parent.email) {
          try {
            await sendMail({ to: parent.email, subject: `Fee Reminder — ${studentName} · K ${totalBalance.toLocaleString()} outstanding`, html: emailHtml });
            sent++;
          } catch (err) {
            console.error('[bulk-remind] email failed:', parent.email, err.message);
            failed++;
          }
        } else {
          skipped++;
        }
      }
    }

    const totalStudents = Object.keys(byStudent).length;
    logAudit(req, { action: 'bulk_remind', entityType: 'fee_invoices', entityId: null, entityLabel: `Bulk reminder: ${sent} sent, ${failed} failed, ${skipped} skipped` });
    res.json({ sent, failed, skipped, students: totalStudents });
  } catch (err) {
    console.error('[bulk-remind]', err);
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

module.exports = router;
