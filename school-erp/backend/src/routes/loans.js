const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, requirePermission } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');

router.use(authenticate, requirePermission('staff_loans.manage'));

// GET /api/loans — list all loans for the school
router.get('/', async (req, res) => {
  try {
    const { status, staff_id, type } = req.query;
    const conditions = ['sl.school_id = $1'];
    const params = [req.user.school_id];
    if (status)   { params.push(status);   conditions.push(`sl.status = $${params.length}`); }
    if (staff_id) { params.push(staff_id); conditions.push(`sl.staff_id = $${params.length}`); }
    if (type)     { params.push(type);     conditions.push(`sl.loan_type = $${params.length}`); }

    const result = await pool.query(`
      SELECT sl.*,
             s.first_name || ' ' || s.last_name as staff_name,
             s.staff_number, s.position, s.department,
             u.email as authorized_by_email
      FROM staff_loans sl
      JOIN staff s ON s.id = sl.staff_id
      LEFT JOIN users u ON u.id = sl.authorized_by
      WHERE ${conditions.join(' AND ')}
      ORDER BY sl.created_at DESC
    `, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/loans/staff/:staffId — all loans for one staff member
router.get('/staff/:staffId', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT sl.*,
             s.first_name || ' ' || s.last_name as staff_name,
             s.staff_number
      FROM staff_loans sl
      JOIN staff s ON s.id = sl.staff_id
      WHERE sl.school_id = $1 AND sl.staff_id = $2
      ORDER BY sl.created_at DESC
    `, [req.user.school_id, req.params.staffId]);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/loans/:id — single loan with recent ledger entries
router.get('/:id', async (req, res) => {
  try {
    const loanRes = await pool.query(`
      SELECT sl.*,
             s.first_name || ' ' || s.last_name as staff_name,
             s.staff_number, s.position, s.department,
             u.email as authorized_by_email,
             cb.email as created_by_email
      FROM staff_loans sl
      JOIN staff s ON s.id = sl.staff_id
      LEFT JOIN users u ON u.id = sl.authorized_by
      LEFT JOIN users cb ON cb.id = sl.created_by
      WHERE sl.id = $1 AND sl.school_id = $2
    `, [req.params.id, req.user.school_id]);

    const loan = loanRes.rows[0];
    if (!loan) return res.status(404).json({ error: 'Loan not found' });

    const ledgerRes = await pool.query(`
      SELECT sll.*, u.email as created_by_email,
             pr.month as payroll_month, pr.year as payroll_year
      FROM staff_loan_ledger sll
      LEFT JOIN users u ON u.id = sll.created_by
      LEFT JOIN payroll_runs pr ON pr.id = sll.payroll_run_id
      WHERE sll.loan_id = $1
      ORDER BY sll.created_at DESC
      LIMIT 50
    `, [req.params.id]);

    res.json({ ...loan, ledger: ledgerRes.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/loans — create a new loan record (pending disbursement)
router.post('/', async (req, res) => {
  try {
    const {
      staff_id, loan_type = 'loan', purpose,
      principal_amount, installment_amount,
      repayment_start_year, repayment_start_month,
      authorized_by, authorization_ref, notes,
    } = req.body;

    if (!staff_id || !principal_amount || !installment_amount) {
      return res.status(400).json({ error: 'staff_id, principal_amount and installment_amount are required' });
    }

    // Verify staff belongs to this school
    const staffCheck = await pool.query(
      'SELECT id FROM staff WHERE id = $1 AND school_id = $2',
      [staff_id, req.user.school_id]
    );
    if (!staffCheck.rows[0]) return res.status(404).json({ error: 'Staff not found' });

    const result = await pool.query(`
      INSERT INTO staff_loans
        (school_id, staff_id, loan_type, purpose, principal_amount,
         installment_amount, outstanding_balance,
         repayment_start_year, repayment_start_month,
         authorized_by, authorization_ref, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$5,$7,$8,$9,$10,$11,$12)
      RETURNING *
    `, [
      req.user.school_id, staff_id, loan_type, purpose || null,
      principal_amount, installment_amount,
      repayment_start_year || null, repayment_start_month || null,
      authorized_by || null, authorization_ref || null, notes || null,
      req.user.id,
    ]);

    logAudit(req, {
      action: 'create', entityType: 'staff_loan', entityId: result.rows[0].id,
      entityLabel: `${loan_type} — K${principal_amount} for staff ${staff_id}`,
      after: result.rows[0],
    });

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT /api/loans/:id — update loan terms (only while pending_disbursement)
router.put('/:id', async (req, res) => {
  try {
    const loanRes = await pool.query(
      'SELECT * FROM staff_loans WHERE id = $1 AND school_id = $2',
      [req.params.id, req.user.school_id]
    );
    const loan = loanRes.rows[0];
    if (!loan) return res.status(404).json({ error: 'Loan not found' });
    if (loan.status !== 'pending_disbursement') {
      return res.status(409).json({ error: 'Only pending_disbursement loans can be edited' });
    }

    const {
      purpose, principal_amount, installment_amount,
      repayment_start_year, repayment_start_month,
      authorized_by, authorization_ref, notes,
    } = req.body;

    const result = await pool.query(`
      UPDATE staff_loans SET
        purpose = COALESCE($1, purpose),
        principal_amount = COALESCE($2, principal_amount),
        outstanding_balance = COALESCE($2, principal_amount),
        installment_amount = COALESCE($3, installment_amount),
        repayment_start_year = COALESCE($4, repayment_start_year),
        repayment_start_month = COALESCE($5, repayment_start_month),
        authorized_by = COALESCE($6, authorized_by),
        authorization_ref = COALESCE($7, authorization_ref),
        notes = COALESCE($8, notes),
        updated_at = NOW()
      WHERE id = $9 AND school_id = $10
      RETURNING *
    `, [
      purpose, principal_amount, installment_amount,
      repayment_start_year, repayment_start_month,
      authorized_by, authorization_ref, notes,
      req.params.id, req.user.school_id,
    ]);

    logAudit(req, {
      action: 'update', entityType: 'staff_loan', entityId: req.params.id,
      after: result.rows[0],
    });

    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/loans/:id/disburse — record disbursement and activate loan
router.post('/:id/disburse', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const loanRes = await client.query(
      'SELECT * FROM staff_loans WHERE id = $1 AND school_id = $2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const loan = loanRes.rows[0];
    if (!loan) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Loan not found' }); }
    if (loan.status !== 'pending_disbursement') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `Loan is ${loan.status} — only pending_disbursement loans can be disbursed` });
    }

    const disbursedAmount = parseFloat(req.body.disbursed_amount || loan.principal_amount);
    const disbursementDate = req.body.disbursement_date || new Date().toISOString().slice(0, 10);
    const notes = req.body.notes || null;

    const updated = await client.query(`
      UPDATE staff_loans SET
        status = 'active',
        disbursed_amount = $1,
        disbursement_date = $2,
        outstanding_balance = $1,
        updated_at = NOW()
      WHERE id = $3
      RETURNING *
    `, [disbursedAmount, disbursementDate, loan.id]);

    await client.query(`
      INSERT INTO staff_loan_ledger
        (loan_id, school_id, entry_type, amount, balance_before, balance_after, notes, created_by)
      VALUES ($1,$2,'disbursement',$3,0,$3,$4,$5)
    `, [loan.id, req.user.school_id, disbursedAmount, notes, req.user.id]);

    await client.query('COMMIT');

    logAudit(req, {
      action: 'disburse', entityType: 'staff_loan', entityId: loan.id,
      entityLabel: `K${disbursedAmount}`,
      after: updated.rows[0],
    });

    res.json(updated.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// POST /api/loans/:id/repay — record a manual (out-of-payroll) repayment
router.post('/:id/repay', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const loanRes = await client.query(
      'SELECT * FROM staff_loans WHERE id = $1 AND school_id = $2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const loan = loanRes.rows[0];
    if (!loan) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Loan not found' }); }
    if (loan.status !== 'active') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `Loan is ${loan.status} — only active loans can receive repayments` });
    }

    const amount = parseFloat(req.body.amount);
    if (!amount || amount <= 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'amount must be a positive number' });
    }

    const outstanding = parseFloat(loan.outstanding_balance);
    const actual = parseFloat(Math.min(amount, outstanding).toFixed(2));
    const balAfter = parseFloat((outstanding - actual).toFixed(2));
    const isSettled = balAfter <= 0.005;

    await client.query(`
      INSERT INTO staff_loan_ledger
        (loan_id, school_id, entry_type, amount, balance_before, balance_after, notes, reference, created_by)
      VALUES ($1,$2,'repayment',$3,$4,$5,$6,$7,$8)
    `, [loan.id, req.user.school_id, actual, outstanding, balAfter,
        req.body.notes || null, req.body.reference || null, req.user.id]);

    const updated = await client.query(`
      UPDATE staff_loans SET
        outstanding_balance = $1,
        total_repaid = total_repaid + $2,
        status = CASE WHEN $1 <= 0.005 THEN 'completed' ELSE status END,
        updated_at = NOW()
      WHERE id = $3
      RETURNING *
    `, [balAfter, actual, loan.id]);

    await client.query('COMMIT');

    logAudit(req, {
      action: 'repay', entityType: 'staff_loan', entityId: loan.id,
      entityLabel: `K${actual}${isSettled ? ' — SETTLED' : ''}`,
      after: updated.rows[0],
    });

    res.json(updated.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// POST /api/loans/:id/adjust — auditable balance adjustment (positive=increase, negative=decrease)
router.post('/:id/adjust', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const loanRes = await client.query(
      'SELECT * FROM staff_loans WHERE id = $1 AND school_id = $2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const loan = loanRes.rows[0];
    if (!loan) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Loan not found' }); }

    const signedAmount = parseFloat(req.body.amount);
    if (signedAmount === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'amount cannot be zero' });
    }
    if (!req.body.notes) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'notes are required for adjustments' });
    }

    const outstanding = parseFloat(loan.outstanding_balance);
    const balAfter = parseFloat((outstanding + signedAmount).toFixed(2));
    if (balAfter < 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Adjustment would result in negative outstanding balance' });
    }

    await client.query(`
      INSERT INTO staff_loan_ledger
        (loan_id, school_id, entry_type, amount, balance_before, balance_after, notes, reference, created_by)
      VALUES ($1,$2,'adjustment',$3,$4,$5,$6,$7,$8)
    `, [loan.id, req.user.school_id, signedAmount, outstanding, balAfter,
        req.body.notes, req.body.reference || null, req.user.id]);

    const updated = await client.query(`
      UPDATE staff_loans SET
        outstanding_balance = $1,
        status = CASE WHEN $1 <= 0.005 AND status = 'active' THEN 'completed' ELSE status END,
        updated_at = NOW()
      WHERE id = $2
      RETURNING *
    `, [balAfter, loan.id]);

    await client.query('COMMIT');

    logAudit(req, {
      action: 'adjust', entityType: 'staff_loan', entityId: loan.id,
      entityLabel: `${signedAmount > 0 ? '+' : ''}K${signedAmount}`,
      after: updated.rows[0],
    });

    res.json(updated.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// POST /api/loans/:id/suspend
router.post('/:id/suspend', async (req, res) => {
  try {
    const result = await pool.query(`
      UPDATE staff_loans SET status = 'suspended', notes = COALESCE($1, notes), updated_at = NOW()
      WHERE id = $2 AND school_id = $3 AND status = 'active'
      RETURNING *
    `, [req.body.reason || null, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Active loan not found' });
    logAudit(req, { action: 'suspend', entityType: 'staff_loan', entityId: req.params.id });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/loans/:id/reinstate
router.post('/:id/reinstate', async (req, res) => {
  try {
    const result = await pool.query(`
      UPDATE staff_loans SET status = 'active', updated_at = NOW()
      WHERE id = $1 AND school_id = $2 AND status = 'suspended'
      RETURNING *
    `, [req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Suspended loan not found' });
    logAudit(req, { action: 'reinstate', entityType: 'staff_loan', entityId: req.params.id });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/loans/:id/cancel
router.post('/:id/cancel', async (req, res) => {
  try {
    const result = await pool.query(`
      UPDATE staff_loans SET status = 'cancelled', notes = COALESCE($1, notes), updated_at = NOW()
      WHERE id = $2 AND school_id = $3 AND status IN ('pending_disbursement','active','suspended')
      RETURNING *
    `, [req.body.reason || null, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Loan not found or already completed/cancelled' });
    logAudit(req, { action: 'cancel', entityType: 'staff_loan', entityId: req.params.id });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/loans/:id/ledger — full audit ledger
router.get('/:id/ledger', async (req, res) => {
  try {
    const loanCheck = await pool.query(
      'SELECT id FROM staff_loans WHERE id = $1 AND school_id = $2',
      [req.params.id, req.user.school_id]
    );
    if (!loanCheck.rows[0]) return res.status(404).json({ error: 'Loan not found' });

    const result = await pool.query(`
      SELECT sll.*, u.email as created_by_email,
             pr.month as payroll_month, pr.year as payroll_year
      FROM staff_loan_ledger sll
      LEFT JOIN users u ON u.id = sll.created_by
      LEFT JOIN payroll_runs pr ON pr.id = sll.payroll_run_id
      WHERE sll.loan_id = $1
      ORDER BY sll.created_at ASC
    `, [req.params.id]);

    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
