const router = require('express').Router();
const path = require('path');
const PDFDocument = require('pdfkit');
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');
const { getStatutoryConfig, computePayrollItem } = require('../utils/payrollEngine');

router.use(authenticate, authorize('admin','super_admin','finance'));

const QRCode = require('qrcode');
const { getOrCreateIssuance } = require('../utils/documentIssuance');
const { BRAND, LOGO_PATH, fmtMoney, fmtDate, drawPageHeader, drawLabelValue, drawKeyFigureBox, drawTable, drawTotals, drawVerificationBlock, drawFooter } = require('../utils/pdfHelpers');

// GET /api/payroll/statutory-config?year=YYYY
router.get('/statutory-config', async (req, res) => {
  try {
    const year = parseInt(req.query.year) || new Date().getFullYear();
    const config = await getStatutoryConfig(req.user.school_id, year);
    res.json({ ...config, year: config.year || year, isFallback: !config.id });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// PUT /api/payroll/statutory-config — admin corrects NAPSA/PAYE rates for a tax year
router.put('/statutory-config', async (req, res) => {
  try {
    const { year, napsa_rate, napsa_ceiling, paye_bands, notes } = req.body;
    if (!year || !napsa_rate || !napsa_ceiling || !Array.isArray(paye_bands)) {
      return res.status(400).json({ error: 'year, napsa_rate, napsa_ceiling and paye_bands[] are required' });
    }
    const result = await pool.query(`
      INSERT INTO payroll_statutory_config (school_id, year, napsa_rate, napsa_ceiling, paye_bands, notes, updated_by, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
      ON CONFLICT (school_id, year) DO UPDATE SET
        napsa_rate = $3, napsa_ceiling = $4, paye_bands = $5, notes = $6, updated_by = $7, updated_at = NOW()
      RETURNING *
    `, [req.user.school_id, year, napsa_rate, napsa_ceiling, JSON.stringify(paye_bands), notes || null, req.user.id]);
    res.json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// GET /api/payroll — list runs
router.get('/', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT pr.*, u.email as processed_by_email,
             COUNT(pi.id) as staff_count,
             SUM(pi.net_salary) as total_net,
             SUM(pi.gross_salary) as total_gross
      FROM payroll_runs pr
      LEFT JOIN users u ON u.id = pr.processed_by
      LEFT JOIN payroll_items pi ON pi.payroll_run_id = pr.id
      WHERE pr.school_id = $1
      GROUP BY pr.id, u.email
      ORDER BY pr.year DESC, pr.month DESC
    `, [req.user.school_id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/payroll/:id/items
router.get('/:id/items', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT pi.*, s.first_name || ' ' || s.last_name as staff_name,
             s.staff_number, s.position, s.department, s.bank_name, s.bank_account
      FROM payroll_items pi
      JOIN staff s ON s.id = pi.staff_id
      WHERE pi.payroll_run_id = $1
      ORDER BY s.last_name
    `, [req.params.id]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/payroll/generate — generate payroll for month/year
router.post('/generate', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { month, year, allowances = {} } = req.body;

    // Atomically create or reclaim a draft run. The WHERE clause on DO UPDATE
    // prevents the INSERT from overwriting a processed run — no race window
    // between a separate pre-check SELECT and this write.
    const runRes = await client.query(`
      INSERT INTO payroll_runs (school_id, month, year, status, processed_by)
      VALUES ($1,$2,$3,'draft',$4)
      ON CONFLICT (school_id, month, year) DO UPDATE
        SET status='draft', processed_by=EXCLUDED.processed_by
        WHERE payroll_runs.status <> 'processed'
      RETURNING *
    `, [req.user.school_id, month, year, req.user.id]);

    if (!runRes.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A processed payroll run already exists for this period. Reverse the approved run before regenerating.' });
    }

    const run = runRes.rows[0];
    const statutoryConfig = await getStatutoryConfig(req.user.school_id, year);

    // Delete existing draft items before re-generating
    await client.query('DELETE FROM payroll_items WHERE payroll_run_id = $1', [run.id]);

    // Get all active staff
    const staffRes = await client.query(
      'SELECT * FROM staff WHERE school_id = $1 AND is_active = true',
      [req.user.school_id]
    );

    const items = [];
    for (const staff of staffRes.rows) {
      const basic = parseFloat(staff.basic_salary || 0);
      const housing = parseFloat(staff.housing_allowance || 0);
      const transport = parseFloat(staff.transport_allowance || 0);
      const responsibility = parseFloat(staff.responsibility_allowance || 0);
      const totalAllowances = housing + transport + responsibility;
      const gross = basic + totalAllowances;
      const { napsa_employee, napsa_employer, paye_tax, net_salary } = computePayrollItem(gross, statutoryConfig);

      const itemRes = await client.query(`
        INSERT INTO payroll_items
          (payroll_run_id, staff_id, basic_salary, allowances,
           housing_allowance, transport_allowance, responsibility_allowance,
           gross_salary, napsa_employee, napsa_employer, paye_tax, net_salary)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *
      `, [run.id, staff.id, basic, totalAllowances, housing, transport, responsibility, gross, napsa_employee, napsa_employer, paye_tax, net_salary]);
      items.push(itemRes.rows[0]);
    }

    await client.query('COMMIT');
    const summary = {
      staff_count: items.length,
      total_gross: items.reduce((s,i)=>s+parseFloat(i.gross_salary),0).toFixed(2),
      total_napsa: items.reduce((s,i)=>s+parseFloat(i.napsa_employee),0).toFixed(2),
      total_paye: items.reduce((s,i)=>s+parseFloat(i.paye_tax),0).toFixed(2),
      total_net: items.reduce((s,i)=>s+parseFloat(i.net_salary),0).toFixed(2),
    };
    logAudit(req, {
      action: 'generate', entityType: 'payroll_run', entityId: run.id,
      entityLabel: `${month}/${year} — ${items.length} staff`,
      after: summary,
    });
    res.json({ run, items, summary });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// GET /api/payroll/items/:id/payslip.pdf
router.get('/items/:id/payslip.pdf', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT pi.*, pr.month, pr.year, s.first_name, s.last_name, s.staff_number, s.position, s.department,
             s.bank_name, s.bank_account, s.nrc_number, s.employment_date,
             sc.name as school_name, sc.address as school_address, pr.status as run_status
      FROM payroll_items pi
      JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
      JOIN staff s ON s.id = pi.staff_id
      JOIN schools sc ON sc.id = pr.school_id
      WHERE pi.id = $1 AND pr.school_id = $2
    `, [req.params.id, req.user.school_id]);
    const p = result.rows[0];
    if (!p) return res.status(404).json({ error: 'Payslip not found' });

    // Year-to-date totals: every payroll item for this staff member in the
    // same tax year, up to and including this payslip's month — standard on
    // a Zambian payslip alongside the current period's figures.
    const ytdRes = await pool.query(`
      SELECT COALESCE(SUM(pi.gross_salary),0) as gross, COALESCE(SUM(pi.napsa_employee),0) as napsa,
             COALESCE(SUM(pi.paye_tax),0) as paye, COALESCE(SUM(pi.net_salary),0) as net
      FROM payroll_items pi JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
      WHERE pi.staff_id = $1 AND pr.year = $2 AND pr.month <= $3
    `, [p.staff_id, p.year, p.month]);
    const ytd = ytdRes.rows[0];

    const monthName = new Date(p.year, p.month - 1, 1).toLocaleString('en-US', { month: 'long' });
    const fmt = (n) => parseFloat(n || 0).toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    // Opaque reference: last 8 hex digits of the payroll item UUID.
    // The payslip itself shows the staff name and number; the document_number
    // in the verification response must not independently identify the staff member.
    const payslipNo = `PAY-${p.year}-${String(p.month).padStart(2, '0')}-${p.id.replace(/-/g, '').slice(-8).toUpperCase()}`;
    // Draft runs get a watermarked PDF but no issuance token — the verification
    // endpoint returns 'not_found' for any token that was never issued.
    const isDraftPayslip = p.run_status !== 'processed';

    let psQrPng = null;
    let sn = {}; // snapshot financial figures; populated for processed payslips
    if (!isDraftPayslip) {
      const { issuance: psIssuance, token: psToken } = await getOrCreateIssuance(pool, {
        schoolId: req.user.school_id,
        documentType: 'payslip',
        sourceId: p.id,
        documentNumber: payslipNo,
        issuedBy: req.user.id,
        snapshot: {
          staff_number: p.staff_number, month: p.month, year: p.year,
          basic_salary: p.basic_salary,
          housing_allowance: p.housing_allowance,
          transport_allowance: p.transport_allowance,
          responsibility_allowance: p.responsibility_allowance,
          gross_salary: p.gross_salary,
          napsa_employee: p.napsa_employee,
          paye_tax: p.paye_tax,
          net_salary: p.net_salary,
          position: p.position,
          department: p.department,
        },
      });
      sn = psIssuance.snapshot || {};
      const psVerifyUrl = `${(process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '')}/verify/${psToken}`;
      psQrPng = await QRCode.toBuffer(psVerifyUrl, { width: 120, margin: 1 });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="payslip-${p.staff_number}-${monthName}-${p.year}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    doc.pipe(res);

    const pageW    = doc.page.width;
    const marginX  = 50;
    const contentW = pageW - marginX * 2;
    const col2X    = marginX + contentW / 2;

    // ── Header ────────────────────────────────────────────────
    drawPageHeader(doc, {
      schoolName:    p.school_name,
      schoolAddress: p.school_address,
      docTitle:      isDraftPayslip ? 'DRAFT PAYSLIP' : 'PAYSLIP',
      docRef:        payslipNo,
      subtitle:      `${monthName} ${p.year} / Confidential`,
      logoW:         120,
    });

    // ── Employee details: 2 columns × 2 rows ─────────────────
    {
      let gy = doc.y;
      doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted)
        .text('EMPLOYEE', marginX, gy, { characterSpacing: 0.4, lineBreak: false });
      doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted)
        .text('STAFF NUMBER', col2X, gy, { characterSpacing: 0.4, lineBreak: false });
      doc.addContent('0 Tc');
      gy += 12;
      doc.font('Helvetica-Bold').fontSize(13).fillColor(BRAND.navy)
        .text(`${p.first_name} ${p.last_name}`, marginX, gy, { lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(13).fillColor(BRAND.navy)
        .text(p.staff_number || '—', col2X, gy, { lineBreak: false });
      gy += 24;
      doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted)
        .text('POSITION', marginX, gy, { characterSpacing: 0.4, lineBreak: false });
      doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted)
        .text('DEPARTMENT', col2X, gy, { characterSpacing: 0.4, lineBreak: false });
      doc.addContent('0 Tc');
      gy += 12;
      doc.font('Helvetica-Bold').fontSize(13).fillColor(BRAND.navy)
        .text(sn.position   ?? p.position   ?? '—', marginX, gy, { lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(13).fillColor(BRAND.navy)
        .text(sn.department ?? p.department ?? '—', col2X,   gy, { lineBreak: false });
      gy += 24;
      doc.y = gy + 12;
      doc.moveTo(marginX, doc.y).lineTo(pageW - marginX, doc.y)
        .lineWidth(0.5).strokeColor(BRAND.border).stroke();
      doc.y += 16;
    }

    // ── Net Pay box ───────────────────────────────────────────
    drawKeyFigureBox(doc, {
      label:       'Net Pay',
      amount:      sn.net_salary ?? p.net_salary,
      statusLabel: isDraftPayslip ? 'DRAFT' : `${monthName.toUpperCase()} ${p.year}`,
      statusColor: isDraftPayslip ? BRAND.amber : BRAND.blue,
      note:        isDraftPayslip ? 'Not yet approved — subject to change' : 'Currency: ZMW',
    });

    // ── Side-by-side Earnings | Deductions ───────────────────
    // Clean list style: no alternating row backgrounds; divider rule
    // separates items from the total row in each column.
    {
      const halfW  = (contentW - 16) / 2;
      const leftX  = marginX;
      const rightX = marginX + halfW + 16;
      const colTopY = doc.y;

      const housing        = parseFloat(sn.housing_allowance        ?? p.housing_allowance        ?? 0);
      const transport      = parseFloat(sn.transport_allowance      ?? p.transport_allowance      ?? 0);
      const responsibility = parseFloat(sn.responsibility_allowance ?? p.responsibility_allowance ?? 0);
      const basicSalary    = sn.basic_salary ?? p.basic_salary;
      const earningsItems = [{ label: 'Basic salary', value: fmt(basicSalary) }];
      if (housing > 0)        earningsItems.push({ label: 'Housing allowance',     value: fmt(housing) });
      if (transport > 0)      earningsItems.push({ label: 'Transport allowance',   value: fmt(transport) });
      if (responsibility > 0) earningsItems.push({ label: 'Responsibility allow.', value: fmt(responsibility) });

      const napsaEmployee = sn.napsa_employee ?? p.napsa_employee;
      const payeTax       = sn.paye_tax       ?? p.paye_tax;
      const totalDed = parseFloat(napsaEmployee || 0) + parseFloat(payeTax || 0);
      const deductionItems = [
        { label: 'NAPSA - employee', value: fmt(napsaEmployee) },
        { label: 'PAYE',             value: fmt(payeTax) },
      ];

      // Both columns must share the same divider/total Y so "Gross pay" and
      // "Total deductions" sit on the same baseline regardless of item count.
      const maxItems  = Math.max(earningsItems.length, deductionItems.length);
      const totalRowY = colTopY + 18 + maxItems * 22;  // heading + rows

      // Draws one column at a fixed totalRowY. Returns bottom Y.
      const drawCol = (x, w, heading, items, totalLabel, totalValue) => {
        let y = colTopY;
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(BRAND.blue)
          .text(heading, x, y, { characterSpacing: 0.3, lineBreak: false });
        doc.addContent('0 Tc');
        y += 18;
        items.forEach(item => {
          doc.font('Helvetica').fontSize(9.5).fillColor(BRAND.slate)
            .text(item.label, x, y, { width: w * 0.62, lineBreak: false, characterSpacing: 0 });
          doc.font('Helvetica').fontSize(9.5).fillColor(BRAND.navy)
            .text(item.value, x + w * 0.62, y, { width: w * 0.38, align: 'right', lineBreak: false, characterSpacing: 0 });
          y += 22;
        });
        // Draw divider and total at the shared totalRowY so both columns align
        doc.moveTo(x, totalRowY).lineTo(x + w, totalRowY).lineWidth(0.4).strokeColor(BRAND.border).stroke();
        const tY = totalRowY + 6;
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BRAND.navy)
          .text(totalLabel, x, tY, { width: w * 0.62, lineBreak: false, characterSpacing: 0 });
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(BRAND.navy)
          .text(totalValue, x + w * 0.62, tY, { width: w * 0.38, align: 'right', lineBreak: false, characterSpacing: 0 });
        return tY + 22;
      };

      // Draw left column, reset cursor to colTopY, draw right column
      const savedY = doc.y;
      const afterL = drawCol(leftX,  halfW, 'EARNINGS',   earningsItems,   'Gross pay',        fmt(sn.gross_salary ?? p.gross_salary));
      doc.y = savedY;
      const afterR = drawCol(rightX, halfW, 'DEDUCTIONS', deductionItems, 'Total deductions', fmt(totalDed));
      doc.y = Math.max(afterL, afterR) + 12;
    }

    doc.moveTo(marginX, doc.y).lineTo(pageW - marginX, doc.y)
      .lineWidth(0.5).strokeColor(BRAND.border).stroke();
    doc.y += 14;

    // ── Payment Details — only when bank is recorded ──────────
    if (p.bank_name) {
      const maskedAcct = p.bank_account ? `****${String(p.bank_account).slice(-4)}` : '—';
      doc.font('Helvetica-Bold').fontSize(8).fillColor(BRAND.blue)
        .text('PAYMENT DETAILS', marginX, doc.y, { characterSpacing: 0.5, lineBreak: false });
      doc.y += 14;
      doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted)
        .text('PAYMENT METHOD', marginX, doc.y, { characterSpacing: 0.4, lineBreak: false });
      doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted)
        .text('ACCOUNT', col2X, doc.y, { characterSpacing: 0.4, lineBreak: false });
      doc.addContent('0 Tc');
      doc.y += 12;
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(BRAND.navy)
        .text('Bank transfer', marginX, doc.y, { lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(BRAND.navy)
        .text(`${p.bank_name} / ${maskedAcct}`, col2X, doc.y, { lineBreak: false });
      doc.y += 22;
      doc.moveTo(marginX, doc.y).lineTo(pageW - marginX, doc.y)
        .lineWidth(0.5).strokeColor(BRAND.border).stroke();
      doc.y += 14;
    }

    // ── Year-to-date ──────────────────────────────────────────
    {
      const ytdY    = doc.y;
      const ytdColW = contentW / 4;
      const ytdLblY = ytdY + 16;
      const ytdValY = ytdY + 29;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(BRAND.blue)
        .text(`YEAR TO DATE  /  THROUGH ${monthName.toUpperCase()} ${p.year}`,
          marginX, ytdY, { characterSpacing: 0.4, lineBreak: false });
      const ytdCols = [['GROSS PAY', ytd.gross], ['NAPSA', ytd.napsa], ['PAYE', ytd.paye], ['NET PAY', ytd.net]];
      // Draw all labels first (tracked), then reset Tc, then draw all values
      ytdCols.forEach(([lbl,, ], i) => {
        const x = marginX + ytdColW * i;
        doc.font('Helvetica').fontSize(7.5).fillColor(BRAND.muted)
          .text(lbl, x, ytdLblY, { width: ytdColW - 8, lineBreak: false, characterSpacing: 0.4 });
      });
      doc.addContent('0 Tc');
      ytdCols.forEach(([, val], i) => {
        const x = marginX + ytdColW * i;
        doc.font('Helvetica-Bold').fontSize(11).fillColor(BRAND.navy)
          .text(`K ${fmt(val)}`, x, ytdValY, { width: ytdColW - 8, lineBreak: false });
      });
      doc.y = ytdValY + 26;
    }

    // ── Verification QR — processed runs only ─────────────────
    if (!isDraftPayslip && psQrPng) drawVerificationBlock(doc, psQrPng, false);

    // ── Footer ────────────────────────────────────────────────
    drawFooter(doc, {
      schoolName: p.school_name,
      docLabel:   isDraftPayslip ? 'DRAFT PAYSLIP' : 'CONFIDENTIAL PAYSLIP',
      tagLine:    `System-generated payslip — no signature required · Generated ${fmtDate(new Date())}`,
    });

    doc.end();
  } catch (err) {
    if (err.code === 'ISSUANCE_NOT_ACTIVE') {
      return res.status(410).json({ error: `Payslip has been ${err.issuanceStatus} and cannot be downloaded.` });
    }
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/payroll/:id/approve
router.put('/:id/approve', async (req, res) => {
  try {
    const result = await pool.query(`
      UPDATE payroll_runs SET status='processed', processed_by=$1, processed_at=NOW()
      WHERE id=$2 AND school_id=$3 RETURNING *
    `, [req.user.id, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Payroll run not found' });
    logAudit(req, {
      action: 'approve', entityType: 'payroll_run', entityId: req.params.id,
      entityLabel: `${result.rows[0].month}/${result.rows[0].year}`,
      after: result.rows[0],
    });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/payroll/items/:id/revoke — revoke the QR issuance for a processed payslip
// The verification endpoint will return { status: 'revoked' } for any QR on this payslip.
router.post('/items/:id/revoke', authorize('admin', 'super_admin', 'finance'), async (req, res) => {
  try {
    const itemCheck = await pool.query(`
      SELECT pi.id FROM payroll_items pi
      JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
      WHERE pi.id = $1 AND pr.school_id = $2
    `, [req.params.id, req.user.school_id]);
    if (!itemCheck.rows[0]) return res.status(404).json({ error: 'Payroll item not found' });

    const result = await pool.query(
      `UPDATE document_issuances SET status = 'revoked'
       WHERE document_type = 'payslip' AND source_id = $1 AND status = 'active'
       RETURNING id`,
      [req.params.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'No active issuance found for this payslip' });

    logAudit(req, { action: 'revoke', entityType: 'payslip_issuance', entityId: req.params.id });
    res.json({ ok: true, revoked: result.rowCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
