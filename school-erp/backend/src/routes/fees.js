const router = require('express').Router();
const path = require('path');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const pool = require('../config/database');
const { authenticate, authorize, requireStudentAccess } = require('../middleware/auth');
const zra = require('../services/zraService');
const { logAudit } = require('../utils/auditLog');
const { sendMail } = require('../utils/mailer');
const { sendWhatsApp } = require('../utils/whatsapp');

const LOGO_PATH = path.join(__dirname, '..', 'assets', 'logo.png');
const BRAND = { navy: '#0F172A', blue: '#1C4ED8', blueLight: '#EFF6FF', slate: '#475569', muted: '#94A3B8', border: '#E2E8F0', green: '#059669', red: '#DC2626' };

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
router.get('/summary', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.get('/invoices', authorize('admin','super_admin','finance'), async (req, res) => {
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
// Accepts either:
//   items: [{description, amount}]  — multi-line invoice (preferred)
//   fee_type + amount_due           — legacy single-line
router.post('/invoice', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.get('/invoice/:id/items', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.put('/invoice/:id', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.get('/invoice/:id/pdf', authenticate, async (req, res) => {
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

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${invoiceNo}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    doc.pipe(res);

    const pageW = doc.page.width;
    const marginX = 50;
    const contentW = pageW - marginX * 2;

    // ── Header banner ──────────────────────────────────────────
    const bannerH = 115;
    doc.rect(0, 0, pageW, bannerH).fill(BRAND.navy);
    doc.circle(marginX + 28, bannerH / 2, 28).fill('#FFFFFF');
    try { doc.image(LOGO_PATH, marginX + 4, bannerH / 2 - 24, { width: 48, height: 48 }); } catch { /* logo optional */ }

    const textX = marginX + 68;
    const textW = contentW - 68;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18)
      .text(inv.school_name, textX, 16, { width: textW, lineBreak: false });

    // Address + contact on one line, separated by dots
    const subLine = [inv.school_address, inv.school_phone, inv.school_email].filter(Boolean).join('   ·   ');
    if (subLine) {
      doc.font('Helvetica').fontSize(9).fillColor('#FFFFFF', 0.7)
        .text(subLine, textX, 50, { width: textW, lineBreak: false });
    }

    doc.font('Helvetica-Bold').fontSize(10).fillColor('#93C5FD')
      .text('INVOICE', textX, 80, { width: textW, lineBreak: false });

    doc.y = bannerH + 24;

    // ── Invoice meta row ────────────────────────────────────────
    const metaY = doc.y;
    const metaH = 70;
    doc.roundedRect(marginX, metaY, contentW, metaH, 8).fillAndStroke(BRAND.blueLight, BRAND.border);

    const field = (label, value, x, y, w) => {
      doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted).text(label.toUpperCase(), x, y, { width: w, characterSpacing: 0.5 });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(BRAND.navy).text(value || '—', x, y + 12, { width: w });
    };
    const col1 = marginX + 16, col2 = marginX + contentW / 3 + 8, col3 = marginX + (contentW / 3) * 2 + 8;
    const colW = contentW / 3 - 24;
    field('Invoice No', invoiceNo, col1, metaY + 12, colW);
    field('Issue Date', new Date(inv.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), col2, metaY + 12, colW);
    field('Due Date', inv.due_date ? new Date(inv.due_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : 'On receipt', col3, metaY + 12, colW);
    field('Term', inv.term_name || '—', col1, metaY + 42, colW);
    field('Status', inv.status.toUpperCase(), col2, metaY + 42, colW);

    doc.y = metaY + metaH + 20;

    // ── Bill To ─────────────────────────────────────────────────
    doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted).text('BILL TO', marginX, doc.y, { characterSpacing: 0.5 });
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(BRAND.navy).text(`${inv.first_name} ${inv.last_name}`);
    doc.font('Helvetica').fontSize(10).fillColor(BRAND.slate).text(`Student ID: ${inv.student_number}`);
    if (inv.class_name) doc.text(`Class: ${inv.grade_name ? `${inv.grade_name} — ` : ''}${inv.class_name}`);
    doc.moveDown(0.8);

    // ── Line items table ────────────────────────────────────────
    const tableTop = doc.y;
    doc.rect(marginX, tableTop, contentW, 26).fill(BRAND.navy);
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF');
    doc.text('DESCRIPTION', marginX + 12, tableTop + 8, { width: contentW * 0.6 });
    doc.text('AMOUNT (ZMW)', marginX + contentW * 0.6, tableTop + 8, { width: contentW * 0.4 - 12, align: 'right' });

    let rowCursor = tableTop + 26;
    lineItems.forEach((item, idx) => {
      const rowH = 32;
      const bg = idx % 2 === 0 ? '#F8FAFC' : '#FFFFFF';
      doc.rect(marginX, rowCursor, contentW, rowH).fillAndStroke(bg, BRAND.border);
      doc.font('Helvetica').fontSize(10).fillColor(BRAND.navy);
      doc.text(item.description, marginX + 12, rowCursor + 10, { width: contentW * 0.6 });
      doc.font('Helvetica-Bold').fillColor(BRAND.navy)
        .text(`K ${parseFloat(item.amount).toLocaleString()}`, marginX + contentW * 0.6, rowCursor + 10, { width: contentW * 0.4 - 12, align: 'right' });
      rowCursor += rowH;
    });

    doc.y = rowCursor + 4;

    // ── Totals ──────────────────────────────────────────────────
    const totalsX = marginX + contentW * 0.55;
    const totalsW = contentW * 0.45;
    const totRow = (label, val, bold, color) => {
      const rowY = doc.y;
      const lineH = doc.currentLineHeight();
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor(color || BRAND.slate);
      doc.text(label, totalsX, rowY, { width: totalsW * 0.5, lineBreak: false });
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor(color || BRAND.navy);
      doc.text(val, totalsX + totalsW * 0.5, rowY, { width: totalsW * 0.5, align: 'right', lineBreak: false });
      doc.y = rowY + lineH + 5;
    };
    doc.moveDown(0.5);
    totRow('Amount Due:', `K ${parseFloat(inv.amount_due).toLocaleString()}`, false);
    totRow('Amount Paid:', `K ${parseFloat(inv.amount_paid).toLocaleString()}`, false, BRAND.green);
    doc.moveTo(totalsX, doc.y).lineTo(totalsX + totalsW, doc.y).strokeColor(BRAND.border).lineWidth(1).stroke();
    doc.moveDown(0.3);
    totRow('Balance Due:', `K ${balance.toLocaleString()}`, true, balance > 0 ? BRAND.red : BRAND.green);

    doc.moveDown(1);

    // ── Payment details ─────────────────────────────────────────
    const hasBank = inv.bank_name || inv.bank_account || inv.mobile_money || inv.payment_instructions;
    if (hasBank) {
      const pdY = doc.y;
      doc.rect(marginX, pdY, contentW, 14).fill(BRAND.navy);
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF')
        .text('PAYMENT DETAILS', marginX + 12, pdY + 3, { characterSpacing: 0.5 });
      doc.y = pdY + 14;

      const pdBoxTop = doc.y;
      const pdItems = [];
      if (inv.bank_name) pdItems.push(['Bank', inv.bank_name]);
      if (inv.bank_account) pdItems.push(['Account Number', inv.bank_account]);
      if (inv.bank_branch) pdItems.push(['Branch', inv.bank_branch]);
      if (inv.swift_code) pdItems.push(['SWIFT / Sort Code', inv.swift_code]);
      if (inv.mobile_money) pdItems.push(['Mobile Money', inv.mobile_money]);

      const pdBoxH = pdItems.length * 18 + (inv.payment_instructions ? 32 : 0) + 16;
      doc.rect(marginX, pdBoxTop, contentW, pdBoxH).fillAndStroke('#F8FAFC', BRAND.border);
      doc.y = pdBoxTop + 10;

      for (const [label, value] of pdItems) {
        const rowY = doc.y;
        doc.font('Helvetica').fontSize(9).fillColor(BRAND.muted)
          .text(label + ':', marginX + 12, rowY, { width: contentW * 0.35, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor(BRAND.navy)
          .text(value, marginX + contentW * 0.38, rowY, { width: contentW * 0.6, lineBreak: false });
        doc.y = rowY + 18;
      }

      if (inv.payment_instructions) {
        doc.font('Helvetica').fontSize(8.5).fillColor(BRAND.slate)
          .text(inv.payment_instructions, marginX + 12, doc.y, { width: contentW - 24 });
        doc.y += 24;
      }

      doc.y = pdBoxTop + pdBoxH + 16;
    } else {
      doc.font('Helvetica').fontSize(9).fillColor(BRAND.muted)
        .text('Please contact the school finance office for payment methods and bank details.', marginX, doc.y, { width: contentW, align: 'center' });
      doc.moveDown(1);
    }

    // ── Footer ──────────────────────────────────────────────────
    doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted)
      .text(`Generated ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} · This is a system-generated invoice.`, marginX, doc.y, { width: contentW, align: 'center' });

    doc.end();
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'PDF generation failed' });
  }
});

// POST /api/fees/bulk-generate — generate invoices for all enrolled students in a grade (skips existing)
router.post('/bulk-generate', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.post('/invoice/:id/notify', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.post('/payment', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.post('/payments/:id/zra-resync', authorize('admin', 'super_admin', 'finance'), async (req, res) => {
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
router.get('/payments', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.get('/payments/export.csv', authorize('admin','super_admin','finance'), async (req, res) => {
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
             sc.name as school_name, sc.address as school_address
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

    const receiptItemsRes = await pool.query(
      'SELECT description, amount FROM fee_invoice_items WHERE invoice_id = $1 ORDER BY sort_order, created_at',
      [p.invoice_id]
    );
    const receiptLineItems = receiptItemsRes.rows.length > 0
      ? receiptItemsRes.rows
      : [{ description: p.fee_type, amount: p.amount_due }];

    if (!['admin', 'super_admin', 'finance'].includes(req.user.role)) {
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

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${receiptNo}.pdf"`);

    // A4: 595.28 x 841.89 pt
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    doc.pipe(res);

    const pageW = doc.page.width;   // 595.28
    const pageH = doc.page.height;  // 841.89
    const marginX = 45;
    const contentW = pageW - marginX * 2; // 505.28

    // ── Header banner ──────────────────────────────────
    const bannerH = 100;
    doc.rect(0, 0, pageW, bannerH).fill(BRAND.navy);

    // Logo circle
    const logoX = marginX + 24;
    const logoCY = bannerH / 2;
    doc.circle(logoX, logoCY, 26).fill('#FFFFFF');
    try { doc.image(LOGO_PATH, logoX - 22, logoCY - 22, { width: 44, height: 44 }); } catch { /* logo optional */ }

    const textStartX = logoX + 38;
    const textW = contentW - 70;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(16).text(p.school_name, textStartX, 22, { width: textW });
    if (p.school_address) {
      doc.font('Helvetica').fontSize(8.5).fillColor('#FFFFFF').opacity(0.65)
        .text(p.school_address, textStartX, 43, { width: textW });
    }
    doc.opacity(1).font('Helvetica-Bold').fontSize(10).fillColor('#93C5FD')
      .text('PAYMENT RECEIPT', textStartX, 63, { width: textW });

    // Receipt number top-right inside banner
    doc.font('Helvetica').fontSize(8).fillColor('#FFFFFF').opacity(0.55)
      .text('RECEIPT NO', pageW - marginX - 115, 20, { width: 115, align: 'right', characterSpacing: 0.5 });
    doc.opacity(1).font('Helvetica-Bold').fontSize(11).fillColor('#FFFFFF')
      .text(receiptNo, pageW - marginX - 115, 32, { width: 115, align: 'right' });

    doc.y = bannerH + 24;

    // ── 4-column info card (Receipt No, Date, Student, Payment Method) ───
    const infoY = doc.y;
    const infoH = 90; // always 2 rows
    doc.roundedRect(marginX, infoY, contentW, infoH, 7).fillAndStroke(BRAND.blueLight, BRAND.border);

    const colW4 = contentW / 4;
    const field4 = (label, value, colIdx, row) => {
      const x = marginX + 14 + colIdx * colW4;
      const y = infoY + 12 + row * 34;
      const w = colW4 - 18;
      doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted).text(label.toUpperCase(), x, y, { width: w, characterSpacing: 0.4 });
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(BRAND.navy).text(value || '—', x, y + 11, { width: w });
    };

    field4('Receipt No', receiptNo, 0, 0);
    field4('Date', new Date(p.payment_date).toLocaleDateString('en-ZM', { day: 'numeric', month: 'short', year: 'numeric' }), 1, 0);
    field4('Student', `${p.first_name} ${p.last_name}`, 2, 0);
    field4('Payment Method', p.payment_method, 3, 0);

    // Second row: invoice no, term, student number, bank ref
    field4('Invoice No', invoiceNo, 0, 1);
    field4('Term', p.term_name || '—', 1, 1);
    field4('Student No.', p.student_number, 2, 1);
    if (p.reference_number) field4('Bank / Trans. Ref', p.reference_number, 3, 1);

    doc.y = infoY + infoH + 18;

    // ── Line items table ──────────────────────────────────
    const liTableTop = doc.y;
    const descW = contentW * 0.65;
    const amtW = contentW - descW;

    // Table header
    doc.rect(marginX, liTableTop, contentW, 24).fill(BRAND.navy);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#FFFFFF');
    doc.text('DESCRIPTION', marginX + 12, liTableTop + 8, { width: descW - 12 });
    doc.text('AMOUNT (ZMW)', marginX + descW, liTableTop + 8, { width: amtW - 12, align: 'right' });

    // Divider line between cols in header
    doc.strokeColor('#FFFFFF').opacity(0.15).moveTo(marginX + descW, liTableTop + 4).lineTo(marginX + descW, liTableTop + 20).stroke();
    doc.opacity(1);

    let liCursor = liTableTop + 24;
    receiptLineItems.forEach((item, idx) => {
      const rowH = 30;
      const bg = idx % 2 === 0 ? '#F8FAFC' : '#FFFFFF';
      doc.rect(marginX, liCursor, contentW, rowH).fillAndStroke(bg, BRAND.border);

      // Subtle vertical divider
      doc.strokeColor(BRAND.border).moveTo(marginX + descW, liCursor).lineTo(marginX + descW, liCursor + rowH).stroke();

      doc.font('Helvetica').fontSize(10).fillColor(BRAND.navy)
        .text(item.description, marginX + 12, liCursor + 9, { width: descW - 16 });
      doc.font('Helvetica-Bold').fontSize(10).fillColor(BRAND.navy)
        .text(`K ${parseFloat(item.amount).toLocaleString()}`, marginX + descW + 4, liCursor + 9, { width: amtW - 16, align: 'right' });
      liCursor += rowH;
    });

    // Subtotal border line
    doc.rect(marginX, liCursor, contentW, 1).fill(BRAND.border);
    doc.y = liCursor + 18;

    // ── Invoice summary table ─────────────────────────────
    const summaryY = doc.y;
    const summaryRows = [
      { label: 'Invoice Total',     value: invoiceTotal,    bold: false },
      ...(previouslyPaid > 0 ? [{ label: 'Previously Paid', value: previouslyPaid, bold: false, muted: true }] : []),
      { label: 'This Payment',      value: thisPayment,     bold: true  },
      { label: outstanding > 0 ? 'Outstanding Balance' : 'Balance', value: outstanding, bold: true, accent: outstanding > 0 ? '#DC2626' : '#059669' },
    ];
    const sumRowH = 26;
    // Summary section occupies the right half of the content area
    const sumSectionX = marginX + contentW * 0.50;
    const sumSectionW = contentW * 0.50;
    const sumLabelW   = sumSectionW * 0.58;
    const sumValueX   = sumSectionX + sumLabelW;
    const sumValueW   = sumSectionW * 0.42 - 8; // ends just inside right margin

    summaryRows.forEach((row, idx) => {
      const sy = summaryY + idx * sumRowH;
      if (idx > 0) {
        doc.strokeColor(BRAND.border).opacity(0.5)
          .moveTo(sumSectionX - 8, sy).lineTo(marginX + contentW, sy).stroke();
        doc.opacity(1);
      }
      doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(row.bold ? 11 : 10)
        .fillColor(row.accent || (row.muted ? BRAND.muted : BRAND.navy))
        .text(row.label, sumSectionX, sy + 7, { width: sumLabelW, lineBreak: false });
      doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(row.bold ? 11 : 10)
        .fillColor(row.accent || (row.muted ? BRAND.muted : BRAND.navy))
        .text(`K ${Math.abs(row.value).toLocaleString()}`, sumValueX, sy + 7, { width: sumValueW, align: 'right', lineBreak: false });
    });

    doc.y = summaryY + summaryRows.length * sumRowH + 14;

    // ── Amount paid banner ────────────────────────────────
    const amtY = doc.y;
    const amtH = 56;
    doc.roundedRect(marginX, amtY, contentW, amtH, 7).fill(BRAND.navy);

    doc.font('Helvetica').fontSize(9).fillColor('#FFFFFF').opacity(0.6)
      .text('AMOUNT PAID THIS RECEIPT', marginX + 20, amtY + 11);
    doc.opacity(1).font('Helvetica-Bold').fontSize(22).fillColor('#FFFFFF')
      .text(`K ${thisPayment.toLocaleString()}`, marginX + 20, amtY + 24);

    const statusLabel = outstanding <= 0 ? '✓ FULLY PAID' : `K ${outstanding.toLocaleString()} OUTSTANDING`;
    const statusColor = outstanding <= 0 ? '#6EE7B7' : '#FCA5A5';
    doc.font('Helvetica-Bold').fontSize(11).fillColor(statusColor)
      .text(statusLabel, pageW - marginX - 160, amtY + 20, { width: 150, align: 'right' });

    doc.y = amtY + amtH + 20;

    if (p.zra_sdc_id) {
      const qrPayload = `TPIN:${zraSettings?.tpin || ''}|SDC:${p.zra_sdc_id}|RCPT:${p.zra_rcpt_no}|SIGN:${p.zra_rcpt_sign}`;
      const qrPng = await QRCode.toBuffer(qrPayload, { width: 110, margin: 1 });

      const boxTop = doc.y;
      doc.roundedRect(marginX, boxTop, contentW, 100, 7).fillAndStroke('#F8FAFC', BRAND.border);
      doc.image(qrPng, marginX + 10, boxTop + 10, { width: 80, height: 80 });

      const textX = marginX + 105;
      doc.fillColor(BRAND.navy).font('Helvetica-Bold').fontSize(10).text('ZRA Smart Invoice — Fiscal Receipt', textX, boxTop + 10);
      doc.font('Helvetica').fontSize(8).fillColor(BRAND.slate);
      doc.text(`SDC ID: ${p.zra_sdc_id}   MRC No: ${p.zra_mrc_no || '—'}`, textX, boxTop + 28);
      doc.text(`Receipt No: ${p.zra_rcpt_no}`, textX, boxTop + 42);
      doc.text(`Signature: ${p.zra_rcpt_sign || '—'}`, textX, boxTop + 56, { width: pageW - textX - marginX });
      doc.y = boxTop + 116;
    } else if (zraSettings?.vsdc_base_url) {
      doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted)
        .text('ZRA fiscalisation pending — this receipt has not yet been confirmed by Smart Invoice.', marginX, doc.y, { width: contentW, align: 'center' });
      doc.moveDown(1);
    }

    // ── Footer ────────────────────────────────────────────
    const footerY = pageH - 38;
    doc.rect(0, footerY, pageW, 38).fill('#F1F5F9');
    doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted)
      .text(`Generated on ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} · System-generated document · ${receiptNo}`, marginX, footerY + 14, { width: contentW, align: 'center' });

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
router.post('/structures', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.put('/structures/:id', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.delete('/structures/:id', authorize('admin','super_admin','finance'), async (req, res) => {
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
router.delete('/invoice/:id', authorize('admin','super_admin'), async (req, res) => {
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
router.delete('/payments/:id', authorize('admin','super_admin'), async (req, res) => {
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
router.get('/parents/search', authorize('admin', 'super_admin', 'finance'), async (req, res) => {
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

// GET /api/fees/family/:parentId/pdf — combined outstanding fee statement for all children of a parent
router.get('/family/:parentId/pdf', authorize('admin', 'super_admin', 'finance'), async (req, res) => {
  try {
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

    // All children of this parent enrolled in this school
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

    // For each child, fetch outstanding invoices with their line items
    const childData = [];
    for (const child of childrenRes.rows) {
      const invRes = await pool.query(`
        SELECT fi.id, fi.fee_type, fi.amount_due, fi.amount_paid, fi.status,
               fi.due_date, t.name AS term_name,
               (fi.amount_due - fi.amount_paid) AS balance
        FROM fee_invoices fi
        LEFT JOIN terms t ON t.id = fi.term_id
        WHERE fi.student_id = $1 AND fi.status != 'paid'
        ORDER BY fi.created_at DESC
      `, [child.id]);

      const invoices = [];
      for (const inv of invRes.rows) {
        const itemsRes = await pool.query(
          'SELECT description, amount FROM fee_invoice_items WHERE invoice_id = $1 ORDER BY sort_order, created_at',
          [inv.id]
        );
        const items = itemsRes.rows.length > 0
          ? itemsRes.rows
          : [{ description: inv.fee_type, amount: inv.amount_due }];
        invoices.push({ ...inv, items });
      }
      if (invoices.length > 0) childData.push({ ...child, invoices });
    }

    if (childData.length === 0) {
      return res.status(404).json({ error: 'No outstanding invoices found for any child of this parent' });
    }

    const grandTotal = childData.reduce((sum, c) =>
      sum + c.invoices.reduce((s, inv) => s + parseFloat(inv.balance), 0), 0);

    const totalInvoices = childData.reduce((s, c) => s + c.invoices.length, 0);
    const statementNo = `FAM-${new Date().getFullYear()}-${parent.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${statementNo}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    doc.pipe(res);

    const pageW = doc.page.width;
    const marginX = 50;
    const contentW = pageW - marginX * 2;

    // ── Header banner ───────────────────────────────────────────
    const bannerH = 115;
    doc.rect(0, 0, pageW, bannerH).fill(BRAND.navy);
    doc.circle(marginX + 28, bannerH / 2, 28).fill('#FFFFFF');
    try { doc.image(LOGO_PATH, marginX + 4, bannerH / 2 - 24, { width: 48, height: 48 }); } catch { /* logo optional */ }

    const hTextX = marginX + 68;
    const hTextW = contentW - 68;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18)
      .text(parent.school_name, hTextX, 16, { width: hTextW, lineBreak: false });

    const hSubLine = [parent.school_address, parent.school_phone, parent.school_email].filter(Boolean).join('   ·   ');
    if (hSubLine) {
      doc.font('Helvetica').fontSize(9).fillColor('#FFFFFF', 0.7)
        .text(hSubLine, hTextX, 50, { width: hTextW, lineBreak: false });
    }

    doc.font('Helvetica-Bold').fontSize(10).fillColor('#93C5FD')
      .text('FAMILY FEE STATEMENT', hTextX, 80, { width: hTextW, lineBreak: false });

    doc.y = bannerH + 24;

    // ── Statement meta card ─────────────────────────────────────
    const metaY = doc.y;
    const metaH = 56;
    doc.roundedRect(marginX, metaY, contentW, metaH, 8).fillAndStroke(BRAND.blueLight, BRAND.border);
    const mf = (label, value, x, y, w) => {
      doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted).text(label.toUpperCase(), x, y, { width: w, characterSpacing: 0.5, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(BRAND.navy).text(value || '—', x, y + 12, { width: w, lineBreak: false });
    };
    const mCol1 = marginX + 16, mCol2 = marginX + contentW / 3 + 8, mCol3 = marginX + (contentW / 3) * 2 + 8;
    const mColW = contentW / 3 - 24;
    mf('Statement No', statementNo, mCol1, metaY + 12, mColW);
    mf('Date Issued', new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), mCol2, metaY + 12, mColW);
    mf('Children', `${childData.length} of ${childrenRes.rows.length} with balance`, mCol3, metaY + 12, mColW);

    doc.y = metaY + metaH + 16;

    // ── Billed to ───────────────────────────────────────────────
    doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted)
      .text('BILLED TO', marginX, doc.y, { characterSpacing: 0.5, lineBreak: false });
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(BRAND.navy)
      .text(`${parent.first_name} ${parent.last_name}`);
    const contactParts = [parent.email, parent.phone].filter(Boolean);
    if (contactParts.length) {
      doc.font('Helvetica').fontSize(10).fillColor(BRAND.slate)
        .text(contactParts.join('   ·   '));
    }
    doc.moveDown(0.8);

    // ── Per-child sections ──────────────────────────────────────
    for (const child of childData) {
      // Page break guard (leave 160pt for child header + at least one row + footer)
      if (doc.y > doc.page.height - 180) { doc.addPage(); doc.y = 40; }

      const childY = doc.y;
      // Child header bar (light indigo)
      doc.rect(marginX, childY, contentW, 26).fill('#E0E7FF');
      doc.font('Helvetica-Bold').fontSize(10).fillColor(BRAND.navy)
        .text(`${child.first_name} ${child.last_name}`, marginX + 12, childY + 7, { width: contentW * 0.55, lineBreak: false });
      const childMeta = [child.student_number, child.grade_name, child.class_name].filter(Boolean).join(' · ');
      doc.font('Helvetica').fontSize(9).fillColor(BRAND.slate)
        .text(childMeta, marginX + contentW * 0.55, childY + 8, { width: contentW * 0.45 - 12, align: 'right', lineBreak: false });

      let rc = childY + 26;

      for (const inv of child.invoices) {
        // Invoice sub-header
        const invLabel = [inv.term_name, inv.fee_type].filter(Boolean).join(' — ');
        doc.rect(marginX, rc, contentW, 20).fill(BRAND.navy);
        doc.font('Helvetica-Bold').fontSize(8).fillColor('#FFFFFF')
          .text(invLabel.toUpperCase(), marginX + 12, rc + 6, { width: contentW * 0.65, lineBreak: false });
        const statusColor = inv.status === 'partial' ? '#FCD34D' : '#FCA5A5';
        doc.font('Helvetica-Bold').fontSize(8).fillColor(statusColor)
          .text(inv.status.toUpperCase(), marginX + contentW * 0.65, rc + 6, { width: contentW * 0.35 - 12, align: 'right', lineBreak: false });
        rc += 20;

        // Line items
        inv.items.forEach((item, idx) => {
          const rowH = 26;
          const bg = idx % 2 === 0 ? '#F8FAFC' : '#FFFFFF';
          doc.rect(marginX, rc, contentW, rowH).fillAndStroke(bg, BRAND.border);
          doc.font('Helvetica').fontSize(9.5).fillColor(BRAND.navy)
            .text(item.description, marginX + 12, rc + 7, { width: contentW * 0.65, lineBreak: false });
          doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BRAND.navy)
            .text(`K ${parseFloat(item.amount).toLocaleString()}`, marginX + contentW * 0.65, rc + 7, { width: contentW * 0.35 - 12, align: 'right', lineBreak: false });
          rc += rowH;
        });

        // Invoice balance row
        const invBalance = parseFloat(inv.balance);
        doc.rect(marginX, rc, contentW, 22).fill('#EEF2FF');
        doc.font('Helvetica').fontSize(9).fillColor(BRAND.slate)
          .text(`Paid: K ${parseFloat(inv.amount_paid).toLocaleString()}`, marginX + 12, rc + 6, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(10).fillColor(invBalance > 0 ? BRAND.red : BRAND.green)
          .text(`Balance: K ${invBalance.toLocaleString()}`, marginX + contentW * 0.55, rc + 6, { width: contentW * 0.45 - 12, align: 'right', lineBreak: false });
        rc += 22;
      }

      doc.y = rc + 14;
    }

    // ── Grand total banner ──────────────────────────────────────
    if (doc.y > doc.page.height - 100) { doc.addPage(); doc.y = 40; }
    const gtY = doc.y;
    doc.roundedRect(marginX, gtY, contentW, 56, 8).fill(BRAND.navy);
    doc.font('Helvetica').fontSize(8.5).fillColor('#FFFFFF').opacity(0.6)
      .text('TOTAL OUTSTANDING — ALL CHILDREN', marginX + 20, gtY + 11, { lineBreak: false });
    doc.opacity(1).font('Helvetica-Bold').fontSize(22).fillColor('#FFFFFF')
      .text(`K ${grandTotal.toLocaleString()}`, marginX + 20, gtY + 24, { lineBreak: false });
    doc.font('Helvetica').fontSize(10).fillColor('#93C5FD')
      .text(
        `${childData.length} student${childData.length !== 1 ? 's' : ''} · ${totalInvoices} invoice${totalInvoices !== 1 ? 's' : ''}`,
        marginX + contentW * 0.55, gtY + 28,
        { width: contentW * 0.45 - 16, align: 'right', lineBreak: false }
      );

    doc.y = gtY + 56 + 20;

    // ── Footer ──────────────────────────────────────────────────
    doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted)
      .text(
        `Generated ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} · Family fee statement · ${statementNo}`,
        marginX, doc.y, { width: contentW, align: 'center', lineBreak: false }
      );

    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/fees/bulk-remind — send reminders to all parents with outstanding invoices
router.post('/bulk-remind', authorize('admin', 'super_admin', 'finance'), async (req, res) => {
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
