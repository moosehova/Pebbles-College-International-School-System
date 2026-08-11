const router = require('express').Router();
const path = require('path');
const PDFDocument = require('pdfkit');
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate, authorize('admin','super_admin'));

const LOGO_PATH = path.join(__dirname, '..', 'assets', 'logo.png');
const BRAND = { navy: '#0F172A', blue: '#1C4ED8', blueLight: '#EFF6FF', slate: '#475569', muted: '#94A3B8', border: '#E2E8F0', green: '#059669', red: '#DC2626' };

// Statutory rates (NAPSA ceiling, PAYE bands) live in payroll_statutory_config
// so they can be corrected as ZRA updates them without a code deploy — see
// GET/PUT /api/payroll/statutory-config. These are only a last-resort
// fallback if a school somehow has no config row for the requested year.
const FALLBACK_CONFIG = {
  napsa_rate: 0.05,
  napsa_ceiling: 1861.80,
  paye_bands: [{ upTo: 5100, rate: 0 }, { upTo: 7100, rate: 0.20 }, { upTo: 9200, rate: 0.30 }, { upTo: null, rate: 0.37 }],
};

async function getStatutoryConfig(schoolId, year) {
  const result = await pool.query(`
    SELECT * FROM payroll_statutory_config WHERE school_id = $1 AND year <= $2
    ORDER BY year DESC LIMIT 1
  `, [schoolId, year]);
  return result.rows[0] || FALLBACK_CONFIG;
}

const calculatePAYE = (taxableIncome, bands) => {
  let tax = 0;
  let lastCap = 0;
  for (const band of bands) {
    const cap = band.upTo === null ? Infinity : parseFloat(band.upTo);
    if (taxableIncome <= lastCap) break;
    const taxableInBand = Math.min(taxableIncome, cap) - lastCap;
    if (taxableInBand > 0) tax += taxableInBand * parseFloat(band.rate);
    lastCap = cap;
  }
  return tax;
};

