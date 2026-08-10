const router = require('express').Router();
const PDFDocument = require('pdfkit');
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate, authorize('admin','super_admin'));

// Zambia PAYE tax bands (ZMW per month, 2024)
const calculatePAYE = (gross) => {
  if (gross <= 4800) return 0;
  if (gross <= 9200) return (gross - 4800) * 0.20;
  if (gross <= 13700) return 880 + (gross - 9200) * 0.30;
  return 880 + 1350 + (gross - 13700) * 0.375;
};

// NAPSA = 5% employee + 5% employer, capped at contribution ceiling
const NAPSA_RATE = 0.05;
const NAPSA_CEILING = 1221.80; // ZMW monthly ceiling

const calculateNAPSA = (gross) => {
  const contribution = gross * NAPSA_RATE;
  return Math.min(contribution, NAPSA_CEILING);
};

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
      const napsa_employee = calculateNAPSA(gross);
      const napsa_employer = calculateNAPSA(gross);
      const paye = calculatePAYE(gross - napsa_employee);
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
             s.bank_name, s.bank_account, sc.name as school_name, sc.address as school_address
      FROM payroll_items pi
      JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
      JOIN staff s ON s.id = pi.staff_id
      JOIN schools sc ON sc.id = pr.school_id
      WHERE pi.id = $1 AND pr.school_id = $2
    `, [req.params.id, req.user.school_id]);
    const p = result.rows[0];
    if (!p) return res.status(404).json({ error: 'Payslip not found' });

    const monthName = new Date(p.year, p.month - 1, 1).toLocaleString('en-US', { month: 'long' });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="payslip-${p.staff_number}-${monthName}-${p.year}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    doc.pipe(res);

    doc.fontSize(18).font('Helvetica-Bold').text(p.school_name, { align: 'center' });
    doc.fontSize(10).font('Helvetica').fillColor('#64748B').text(p.school_address || '', { align: 'center' });
    doc.moveDown(1.5);
    doc.fillColor('#0F172A').fontSize(14).font('Helvetica-Bold').text(`Payslip — ${monthName} ${p.year}`, { align: 'center' });
    doc.moveDown(1.5);

    const row = (label, value) => {
      doc.font('Helvetica').fontSize(11).fillColor('#475569').text(label, { continued: true, width: 200 });
      doc.font('Helvetica-Bold').fillColor('#0F172A').text(value || '—');
    };

    row('Employee:', `${p.first_name} ${p.last_name} (${p.staff_number})`);
    row('Position:', p.position);
    row('Department:', p.department || '—');
    row('Bank:', p.bank_name ? `${p.bank_name} — ${p.bank_account || ''}` : '—');
    doc.moveDown(1);

    doc.font('Helvetica-Bold').fontSize(12).fillColor('#0F172A').text('Earnings & Deductions');
    doc.moveDown(0.5);
    row('Basic Salary:', `K ${parseFloat(p.basic_salary).toLocaleString()}`);
    row('Allowances:', `K ${parseFloat(p.allowances || 0).toLocaleString()}`);
    row('Gross Salary:', `K ${parseFloat(p.gross_salary).toLocaleString()}`);
    row('NAPSA (Employee):', `- K ${parseFloat(p.napsa_employee).toLocaleString()}`);
    row('PAYE Tax:', `- K ${parseFloat(p.paye_tax).toLocaleString()}`);
    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#1C4ED8').text(`Net Salary: K ${parseFloat(p.net_salary).toLocaleString()}`);
    doc.moveDown(2);
    doc.font('Helvetica').fontSize(9).fillColor('#94A3B8').text('This is a system-generated payslip.', { align: 'center' });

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
