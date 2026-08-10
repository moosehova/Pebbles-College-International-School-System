const router = require('express').Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');

router.use(authenticate);
router.use(authorize('admin', 'super_admin'));

// ═══════════════════ EXPENSES ═══════════════════

router.get('/expense-categories', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM expense_categories WHERE school_id = $1 ORDER BY name', [req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/expense-categories', async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) return res.status(400).json({ error: 'name is required' });
    const result = await pool.query('INSERT INTO expense_categories (school_id, name) VALUES ($1,$2) RETURNING *', [req.user.school_id, name]);
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

const uploadDir = path.join(__dirname, '..', '..', 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
const receiptStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
});
const RECEIPT_ALLOWED = ['.pdf', '.jpg', '.jpeg', '.png'];
const uploadReceipt = multer({
  storage: receiptStorage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!RECEIPT_ALLOWED.includes(ext)) return cb(new Error('Only PDF or image files are allowed'));
    cb(null, true);
  },
});

router.post('/expenses/upload-receipt', (req, res) => {
  uploadReceipt.single('receipt')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    res.status(201).json({ url: `/uploads/${req.file.filename}` });
  });
});

router.get('/expenses', async (req, res) => {
  try {
    const { start, end, category_id } = req.query;
    let query = `
      SELECT e.*, ec.name as category_name
      FROM expenses e LEFT JOIN expense_categories ec ON ec.id = e.category_id
      WHERE e.school_id = $1
        AND ($2::date IS NULL OR e.expense_date >= $2)
        AND ($3::date IS NULL OR e.expense_date <= $3)
        AND ($4::uuid IS NULL OR e.category_id = $4)
      ORDER BY e.expense_date DESC
    `;
    const result = await pool.query(query, [req.user.school_id, start || null, end || null, category_id || null]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/expenses', async (req, res) => {
  try {
    const { category_id, description, amount, expense_date, payment_method, receipt_url } = req.body;
    if (!description || !amount) return res.status(400).json({ error: 'description and amount are required' });
    const result = await pool.query(`
      INSERT INTO expenses (school_id, category_id, description, amount, expense_date, payment_method, receipt_url, recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
    `, [req.user.school_id, category_id || null, description, amount, expense_date || new Date(), payment_method || null, receipt_url || null, req.user.id]);
    res.status(201).json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.delete('/expenses/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM expenses WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    res.json({ message: 'Expense removed' });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ═══════════════ CHART OF ACCOUNTS & GENERAL LEDGER ═══════════════

const DEFAULT_ACCOUNTS = [
  ['1000', 'Cash', 'asset'], ['1010', 'Bank Account', 'asset'], ['1100', 'Fees Receivable', 'asset'],
  ['2000', 'Accounts Payable', 'liability'], ['2100', 'NAPSA Payable', 'liability'], ['2200', 'PAYE Payable', 'liability'],
  ['3000', "Owner's Equity", 'equity'],
  ['4000', 'Tuition Income', 'income'], ['4100', 'Other Fee Income', 'income'], ['4200', 'Transport Income', 'income'],
  ['5000', 'Salaries & Wages', 'expense'], ['5100', 'Utilities', 'expense'], ['5200', 'Supplies & Materials', 'expense'],
  ['5300', 'Maintenance & Repairs', 'expense'], ['5400', 'Transport & Fuel', 'expense'], ['5900', 'Other Expenses', 'expense'],
];

router.get('/accounts', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM accounts WHERE school_id = $1 ORDER BY code', [req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/accounts', async (req, res) => {
  try {
    const { code, name, account_type } = req.body;
    if (!code || !name || !account_type) return res.status(400).json({ error: 'code, name and account_type are required' });
    const result = await pool.query(
      'INSERT INTO accounts (school_id, code, name, account_type) VALUES ($1,$2,$3,$4) RETURNING *',
      [req.user.school_id, code, name, account_type]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'An account with that code already exists' });
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/accounts/seed-defaults', async (req, res) => {
  try {
    const existing = await pool.query('SELECT code FROM accounts WHERE school_id = $1', [req.user.school_id]);
    const existingCodes = new Set(existing.rows.map(r => r.code));
    const toInsert = DEFAULT_ACCOUNTS.filter(([code]) => !existingCodes.has(code));
    for (const [code, name, account_type] of toInsert) {
      await pool.query('INSERT INTO accounts (school_id, code, name, account_type) VALUES ($1,$2,$3,$4)', [req.user.school_id, code, name, account_type]);
    }
    res.json({ inserted: toInsert.length });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/accounts/:id/ledger', async (req, res) => {
  try {
    const accountRes = await pool.query('SELECT * FROM accounts WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    if (!accountRes.rows[0]) return res.status(404).json({ error: 'Account not found' });

    const lines = await pool.query(`
      SELECT jl.*, je.entry_date, je.reference, je.description as entry_description
      FROM journal_lines jl
      JOIN journal_entries je ON je.id = jl.journal_entry_id
      WHERE jl.account_id = $1
      ORDER BY je.entry_date, je.created_at
    `, [req.params.id]);

    let balance = 0;
    const normalDebit = ['asset', 'expense'].includes(accountRes.rows[0].account_type);
    const rows = lines.rows.map(l => {
      const delta = normalDebit ? parseFloat(l.debit) - parseFloat(l.credit) : parseFloat(l.credit) - parseFloat(l.debit);
      balance += delta;
      return { ...l, running_balance: balance };
    });

    res.json({ account: accountRes.rows[0], lines: rows, balance });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ═══════════════════ JOURNAL ENTRIES ═══════════════════

router.get('/journal-entries', async (req, res) => {
  try {
    const { start, end } = req.query;
    const entries = await pool.query(`
      SELECT je.*, u.email as created_by_email,
        (SELECT COALESCE(SUM(debit),0) FROM journal_lines WHERE journal_entry_id = je.id) as total
      FROM journal_entries je
      LEFT JOIN users u ON u.id = je.created_by
      WHERE je.school_id = $1
        AND ($2::date IS NULL OR je.entry_date >= $2)
        AND ($3::date IS NULL OR je.entry_date <= $3)
      ORDER BY je.entry_date DESC, je.created_at DESC
    `, [req.user.school_id, start || null, end || null]);
    res.json(entries.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/journal-entries/:id', async (req, res) => {
  try {
    const entry = await pool.query('SELECT * FROM journal_entries WHERE id = $1 AND school_id = $2', [req.params.id, req.user.school_id]);
    if (!entry.rows[0]) return res.status(404).json({ error: 'Entry not found' });
    const lines = await pool.query(`
      SELECT jl.*, a.code, a.name as account_name FROM journal_lines jl
      JOIN accounts a ON a.id = jl.account_id WHERE jl.journal_entry_id = $1
    `, [req.params.id]);
    res.json({ ...entry.rows[0], lines: lines.rows });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/journal-entries', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { entry_date, reference, description, lines } = req.body;
    if (!description || !Array.isArray(lines) || lines.length < 2) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'description and at least two journal lines are required' });
    }

    const totalDebit = lines.reduce((s, l) => s + (parseFloat(l.debit) || 0), 0);
    const totalCredit = lines.reduce((s, l) => s + (parseFloat(l.credit) || 0), 0);
    if (totalDebit <= 0 || Math.abs(totalDebit - totalCredit) > 0.01) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Entry is not balanced — debits (K${totalDebit.toFixed(2)}) must equal credits (K${totalCredit.toFixed(2)})` });
    }

    const entryRes = await client.query(`
      INSERT INTO journal_entries (school_id, entry_date, reference, description, created_by)
      VALUES ($1,$2,$3,$4,$5) RETURNING *
    `, [req.user.school_id, entry_date || new Date(), reference || null, description, req.user.id]);

    for (const line of lines) {
      if ((parseFloat(line.debit) || 0) === 0 && (parseFloat(line.credit) || 0) === 0) continue;
      await client.query(`
        INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, description)
        VALUES ($1,$2,$3,$4,$5)
      `, [entryRes.rows[0].id, line.account_id, parseFloat(line.debit) || 0, parseFloat(line.credit) || 0, line.description || null]);
    }

    await client.query('COMMIT');
    res.status(201).json(entryRes.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

router.get('/trial-balance', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT a.id, a.code, a.name, a.account_type,
             COALESCE(SUM(jl.debit),0) as total_debit,
             COALESCE(SUM(jl.credit),0) as total_credit
      FROM accounts a
      LEFT JOIN journal_lines jl ON jl.account_id = a.id
      WHERE a.school_id = $1
      GROUP BY a.id, a.code, a.name, a.account_type
      ORDER BY a.code
    `, [req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ═══════════════════ INCOME & EXPENDITURE ═══════════════════

router.get('/income-expenditure', async (req, res) => {
  try {
    const { start, end } = req.query;
    const startDate = start || '1900-01-01';
    const endDate = end || '2999-12-31';

    const [feeIncome, expensesByCategory, payrollCost] = await Promise.all([
      pool.query(`
        SELECT fi.fee_type, COALESCE(SUM(fp.amount),0) as total
        FROM fee_payments fp
        JOIN fee_invoices fi ON fi.id = fp.invoice_id
        JOIN students s ON s.id = fp.student_id
        WHERE s.school_id = $1 AND fp.payment_date::date BETWEEN $2 AND $3
        GROUP BY fi.fee_type ORDER BY total DESC
      `, [req.user.school_id, startDate, endDate]),
      pool.query(`
        SELECT COALESCE(ec.name, 'Uncategorized') as category, SUM(e.amount) as total
        FROM expenses e LEFT JOIN expense_categories ec ON ec.id = e.category_id
        WHERE e.school_id = $1 AND e.expense_date BETWEEN $2 AND $3
        GROUP BY ec.name ORDER BY total DESC
      `, [req.user.school_id, startDate, endDate]),
      pool.query(`
        SELECT COALESCE(SUM(pi.net_salary),0) as total
        FROM payroll_items pi JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
        WHERE pr.school_id = $1 AND make_date(pr.year, pr.month, 1) BETWEEN $2 AND $3
      `, [req.user.school_id, startDate, endDate]),
    ]);

    const totalIncome = feeIncome.rows.reduce((s, r) => s + parseFloat(r.total), 0);
    const totalExpenses = expensesByCategory.rows.reduce((s, r) => s + parseFloat(r.total), 0);
    const totalPayroll = parseFloat(payrollCost.rows[0].total);

    res.json({
      period: { start: startDate, end: endDate },
      income: { by_type: feeIncome.rows, total: totalIncome },
      expenditure: { by_category: expensesByCategory.rows, payroll: totalPayroll, total: totalExpenses + totalPayroll },
      net: totalIncome - (totalExpenses + totalPayroll),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
