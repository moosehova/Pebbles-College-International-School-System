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

    // Create run
    const runRes = await client.query(`
      INSERT INTO payroll_runs (school_id, month, year, status, processed_by)
      VALUES ($1,$2,$3,'draft',$4)
      ON CONFLICT (school_id, month, year) DO UPDATE SET status='draft'
      RETURNING *
    `, [req.user.school_id, month, year, req.user.id]);

    const run = runRes.rows[0];
    const statutoryConfig = await getStatutoryConfig(req.user.school_id, year);

    // Delete existing draft items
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

    const payslipNo = `PAY-${p.year}-${String(p.month).padStart(2, '0')}-${p.staff_number}`;
    // Draft runs get a watermarked PDF but no issuance token — the verification
    // endpoint returns 'not_found' for any token that was never issued.
    const isDraftPayslip = p.run_status !== 'processed';

    let psQrPng = null;
    if (!isDraftPayslip) {
      const { token: psToken } = await getOrCreateIssuance(pool, {
        schoolId: req.user.school_id,
        documentType: 'payslip',
        sourceId: p.id,
        documentNumber: payslipNo,
        issuedBy: req.user.id,
        snapshot: { staff_number: p.staff_number, month: p.month, year: p.year },
      });
      const psVerifyUrl = `${(process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '')}/verify/${psToken}`;
      psQrPng = await QRCode.toBuffer(psVerifyUrl, { width: 120, margin: 1 });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="payslip-${p.staff_number}-${monthName}-${p.year}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    doc.pipe(res);

    const pageW = doc.page.width;
    const marginX = 50;
    const contentW = pageW - marginX * 2;

    // Header
    drawPageHeader(doc, {
      schoolName: p.school_name,
      schoolAddress: p.school_address,
      docTitle: 'PAYSLIP',
      docRef: payslipNo,
      subtitle: `${monthName.toUpperCase()} ${p.year}`,
      isDraft: isDraftPayslip,
    });

    // CONFIDENTIAL watermark — subtle, low-opacity
    doc.save();
    doc.opacity(0.05).font('Helvetica-Bold').fontSize(72).fillColor(BRAND.navy)
      .text('CONFIDENTIAL', marginX, doc.page.height / 2 - 60, { width: contentW, align: 'center', rotate: -30, origin: [pageW / 2, doc.page.height / 2] });
    doc.restore();

    // Employee details — two-column
    const psMetaY = doc.y;
    const halfW = contentW / 2 - 12;
    drawLabelValue(doc, 'Employee Name', `${p.first_name} ${p.last_name}`, marginX, psMetaY, halfW);
    drawLabelValue(doc, 'Staff Number', p.staff_number, marginX + contentW / 2, psMetaY, halfW);
    const psRow2Y = psMetaY + 34;
    drawLabelValue(doc, 'NRC Number', p.nrc_number || '—', marginX, psRow2Y, halfW);
    drawLabelValue(doc, 'Position', p.position || '—', marginX + contentW / 2, psRow2Y, halfW);
    const psRow3Y = psRow2Y + 34;
    drawLabelValue(doc, 'Department', p.department || '—', marginX, psRow3Y, halfW);
    const maskedAccount = p.bank_account ? `****${String(p.bank_account).slice(-4)}` : '—';
    drawLabelValue(doc, 'Bank / Account', p.bank_name ? `${p.bank_name} — ${maskedAccount}` : '—', marginX + contentW / 2, psRow3Y, halfW);
    doc.y = psRow3Y + 40;

    // Net pay box
    drawKeyFigureBox(doc, {
      label: 'Net Pay (Take Home)',
      amount: p.net_salary,
      note: 'NAPSA → NAPSA Authority   ·   PAYE → ZRA',
    });

    // Side-by-side Earnings / Deductions
    const tableStartY = doc.y;
    const halfTableW = contentW / 2 - 6;

    // ─ EARNINGS column (left half) ─
    const earningsRows = [
      { label: 'Basic Salary', value: fmt(p.basic_salary) },
    ];
    const housing      = parseFloat(p.housing_allowance || 0);
    const transport    = parseFloat(p.transport_allowance || 0);
    const responsibility = parseFloat(p.responsibility_allowance || 0);
    const totalAllowances = parseFloat(p.allowances || 0);
    if (housing > 0)      earningsRows.push({ label: 'Housing Allowance', value: fmt(housing) });
    if (transport > 0)    earningsRows.push({ label: 'Transport Allowance', value: fmt(transport) });
    if (responsibility > 0) earningsRows.push({ label: 'Responsibility Allow.', value: fmt(responsibility) });
    if (totalAllowances > 0) earningsRows.push({ label: 'Total Allowances', value: fmt(totalAllowances) });
    earningsRows.push({ label: 'Gross Pay', value: fmt(p.gross_salary), bold: true });

    drawTable(doc, {
      yStart: tableStartY,
      columns: [
        { label: 'EARNINGS', key: 'label', width: 0.6 },
        { label: 'ZMW', key: 'value', width: 0.4, align: 'right', bold: false },
      ],
      rows: earningsRows.map(r => ({ ...r, value: r.value })),
    });
    const afterEarningsY = doc.y;

    // ─ DEDUCTIONS column (right half) ─
    const deductionsRows = [
      { label: 'NAPSA (Employee 5%)', value: `- ${fmt(p.napsa_employee)}` },
      { label: 'PAYE (Income Tax)', value: `- ${fmt(p.paye_tax)}` },
      { label: 'Total Deductions', value: `- ${fmt(parseFloat(p.napsa_employee) + parseFloat(p.paye_tax))}`, bold: true },
    ];

    // Reposition to draw deductions table beside earnings, same start Y
    // (drawTable already advanced doc.y; we reset and offset)
    // Since both tables share the same vertical start but different X positions,
    // we need a single-column approach in the right half.
    // Draw earnings and deductions as separate columns using manual positioning.
    const deducX = marginX + contentW / 2 + 6;
    const deducW = halfTableW;
    let dy = tableStartY;

    // Deductions header
    doc.rect(deducX, dy, deducW, 22).fill(BRAND.blueLight);
    doc.moveTo(deducX, dy).lineTo(deducX + deducW, dy).lineWidth(0.5).strokeColor(BRAND.blue).stroke();
    doc.moveTo(deducX, dy + 22).lineTo(deducX + deducW, dy + 22).lineWidth(0.5).strokeColor(BRAND.blue).stroke();
    doc.font('Helvetica-Bold').fontSize(8).fillColor(BRAND.blue)
      .text('DEDUCTIONS', deducX + 8, dy + 7, { width: deducW * 0.6, characterSpacing: 0.4, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(8).fillColor(BRAND.blue)
      .text('ZMW', deducX + deducW * 0.6, dy + 7, { width: deducW * 0.4 - 8, align: 'right', lineBreak: false });
    dy += 22;

    deductionsRows.forEach((row, idx) => {
      const rowH = 28;
      const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
      doc.rect(deducX, dy, deducW, rowH).fill(bg);
      doc.moveTo(deducX, dy + rowH).lineTo(deducX + deducW, dy + rowH).lineWidth(0.3).strokeColor(BRAND.border).stroke();
      doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor(BRAND.red)
        .text(row.label, deducX + 8, dy + 9, { width: deducW * 0.6 - 8, lineBreak: false });
      doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor(BRAND.red)
        .text(row.value, deducX + deducW * 0.6, dy + 9, { width: deducW * 0.4 - 8, align: 'right', lineBreak: false });
      dy += rowH;
    });

    doc.y = Math.max(afterEarningsY, dy) + 16;

    // Year-to-date strip
    const ytdY = doc.y;
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(BRAND.blue)
      .text(`YEAR-TO-DATE  (${p.year}, JAN – ${monthName.slice(0, 3).toUpperCase()})`, marginX, ytdY, { characterSpacing: 0.3 });
    const ytdRowY = ytdY + 16;
    const ytdColW = contentW / 4;
    [[`Gross Pay`, ytd.gross], [`NAPSA`, ytd.napsa], [`PAYE`, ytd.paye], [`Net Pay`, ytd.net]].forEach(([lbl, val], i) => {
      const x = marginX + ytdColW * i;
      doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted).text(lbl, x, ytdRowY, { width: ytdColW - 8 });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(BRAND.navy).text(`K ${fmt(val)}`, x, ytdRowY + 12, { width: ytdColW - 8 });
    });
    doc.y = ytdRowY + 36;

    // Verification QR — only on processed (approved) payslips
    if (!isDraftPayslip && psQrPng) drawVerificationBlock(doc, psQrPng, false);

    // Footer
    drawFooter(doc, {
      schoolName: p.school_name,
      docLabel: payslipNo,
      tagLine: `Generated ${fmtDate(new Date())} · System-generated payslip — no signature required`,
    });

    doc.end();
  } catch (err) {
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

module.exports = router;