const calculateNAPSA = (gross, config) => {
  const contribution = gross * parseFloat(config.napsa_rate);
  return Math.min(contribution, parseFloat(config.napsa_ceiling));
};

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
      const extra = parseFloat(allowances[staff.id] || 0);
      const gross = basic + extra;
      const napsa_employee = calculateNAPSA(gross, statutoryConfig);
      const napsa_employer = calculateNAPSA(gross, statutoryConfig);
      const paye = calculatePAYE(gross - napsa_employee, statutoryConfig.paye_bands);
      const net = gross - napsa_employee - paye;

      const itemRes = await client.query(`
        INSERT INTO payroll_items
          (payroll_run_id, staff_id, basic_salary, allowances, gross_salary,
           napsa_employee, napsa_employer, paye_tax, net_salary)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *
      `, [run.id, staff.id, basic, extra, gross, napsa_employee, napsa_employer, paye, net]);
      items.push(itemRes.rows[0]);
    }

    await client.query('COMMIT');
    res.json({ run, items, summary: {
      staff_count: items.length,
      total_gross: items.reduce((s,i)=>s+parseFloat(i.gross_salary),0).toFixed(2),
      total_napsa: items.reduce((s,i)=>s+parseFloat(i.napsa_employee),0).toFixed(2),
      total_paye: items.reduce((s,i)=>s+parseFloat(i.paye_tax),0).toFixed(2),
      total_net: items.reduce((s,i)=>s+parseFloat(i.net_salary),0).toFixed(2),
    }});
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
             sc.name as school_name, sc.address as school_address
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

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="payslip-${p.staff_number}-${monthName}-${p.year}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    doc.pipe(res);

    const pageW = doc.page.width;
    const marginX = 50;
    const contentW = pageW - marginX * 2;

    // ── Header banner ──────────────────────────────────
    const bannerH = 100;
    doc.rect(0, 0, pageW, bannerH).fill(BRAND.navy);
    doc.circle(marginX + 24, bannerH / 2, 24).fill('#FFFFFF');
    try { doc.image(LOGO_PATH, marginX + 4, bannerH / 2 - 20, { width: 40, height: 40 }); } catch { /* logo optional */ }

    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(16).text(p.school_name, marginX + 60, 24, { width: contentW - 60 });
    if (p.school_address) doc.font('Helvetica').fontSize(9).fillColor('#FFFFFF', 0.7).text(p.school_address, marginX + 60, 44, { width: contentW - 60 });
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#93C5FD').text(`PAYSLIP — ${monthName.toUpperCase()} ${p.year}`, marginX + 60, 62);

    doc.y = bannerH + 24;

    // ── Employee details box ────────────────────────────
    const infoY = doc.y;
    const infoH = 90;
    doc.roundedRect(marginX, infoY, contentW, infoH, 8).fillAndStroke(BRAND.blueLight, BRAND.border);

    const field = (label, value, x, y, w) => {
      doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted).text(label.toUpperCase(), x, y, { width: w, characterSpacing: 0.4 });
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(BRAND.navy).text(value || '—', x, y + 12, { width: w });
    };
    const col1 = marginX + 16, col2 = marginX + contentW / 2 + 8;
    field('Employee Name', `${p.first_name} ${p.last_name}`, col1, infoY + 12, contentW / 2 - 24);
    field('Staff Number', p.staff_number, col2, infoY + 12, contentW / 2 - 24);
    field('NRC Number', p.nrc_number, col1, infoY + 40, contentW / 2 - 24);
    field('Position', p.position, col2, infoY + 40, contentW / 2 - 24);
    field('Department', p.department, col1, infoY + 68, contentW / 2 - 24);
    field('Bank / Account', p.bank_name ? `${p.bank_name} — ${p.bank_account || 'N/A'}` : '—', col2, infoY + 68, contentW / 2 - 24);

    doc.y = infoY + infoH + 24;

    // ── Earnings & Deductions table ──────────────────────
    const colLabelW = 260, colAmountW = 120;
    const tableY = doc.y;
    const rowH = 22;

    const sectionHeader = (title, y) => {
      doc.rect(marginX, y, contentW, rowH).fill(BRAND.navy);
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF').text(title, marginX + 12, y + 6, { width: colLabelW });
      doc.text('AMOUNT (ZMW)', marginX + contentW - colAmountW - 12, y + 6, { width: colAmountW, align: 'right' });
      return y + rowH;
    };
    const lineRow = (label, amount, y, opts = {}) => {
      if (opts.shade) doc.rect(marginX, y, contentW, rowH).fill('#F8FAFC');
      doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor(opts.color || BRAND.navy);
      doc.text(label, marginX + 12, y + 6, { width: colLabelW });
      doc.text(amount, marginX + contentW - colAmountW - 12, y + 6, { width: colAmountW, align: 'right' });
      return y + rowH;
    };

    let y = tableY;
    y = sectionHeader('EARNINGS', y);
    y = lineRow('Basic Salary', fmt(p.basic_salary), y);
    y = lineRow('Allowances', fmt(p.allowances), y, { shade: true });
    y = lineRow('Gross Pay', fmt(p.gross_salary), y, { bold: true });
    doc.moveTo(marginX, y).lineTo(marginX + contentW, y).strokeColor(BRAND.border).stroke();
    y += 14;

    y = sectionHeader('DEDUCTIONS', y);
    y = lineRow('NAPSA (Employee — 5%)', `- ${fmt(p.napsa_employee)}`, y, { color: BRAND.red });
    y = lineRow('PAYE (Income Tax)', `- ${fmt(p.paye_tax)}`, y, { color: BRAND.red, shade: true });
    y = lineRow('Total Deductions', `- ${fmt(parseFloat(p.napsa_employee) + parseFloat(p.paye_tax))}`, y, { bold: true, color: BRAND.red });
    doc.y = y + 20;

    // ── Net pay summary ──────────────────────────────────
    const summaryH = 54;
    const sy = doc.y;
    doc.roundedRect(marginX, sy, contentW, summaryH, 8).fill(BRAND.navy);
    doc.font('Helvetica').fontSize(9).fillColor('#FFFFFF', 0.6).text('NET PAY (TAKE HOME)', marginX + 20, sy + 12);
    doc.font('Helvetica-Bold').fontSize(22).fillColor('#FFFFFF').text(`K ${fmt(p.net_salary)}`, marginX + 20, sy + 24);
    doc.font('Helvetica').fontSize(8).fillColor('#FFFFFF', 0.6).text('NAPSA is remitted to the National Pension Scheme Authority; PAYE to the Zambia Revenue Authority.', marginX + 20, sy + summaryH - 16, { width: contentW - 40 });
    doc.y = sy + summaryH + 20;

    // ── Year-to-date summary strip ───────────────────────
    const ytdY = doc.y;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(BRAND.navy).text(`YEAR-TO-DATE (${p.year}, JAN–${monthName.slice(0,3).toUpperCase()})`, marginX, ytdY);
    const ytdRowY = ytdY + 16;
    const ytdColW = contentW / 4;
    const ytdField = (label, value, i) => {
      const x = marginX + ytdColW * i;
      doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted).text(label, x, ytdRowY, { width: ytdColW - 8 });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(BRAND.navy).text(`K ${fmt(value)}`, x, ytdRowY + 12, { width: ytdColW - 8 });
    };
    ytdField('Gross Pay', ytd.gross, 0);
    ytdField('NAPSA', ytd.napsa, 1);
    ytdField('PAYE', ytd.paye, 2);
    ytdField('Net Pay', ytd.net, 3);
    doc.y = ytdRowY + 36;

    // ── Footer ──────────────────────────────────────────
    const footerY = doc.page.height - 50;
    doc.moveTo(marginX, footerY).lineTo(marginX + contentW, footerY).strokeColor(BRAND.border).stroke();
    doc.font('Helvetica').fontSize(8).fillColor(BRAND.muted)
      .text(`Generated on ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} · System-generated payslip — no signature required`, marginX, footerY + 10, { width: contentW, align: 'center' });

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
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
