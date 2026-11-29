const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');
const { effectiveEmploymentStatus, schoolToday } = require('../utils/employmentLifecycle');

router.use(authenticate);

const STAFF_PAYMENT_METHODS = ['BANK', 'MOBILE_MONEY'];
const MOBILE_MONEY_PROVIDERS = [
  'AIRTEL_MONEY',
  'MTN_MOBILE_MONEY',
  'ZAMTEL_KWACHA',
  'OTHER',
];

function normalizeStaffPaymentDetails(body = {}, defaultMethod = 'BANK') {
  const method = String(body.payment_method ?? defaultMethod).trim().toUpperCase();
  if (!STAFF_PAYMENT_METHODS.includes(method)) {
    return { error: 'Choose Bank or Mobile Money as the staff payment method.' };
  }

  if (method === 'BANK') {
    return {
      payment_method: method,
      bank_name: String(body.bank_name || '').trim() || null,
      bank_account: String(body.bank_account || '').trim() || null,
      bank_branch: String(body.bank_branch || '').trim() || null,
      bank_branch_code: String(body.bank_branch_code || '').trim() || null,
      bank_sort_code: String(body.bank_sort_code || '').trim() || null,
      mobile_money_provider: null,
      mobile_money_provider_other: null,
      mobile_money_number: null,
    };
  }

  const provider = String(body.mobile_money_provider || '').trim().toUpperCase();
  const providerOther = String(body.mobile_money_provider_other || '').trim();
  const mobileNumber = String(body.mobile_money_number || '').trim().replace(/[\s()-]/g, '');

  if (!MOBILE_MONEY_PROVIDERS.includes(provider)) {
    return { error: 'Choose Airtel Money, MTN Mobile Money, Zamtel Kwacha or Other.' };
  }
  if (provider === 'OTHER' && !providerOther) {
    return { error: 'Enter the name of the mobile money provider.' };
  }
  if (!/^\+?[0-9]{9,15}$/.test(mobileNumber)) {
    return { error: 'Enter a valid mobile money wallet number, including its country code when applicable.' };
  }

  return {
    payment_method: method,
    bank_name: null,
    bank_account: null,
    bank_branch: null,
    bank_branch_code: null,
    bank_sort_code: null,
    mobile_money_provider: provider,
    mobile_money_provider_other: provider === 'OTHER' ? providerOther : null,
    mobile_money_number: mobileNumber,
  };
}

function stripStaffPayoutDetails(staff) {
  if (!staff) return staff;
  const {
    bank_name, bank_account, bank_branch, bank_branch_code, bank_sort_code,
    payment_method, mobile_money_provider, mobile_money_provider_other, mobile_money_number,
    ...safeStaff
  } = staff;
  return safeStaff;
}

router.get('/', async (req, res) => {
  try {
    const { search, department } = req.query;
    let query = `SELECT s.*, u.email FROM staff s LEFT JOIN users u ON u.id=s.user_id WHERE s.school_id=$1`;
    const params = [req.user.school_id];
    if (search) { params.push(`%${search}%`); query += ` AND (s.first_name ILIKE $${params.length} OR s.last_name ILIKE $${params.length} OR s.staff_number ILIKE $${params.length})`; }
    if (department) { params.push(department); query += ` AND s.department=$${params.length}`; }
    query += ' ORDER BY s.last_name';
    const result = await pool.query(query, params);
    res.json(result.rows.map(row => ({ ...stripStaffPayoutDetails(row), employment_status: effectiveEmploymentStatus(row) })));
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/:id', async (req, res) => {
  try {
    const result = await pool.query(`SELECT s.*, u.email FROM staff s LEFT JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.school_id=$2`, [req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json({ ...stripStaffPayoutDetails(result.rows[0]), employment_status: effectiveEmploymentStatus(result.rows[0]) });
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/staff/:id/profile — bundles leave, documents, conduct records, check-in
// history and payroll history for a unified staff profile view (admin only).
router.get('/:id/profile', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const staffRes = await pool.query('SELECT s.*, u.email FROM staff s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.school_id = $2', [req.params.id, req.user.school_id]);
    const staff = staffRes.rows[0];
    if (!staff) return res.status(404).json({ error: 'Not found' });

    const [leaveBalance, leaveRequests, documents, records, attendanceHistory, payrollHistory] = await Promise.all([
      pool.query(`
        SELECT lt.id, lt.name, lt.days_per_year,
               COALESCE(SUM(lr.days) FILTER (WHERE lr.status = 'approved' AND EXTRACT(YEAR FROM lr.start_date) = EXTRACT(YEAR FROM CURRENT_DATE)), 0) as days_used
        FROM leave_types lt
        LEFT JOIN leave_requests lr ON lr.leave_type_id = lt.id AND lr.staff_id = $1
        WHERE lt.school_id = $2
        GROUP BY lt.id, lt.name, lt.days_per_year ORDER BY lt.name
      `, [req.params.id, req.user.school_id]),
      pool.query(`
        SELECT lr.*, lt.name as leave_type_name FROM leave_requests lr
        JOIN leave_types lt ON lt.id = lr.leave_type_id
        WHERE lr.staff_id = $1 ORDER BY lr.created_at DESC LIMIT 10
      `, [req.params.id]),
      pool.query('SELECT * FROM staff_documents WHERE staff_id = $1 ORDER BY created_at DESC', [req.params.id]),
      pool.query('SELECT * FROM staff_records WHERE staff_id = $1 ORDER BY record_date DESC', [req.params.id]),
      pool.query('SELECT * FROM staff_attendance WHERE staff_id = $1 ORDER BY date DESC LIMIT 30', [req.params.id]),
      pool.query(`
        SELECT pi.*, pr.month, pr.year, pr.status as run_status
        FROM payroll_items pi JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
        WHERE pi.staff_id = $1 ORDER BY pr.year DESC, pr.month DESC LIMIT 12
      `, [req.params.id]),
    ]);

    res.json({
      staff: { ...staff, employment_status: effectiveEmploymentStatus(staff) },
      leave: { balance: leaveBalance.rows.map(r => ({ ...r, days_remaining: r.days_per_year - parseInt(r.days_used) })), requests: leaveRequests.rows },
      documents: documents.rows,
      records: records.rows,
      attendance_history: attendanceHistory.rows,
      payroll_history: payrollHistory.rows,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/', authorize('admin','super_admin'), async (req, res) => {
  const paymentDetails = normalizeStaffPaymentDetails(req.body);
  if (paymentDetails.error) return res.status(400).json({ error: paymentDetails.error });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { first_name, last_name, gender, date_of_birth, phone, address, department, position, employment_date, employment_type, contract_end_date, basic_salary, housing_allowance, transport_allowance, responsibility_allowance, lunch_allowance, children_bus_care_allowance, gratuity_opening_balance, nrc_number, ssn_number, nhima_number, tpin, bank_account, bank_name, bank_branch, bank_branch_code, bank_sort_code, email, photo_url, portal_role } = req.body;
    const employmentStatus = employment_date && employment_date > schoolToday() ? 'PENDING' : 'ACTIVE';
    if (employment_date && contract_end_date && contract_end_date < employment_date) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Contract end date cannot be before the employment start date.' });
    }
    const countRes = await client.query('SELECT COUNT(*) FROM staff WHERE school_id=$1', [req.user.school_id]);
    const staff_number = `STF-${String(parseInt(countRes.rows[0].count)+1).padStart(3,'0')}`;
    let user_id = null;
    let invite_sent = false;
    let linked_existing = false;

    if (email) {
      // Resolve portal_role slug → base_portal from the dynamic roles table.
      // This replaces the old hardcoded allowedPortalRoles list so any custom
      // role (admin, super_admin, teacher, finance, etc.) works correctly.
      let roleForUser = null;
      if (portal_role) {
        const roleRes = await client.query(
          'SELECT base_portal FROM roles WHERE slug = $1 AND school_id = $2',
          [portal_role, req.user.school_id]
        );
        roleForUser = roleRes.rows[0]?.base_portal || portal_role;
      }

      // Check if a user with this email already exists in the school.
      const existingUser = await client.query(
        'SELECT id, role, is_active FROM users WHERE email = $1 AND school_id = $2',
        [email, req.user.school_id]
      );

      if (existingUser.rows[0]) {
        // Reuse a former employee's account when HR has marked them eligible for rehire.
        // The old separated record remains inactive, preserving the employment gap.
        const priorEmployment = await client.query(
          `SELECT employment_status, rehire_eligible
           FROM staff
           WHERE user_id=$1 AND school_id=$2
           ORDER BY created_at DESC
           LIMIT 1`,
          [existingUser.rows[0].id, req.user.school_id]
        );
        const prior = priorEmployment.rows[0];
        if (prior?.employment_status === 'SEPARATED' && prior.rehire_eligible === false) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'This former employee is marked as not eligible for rehire. Review the HR record before creating a new staff profile.' });
        }
        user_id = existingUser.rows[0].id;
        if (prior?.employment_status === 'SEPARATED' && !existingUser.rows[0].is_active) {
          await client.query('UPDATE users SET is_active=true WHERE id=$1', [user_id]);
        }
        linked_existing = true;
      } else if (roleForUser) {
        // New staff member — create a portal account and send an invite.
        const bcrypt = require('bcryptjs');
        const crypto = require('crypto');
        const { sendMail } = require('../utils/mailer');
        const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
        const placeholder = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
        const u = await client.query(
          'INSERT INTO users (school_id,email,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id',
          [req.user.school_id, email, placeholder, roleForUser]
        );
        user_id = u.rows[0].id;
        const token = crypto.randomBytes(32).toString('hex');
        const expires_at = new Date(Date.now() + 72 * 60 * 60 * 1000);
        await client.query(
          'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2,$3)',
          [user_id, hashToken(token), expires_at]
        );
        invite_sent = true;
      }
    }

    const result = await client.query(`
      INSERT INTO staff (
        user_id, school_id, staff_number, first_name, last_name, gender, date_of_birth,
        phone, address, department, position, employment_date, employment_type,
        basic_salary, housing_allowance, transport_allowance, responsibility_allowance,
        lunch_allowance, children_bus_care_allowance, gratuity_opening_balance,
        nrc_number, ssn_number, nhima_number, tpin,
        bank_name, bank_account, bank_branch, bank_branch_code, bank_sort_code,
        payment_method, mobile_money_provider, mobile_money_provider_other, mobile_money_number, photo_url,
        contract_end_date, employment_status
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,
        $18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36
      ) RETURNING *
    `, [
      user_id, req.user.school_id, staff_number, first_name, last_name, gender,
      date_of_birth || null, phone, address, department, position,
      employment_date || null, employment_type || 'permanent',
      basic_salary || 0, housing_allowance || 0, transport_allowance || 0,
      responsibility_allowance || 0, lunch_allowance || 0,
      children_bus_care_allowance || 0, gratuity_opening_balance || 0,
      nrc_number || null, ssn_number || null, nhima_number || null, tpin || null,
      paymentDetails.bank_name, paymentDetails.bank_account, paymentDetails.bank_branch,
      paymentDetails.bank_branch_code, paymentDetails.bank_sort_code, paymentDetails.payment_method,
      paymentDetails.mobile_money_provider, paymentDetails.mobile_money_provider_other,
      paymentDetails.mobile_money_number, photo_url || null, contract_end_date || null, employmentStatus,
    ]);
    await client.query('COMMIT');

    // Send invite outside the transaction — mailer failure must not block account creation
    if (invite_sent && user_id) {
      const crypto = require('crypto');
      const { sendMail } = require('../utils/mailer');
      const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
      const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim();
      try {
        const token = crypto.randomBytes(32).toString('hex');
        const expires_at = new Date(Date.now() + 72 * 60 * 60 * 1000);
        await pool.query('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2,$3)', [user_id, hashToken(token), expires_at]);
        await sendMail({
          to: email,
          subject: 'Welcome to Pebbles College International School — Set Your Password',
          text: `Hello ${first_name},\n\nYou have been added to the Pebbles College ERP portal.\n\nSet your password here:\n${frontendUrl}/reset-password?token=${token}\n\nThis link expires in 72 hours.\n\nPebbles College International School`,
          html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto">
            <h2 style="color:#1C4ED8">Welcome to Pebbles College ERP</h2>
            <p>Hello <strong>${first_name}</strong>,</p>
            <p>You have been added to the Pebbles College International School staff portal. Click the button below to set your password and log in.</p>
            <p style="margin:28px 0"><a href="${frontendUrl}/reset-password?token=${token}" style="background:#1C4ED8;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block">Set My Password</a></p>
            <p style="color:#6B7280;font-size:13px">This link expires in 72 hours.</p>
            <hr style="border:none;border-top:1px solid #E5E7EB;margin:24px 0"/>
            <p style="color:#6B7280;font-size:12px">Pebbles College International School &bull; Lusaka, Zambia</p>
          </div>`,
        });
      } catch (mailErr) { console.error('[staff POST] invite email failed:', mailErr.message); }
    }

    res.status(201).json({ ...result.rows[0], invite_sent, linked_existing });
  } catch (err) { await client.query('ROLLBACK'); console.error('[staff POST]', err.message); res.status(500).json({ error: err.message }); }
  finally { client.release(); }
});

// POST /api/staff/:id/grant-access — give portal access to a staff member who has none,
// or update the email/role for one who already has an account.
router.post('/:id/grant-access', authorize('admin', 'super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { email, portal_role } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });

    const staffRes = await client.query(
      'SELECT s.*, u.email as current_email FROM staff s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.school_id = $2',
      [req.params.id, req.user.school_id]
    );
    const staff = staffRes.rows[0];
    if (!staff) return res.status(404).json({ error: 'Staff not found' });

    // Resolve portal_role → base_portal from roles table
    let roleForUser = null;
    if (portal_role) {
      const roleRes = await client.query(
        'SELECT base_portal FROM roles WHERE slug = $1 AND school_id = $2',
        [portal_role, req.user.school_id]
      );
      roleForUser = roleRes.rows[0]?.base_portal || portal_role;
    }

    const bcrypt = require('bcryptjs');
    const crypto = require('crypto');
    const { sendMail } = require('../utils/mailer');
    const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim();

    let user_id = staff.user_id;
    let action = 'invited';

    if (!staff.user_id) {
      // No account yet — check if email belongs to an existing user first
      const existing = await client.query('SELECT id FROM users WHERE email = $1', [email]);
      if (existing.rows[0]) {
        user_id = existing.rows[0].id;
        action = 'linked';
      } else {
        const placeholder = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
        const u = await client.query(
          'INSERT INTO users (school_id, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id',
          [req.user.school_id, email, placeholder, roleForUser || 'teacher']
        );
        user_id = u.rows[0].id;
      }
      await client.query('UPDATE staff SET user_id = $1 WHERE id = $2', [user_id, req.params.id]);
    } else {
      // Account already exists — update email if changed
      if (email !== staff.current_email) {
        await client.query('UPDATE users SET email = $1 WHERE id = $2', [email, staff.user_id]);
      }
      if (roleForUser) {
        await client.query('UPDATE users SET role = $1 WHERE id = $2', [roleForUser, staff.user_id]);
      }
      action = 'updated';
    }

    // Commit the account first — email failure must not roll back the user record
    const token = crypto.randomBytes(32).toString('hex');
    const expires_at = new Date(Date.now() + 72 * 60 * 60 * 1000);
    await client.query(
      'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2,$3)',
      [user_id, hashToken(token), expires_at]
    );
    await client.query('COMMIT');

    // Send invite email outside the transaction so a mailer failure is non-fatal
    let emailError = null;
    try {
      await sendMail({
        to: email,
        subject: 'Welcome to Pebbles College International School — Set Your Password',
        text: `Hello ${staff.first_name},\n\nYou have been given access to the Pebbles College ERP staff portal.\n\nSet your password here:\n${frontendUrl}/reset-password?token=${token}\n\nThis link expires in 72 hours.\n\nPebbles College International School`,
        html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto">
          <h2 style="color:#1C4ED8">Welcome to Pebbles College ERP</h2>
          <p>Hello <strong>${staff.first_name}</strong>,</p>
          <p>You have been given access to the Pebbles College International School staff portal. Click the button below to set your password and log in.</p>
          <p style="margin:28px 0"><a href="${frontendUrl}/reset-password?token=${token}" style="background:#1C4ED8;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block">Set My Password</a></p>
          <p style="color:#6B7280;font-size:13px">This link expires in 72 hours.</p>
          <hr style="border:none;border-top:1px solid #E5E7EB;margin:24px 0"/>
          <p style="color:#6B7280;font-size:12px">Pebbles College International School &bull; Lusaka, Zambia</p>
        </div>`,
      });
    } catch (e) {
      emailError = e.message;
      console.error('[grant-access] email failed:', e.message);
    }

    const msg = emailError
      ? `Portal access granted. Email delivery failed (${emailError}) — check Vercel logs for the reset link.`
      : 'Portal access granted — invite email sent.';
    res.json({ message: msg, action, user_id, email_error: emailError || undefined });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[grant-access] error:', err.message);
    res.status(500).json({ error: err.message });
  } finally { client.release(); }
});

// POST /api/staff/:id/invite — resend portal invite to an existing staff member
router.post('/:id/invite', authorize('admin','super_admin'), async (req, res) => {
  try {
    const staffRes = await pool.query(
      `SELECT s.first_name, u.email, u.id as user_id
       FROM staff s LEFT JOIN users u ON s.user_id = u.id
       WHERE s.id=$1 AND s.school_id=$2`,
      [req.params.id, req.user.school_id]
    );
    const staff = staffRes.rows[0];
    if (!staff) return res.status(404).json({ error: 'Staff not found' });
    if (!staff.user_id || !staff.email) return res.status(400).json({ error: 'This staff member has no portal account. Set their email and portal role first.' });

    const crypto = require('crypto');
    const { sendMail } = require('../utils/mailer');
    const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
    const token = crypto.randomBytes(32).toString('hex');
    const expires_at = new Date(Date.now() + 72 * 60 * 60 * 1000);
    await pool.query(
      'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2,$3)',
      [staff.user_id, hashToken(token), expires_at]
    );
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim();
    let emailError = null;
    try {
      await sendMail({
        to: staff.email,
        subject: 'Pebbles College ERP — Set Your Password',
        text: `Hello ${staff.first_name},\n\nClick the link below to set your password:\n${frontendUrl}/reset-password?token=${token}\n\nThis link expires in 72 hours.\n\nPebbles College International School`,
        html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto">
          <h2 style="color:#1C4ED8">Pebbles College ERP — Set Your Password</h2>
          <p>Hello <strong>${staff.first_name}</strong>,</p>
          <p>Click the button below to set your password and access your staff portal.</p>
          <p style="margin:28px 0"><a href="${frontendUrl}/reset-password?token=${token}" style="background:#1C4ED8;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block">Set My Password</a></p>
          <p style="color:#6B7280;font-size:13px">This link expires in 72 hours.</p>
          <hr style="border:none;border-top:1px solid #E5E7EB;margin:24px 0"/>
          <p style="color:#6B7280;font-size:12px">Pebbles College International School &bull; Lusaka, Zambia</p>
        </div>`,
      });
    } catch (e) {
      emailError = e.message;
      console.error('[invite] email failed:', e.message);
    }
    const msg = emailError
      ? `Reset link saved — email delivery failed (${emailError}). Use "Copy login link" on the staff profile instead.`
      : 'Invite email sent.';
    res.json({ message: msg, email_error: emailError || undefined });
  } catch (err) {
    console.error('[invite]', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/staff/:id/contract — current dated contract and available salary structures.
router.get('/:id/contract', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const staffCheck = await pool.query(
      'SELECT id, employment_date FROM staff WHERE id=$1 AND school_id=$2',
      [req.params.id, req.user.school_id]
    );
    if (!staffCheck.rows[0]) return res.status(404).json({ error: 'Staff not found.' });

    const [contractRes, structuresRes] = await Promise.all([
      pool.query(`
        SELECT sc.*, ss.code AS salary_structure_code, ss.name AS salary_structure_name,
               u.email AS reviewed_by_email
        FROM staff_contracts sc
        JOIN salary_structures ss ON ss.id=sc.salary_structure_id
        LEFT JOIN users u ON u.id=sc.classification_reviewed_by
        WHERE sc.staff_id=$1 AND sc.school_id=$2 AND sc.is_current=true
        LIMIT 1
      `, [req.params.id, req.user.school_id]),
      pool.query(
        'SELECT id, code, name, pay_basis, description FROM salary_structures WHERE school_id=$1 AND is_active=true ORDER BY code',
        [req.user.school_id]
      ),
    ]);

    res.json({
      contract: contractRes.rows[0] || null,
      employment_date: staffCheck.rows[0].employment_date,
      salary_structures: structuresRes.rows,
    });
  } catch (err) {
    console.error('[staff contract GET]', err.message);
    res.status(500).json({ error: 'Unable to load staff contract.' });
  }
});

// PUT /api/staff/:id/contract — create a new dated contract version. Previous
// contracts remain in history so already approved payroll is never reclassified.
router.put('/:id/contract', authorize('admin', 'super_admin'), async (req, res) => {
  const body = req.body || {};
  const contractType = String(body.contract_type || '').toUpperCase();
  const feeBasis = String(body.fee_basis || 'FLAT').toUpperCase();
  const structureByType = {
    PERMANENT: 'STANDARD_EMPLOYEE',
    FIXED_TERM: 'STANDARD_EMPLOYEE',
    CONTRACTOR: 'CONTRACTOR_FLAT_FEE',
    STIPEND: 'STIPEND',
  };
  if (!structureByType[contractType]) {
    return res.status(400).json({ error: 'Select a valid contract classification.' });
  }
  if (!['FLAT', 'HOURLY', 'UNIT'].includes(feeBasis)) {
    return res.status(400).json({ error: 'fee_basis must be FLAT, HOURLY or UNIT.' });
  }

  const payeEnabled = body.paye_enabled;
  const napsaEnabled = body.napsa_enabled;
  const nhimaEnabled = body.nhima_enabled;
  if ([payeEnabled, napsaEnabled, nhimaEnabled].some(value => typeof value !== 'boolean')) {
    return res.status(400).json({ error: 'Set all three statutory flags explicitly for this contract.' });
  }

  const independentContractorVerified = body.independent_contractor_verified === true;
  const classificationReason = typeof body.classification_reason === 'string'
    ? body.classification_reason.trim()
    : '';
  if (classificationReason.length < 10) {
    return res.status(400).json({ error: 'Provide a classification review reason of at least 10 characters.' });
  }
  if (contractType === 'CONTRACTOR' && (
    !independentContractorVerified || payeEnabled || napsaEnabled || nhimaEnabled
  )) {
    return res.status(400).json({
      error: 'A contractor classification requires a reviewed genuine independent-contractor relationship and PAYE, NAPSA and NHIMA set to OFF. Fixed-term employees must remain on employee payroll.',
      code: 'CONTRACTOR_CLASSIFICATION_REVIEW_REQUIRED',
    });
  }

  if (['PERMANENT', 'FIXED_TERM'].includes(contractType) && payeEnabled !== true) {
    return res.status(400).json({
      error: 'Permanent and fixed-term employment contracts must remain PAYE-enabled. A fixed-term contract is still employment.',
      code: 'EMPLOYEE_PAYE_REQUIRED',
    });
  }
  if (contractType === 'STIPEND' && (payeEnabled || napsaEnabled || nhimaEnabled)) {
    return res.status(400).json({
      error: 'A stipend payment structure must have PAYE, NAPSA and NHIMA set to OFF. Review the underlying arrangement before using the stipend classification.',
      code: 'STIPEND_CLASSIFICATION_REVIEW_REQUIRED',
    });
  }

  const taxResidency = String(body.tax_residency || 'RESIDENT').toUpperCase();
  const whtCategory = String(body.wht_category || 'NONE').toUpperCase();
  const whtRate = body.wht_rate == null ? 0 : Number(body.wht_rate);
  const whtScopeConfirmed = body.wht_scope_confirmed === true;
  const whtExemptionReference = typeof body.wht_exemption_reference === 'string'
    ? body.wht_exemption_reference.trim()
    : '';
  const whtExemptionValidUntil = body.wht_exemption_valid_until || null;

  if (!['RESIDENT', 'NON_RESIDENT'].includes(taxResidency)) {
    return res.status(400).json({ error: 'Select the payee tax residency.' });
  }
  if (!['NONE', 'MANAGEMENT_CONSULTANCY', 'COMMISSION', 'NON_RESIDENT_CONTRACTOR'].includes(whtCategory)) {
    return res.status(400).json({ error: 'Select a supported WHT payment category.' });
  }
  if (![0, 0.15, 0.20].includes(whtRate)) {
    return res.status(400).json({ error: 'WHT rate must be 0%, 15% or 20%.' });
  }
  if (whtRate > 0 && (
    contractType !== 'CONTRACTOR' || !whtScopeConfirmed || whtCategory === 'NONE'
  )) {
    return res.status(400).json({ error: 'WHT requires a reviewed contractor service category and confirmation that the payment is within scope.' });
  }
  if (whtCategory === 'NON_RESIDENT_CONTRACTOR' && taxResidency !== 'NON_RESIDENT') {
    return res.status(400).json({ error: 'The non-resident contractor WHT category requires non-resident status.' });
  }
  if (whtCategory === 'NON_RESIDENT_CONTRACTOR' && whtRate > 0 && whtRate !== 0.20) {
    return res.status(400).json({ error: 'The standard non-resident construction/haulage contractor rate is 20%; treaty or exemption cases need separate tax review.' });
  }
  if (['MANAGEMENT_CONSULTANCY', 'COMMISSION'].includes(whtCategory) && whtRate > 0) {
    const expectedRate = taxResidency === 'RESIDENT' ? 0.15 : 0.20;
    if (whtRate !== expectedRate) {
      return res.status(400).json({ error: `The selected category and residency require the standard ${expectedRate * 100}% rate under the configured schedule.` });
    }
  }
  if (whtRate === 0 && whtCategory !== 'NONE' && !whtExemptionReference) {
    return res.status(400).json({ error: 'Record the exemption certificate/reference when a WHT-subject service is configured at 0%.' });
  }

  let effectiveFrom = body.effective_from || null;
  const effectiveTo = body.effective_to || null;
  const isValidDateOnly = value => (
    typeof value === 'string'
    && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  );
  if ((effectiveFrom && !isValidDateOnly(effectiveFrom)) || (effectiveTo && !isValidDateOnly(effectiveTo))) {
    return res.status(400).json({ error: 'Enter valid contract start and end dates.' });
  }
  const contractFeeAmount = Number(body.contract_fee_amount || 0);
  const hourlyRate = Number(body.hourly_rate || 0);
  const unitRate = Number(body.unit_rate || 0);
  const unitLabel = String(body.unit_label || 'unit').trim();
  if (![contractFeeAmount, hourlyRate, unitRate].every(value => Number.isFinite(value) && value >= 0)) {
    return res.status(400).json({ error: 'Contract fee, hourly rate and unit rate must be non-negative amounts.' });
  }
  if (!unitLabel || unitLabel.length > 32) {
    return res.status(400).json({ error: 'Enter a unit label between 1 and 32 characters.' });
  }

  let client;
  let inTransaction = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    inTransaction = true;

    const staffCheck = await client.query(
      'SELECT id, employment_date FROM staff WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    if (!staffCheck.rows[0]) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(404).json({ error: 'Staff not found.' });
    }

    // A first contract defaults to the employee's recorded hire date, never
    // the day the classification form happens to be completed.
    if (!effectiveFrom && staffCheck.rows[0].employment_date) {
      const employmentDate = staffCheck.rows[0].employment_date;
      effectiveFrom = employmentDate instanceof Date
        ? employmentDate.toISOString().slice(0, 10)
        : String(employmentDate).slice(0, 10);
    }
    if (!effectiveFrom) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(400).json({
        error: 'Record the employee’s original employment date before saving the first contract classification.',
        code: 'EMPLOYMENT_DATE_REQUIRED',
      });
    }
    if (effectiveTo && effectiveTo < effectiveFrom) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(400).json({ error: 'The contract end date cannot be earlier than its start date.' });
    }

    const lastApproved = await client.query(`
      SELECT MAX(make_date(year, month, 1)) AS last_period
      FROM payroll_runs
      WHERE school_id=$1 AND status IN ('processed','paid')
    `, [req.user.school_id]);
    if (lastApproved.rows[0]?.last_period && new Date(effectiveFrom) <= new Date(lastApproved.rows[0].last_period)) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({ error: 'The new contract effective date cannot change a period that already has approved payroll.' });
    }

    const structureRes = await client.query(
      'SELECT id, code FROM salary_structures WHERE school_id=$1 AND code=$2 AND is_active=true',
      [req.user.school_id, structureByType[contractType]]
    );
    if (!structureRes.rows[0]) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({ error: 'The required salary structure has not been configured for this school.' });
    }

    const previousRes = await client.query(`
      SELECT sc.*, ss.code AS salary_structure_code, ss.name AS salary_structure_name
      FROM staff_contracts sc
      JOIN salary_structures ss ON ss.id=sc.salary_structure_id
      WHERE sc.school_id=$1 AND sc.staff_id=$2 AND sc.is_current=true
      FOR UPDATE
    `, [req.user.school_id, req.params.id]);
    const previous = previousRes.rows[0] || null;

    const previousEffectiveFrom = previous
      ? (previous.effective_from instanceof Date
        ? previous.effective_from.toISOString().slice(0, 10)
        : String(previous.effective_from).slice(0, 10))
      : null;
    if (previous && effectiveFrom < previousEffectiveFrom) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(409).json({
        error: 'A new contract version cannot start before the current contract. Use the existing start date to edit this version, or choose a later date to create a new version.',
      });
    }

    const sameEffectiveDate = Boolean(previous && effectiveFrom === previousEffectiveFrom);
    let savedContract;

    if (sameEffectiveDate) {
      // Editing the current contract on its original start date must update the
      // existing version. Closing it one day before that same start date violates
      // the effective-date constraint and would also create invalid history.
      const updated = await client.query(`
        UPDATE staff_contracts
        SET salary_structure_id=$1,
            contract_type=$2,
            contract_reference=$3,
            effective_to=$4::date,
            fee_basis=$5,
            contract_fee_amount=$6,
            hourly_rate=$7,
            unit_label=$8,
            unit_rate=$9,
            paye_enabled=$10,
            napsa_enabled=$11,
            nhima_enabled=$12,
            wht_rate=$13,
            wht_category=$14,
            tax_residency=$15,
            wht_scope_confirmed=$16,
            wht_exemption_reference=$17,
            wht_exemption_valid_until=$18::date,
            independent_contractor_verified=$19,
            classification_reason=$20,
            classification_reviewed_by=$21,
            classification_reviewed_at=NOW(),
            updated_at=NOW()
        WHERE id=$22
        RETURNING *
      `, [
        structureRes.rows[0].id, contractType, body.contract_reference || null,
        effectiveTo, feeBasis, contractFeeAmount, hourlyRate, unitLabel, unitRate,
        payeEnabled, napsaEnabled, nhimaEnabled, whtRate, whtCategory,
        taxResidency, whtScopeConfirmed, whtExemptionReference || null,
        whtExemptionValidUntil, independentContractorVerified,
        classificationReason, req.user.id, previous.id,
      ]);
      savedContract = updated.rows[0];
    } else {
      if (previous) {
        // This branch is reached only for a strictly later start date, so the
        // prior contract ends on or after its own start date.
        await client.query(`
          UPDATE staff_contracts
          SET is_current=false, effective_to=$1::date - INTERVAL '1 day', updated_at=NOW()
          WHERE id=$2
        `, [effectiveFrom, previous.id]);
      }

      const inserted = await client.query(`
        INSERT INTO staff_contracts (
          school_id, staff_id, salary_structure_id, contract_type, contract_reference,
          effective_from, effective_to, is_current, fee_basis, contract_fee_amount, hourly_rate,
          unit_label, unit_rate, paye_enabled, napsa_enabled, nhima_enabled, wht_rate, wht_category, tax_residency,
          wht_scope_confirmed, wht_exemption_reference, wht_exemption_valid_until,
          independent_contractor_verified, classification_reason,
          classification_reviewed_by, classification_reviewed_at, created_by, updated_at
        )
        VALUES (
          $1,$2,$3,$4,$5,$6::date,$7::date,true,$8,$9,$10,$11,$12,
          $13,$14,$15,$16,$17,$18,$19,$20,$21::date,
          $22,$23,$24,NOW(),$24,NOW()
        )
        RETURNING *
      `, [
        req.user.school_id, req.params.id, structureRes.rows[0].id, contractType,
        body.contract_reference || null, effectiveFrom, effectiveTo,
        feeBasis, contractFeeAmount, hourlyRate, unitLabel, unitRate,
        payeEnabled, napsaEnabled, nhimaEnabled, whtRate, whtCategory, taxResidency,
        whtScopeConfirmed, whtExemptionReference || null, whtExemptionValidUntil,
        independentContractorVerified, classificationReason, req.user.id,
      ]);
      savedContract = inserted.rows[0];
    }

    const nextContract = { ...savedContract, salary_structure_code: structureRes.rows[0].code };
    await client.query(`
      INSERT INTO staff_contract_audit
        (school_id, staff_id, staff_contract_id, previous_contract, new_contract, reason, changed_by)
      VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)
    `, [
      req.user.school_id, req.params.id, savedContract.id,
      previous ? JSON.stringify(previous) : null,
      JSON.stringify(nextContract), classificationReason, req.user.id,
    ]);

    // Keep the legacy statutory-control panel in sync with the active contract.
    await client.query(`
      INSERT INTO staff_statutory_overrides (staff_id, napsa_enabled, nhima_enabled, updated_by, updated_at)
      VALUES ($1,$2,$3,$4,NOW())
      ON CONFLICT (staff_id) DO UPDATE SET
        napsa_enabled=EXCLUDED.napsa_enabled,
        nhima_enabled=EXCLUDED.nhima_enabled,
        updated_by=EXCLUDED.updated_by,
        updated_at=NOW()
    `, [req.params.id, napsaEnabled, nhimaEnabled, req.user.id]);

    await client.query('COMMIT');
    inTransaction = false;
    res.json({ contract: nextContract, previous_contract: previous });
  } catch (err) {
    if (inTransaction && client) {
      try { await client.query('ROLLBACK'); } catch (_) {}
    }
    console.error('[staff contract PUT]', err.message);
    if (err.code === '23514' && err.constraint === 'staff_contracts_check') {
      return res.status(400).json({ error: 'The contract end date cannot be earlier than its start date.' });
    }
    res.status(500).json({ error: 'Unable to save staff contract.' });
  } finally {
    if (client) client.release();
  }
});

router.put('/:id', authorize('admin','super_admin'), async (req, res) => {
  const body = req.body || {};
  const hasPaymentMethod = Object.prototype.hasOwnProperty.call(body, 'payment_method');
  const paymentDetails = hasPaymentMethod
    ? normalizeStaffPaymentDetails(body)
    : null;
  if (paymentDetails?.error) return res.status(400).json({ error: paymentDetails.error });

  const {
    first_name, last_name, gender, date_of_birth, phone, address, department, position,
    employment_date, employment_type, contract_end_date, basic_salary, housing_allowance, transport_allowance,
    responsibility_allowance, lunch_allowance, children_bus_care_allowance, gratuity_opening_balance,
    nrc_number, ssn_number, nhima_number, tpin, is_active, photo_url,
  } = body;

  try {
    const result = await pool.query(
      `UPDATE staff SET
        first_name=$1, last_name=$2, gender=$3, date_of_birth=$4, phone=$5, address=$6,
        department=$7, position=$8, employment_date=$9, employment_type=$10, contract_end_date=$35,
        basic_salary=$11, housing_allowance=$12, transport_allowance=$13, responsibility_allowance=$14,
        lunch_allowance=$15, children_bus_care_allowance=$16, gratuity_opening_balance=$17,
        nrc_number=$18, ssn_number=$19, nhima_number=$20, tpin=$21,
        payment_method=COALESCE($22, payment_method),
        bank_account=CASE WHEN $22='MOBILE_MONEY' OR ($22 IS NULL AND payment_method='MOBILE_MONEY') THEN NULL WHEN $22='BANK' THEN $23 ELSE COALESCE($23, bank_account) END,
        bank_name=CASE WHEN $22='MOBILE_MONEY' OR ($22 IS NULL AND payment_method='MOBILE_MONEY') THEN NULL WHEN $22='BANK' THEN $24 ELSE COALESCE($24, bank_name) END,
        bank_branch=CASE WHEN $22='MOBILE_MONEY' OR ($22 IS NULL AND payment_method='MOBILE_MONEY') THEN NULL WHEN $22='BANK' THEN $25 ELSE COALESCE($25, bank_branch) END,
        bank_branch_code=CASE WHEN $22='MOBILE_MONEY' OR ($22 IS NULL AND payment_method='MOBILE_MONEY') THEN NULL WHEN $22='BANK' THEN $26 ELSE COALESCE($26, bank_branch_code) END,
        bank_sort_code=CASE WHEN $22='MOBILE_MONEY' OR ($22 IS NULL AND payment_method='MOBILE_MONEY') THEN NULL WHEN $22='BANK' THEN $27 ELSE COALESCE($27, bank_sort_code) END,
        mobile_money_provider=CASE WHEN $22='BANK' OR ($22 IS NULL AND payment_method='BANK') THEN NULL WHEN $22='MOBILE_MONEY' THEN $28 ELSE COALESCE($28, mobile_money_provider) END,
        mobile_money_provider_other=CASE WHEN $22='BANK' OR ($22 IS NULL AND payment_method='BANK') THEN NULL WHEN $22='MOBILE_MONEY' THEN $29 ELSE COALESCE($29, mobile_money_provider_other) END,
        mobile_money_number=CASE WHEN $22='BANK' OR ($22 IS NULL AND payment_method='BANK') THEN NULL WHEN $22='MOBILE_MONEY' THEN $30 ELSE COALESCE($30, mobile_money_number) END,
        is_active=$31, photo_url=COALESCE($32,photo_url)
       WHERE id=$33 AND school_id=$34 RETURNING *`,
      [
        first_name, last_name, gender || null, date_of_birth || null, phone, address,
        department, position, employment_date || null, employment_type || 'permanent',
        basic_salary || 0, housing_allowance || 0, transport_allowance || 0,
        responsibility_allowance || 0, lunch_allowance || 0, children_bus_care_allowance || 0,
        gratuity_opening_balance || 0, nrc_number || null, ssn_number || null,
        nhima_number || null, tpin || null,
        paymentDetails?.payment_method ?? null,
        paymentDetails?.bank_account ?? body.bank_account ?? null,
        paymentDetails?.bank_name ?? body.bank_name ?? null,
        paymentDetails?.bank_branch ?? body.bank_branch ?? null,
        paymentDetails?.bank_branch_code ?? body.bank_branch_code ?? null,
        paymentDetails?.bank_sort_code ?? body.bank_sort_code ?? null,
        paymentDetails?.mobile_money_provider ?? body.mobile_money_provider ?? null,
        paymentDetails?.mobile_money_provider_other ?? body.mobile_money_provider_other ?? null,
        paymentDetails?.mobile_money_number ?? body.mobile_money_number ?? null,
        is_active, photo_url, req.params.id, req.user.school_id, contract_end_date || null,
      ]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('[staff PUT]', err.message);
    res.status(500).json({ error: 'Unable to update staff details.' });
  }
});

// PATCH /api/staff/:id/deactivate — soft-delete (keeps all payroll/leave history)
// PATCH /api/staff/:id/employment — record notice, separation or cancellation of notice.
router.patch('/:id/employment', authorize('admin','super_admin'), async (req, res) => {
  const {
    employment_status, notice_date, last_working_date, separation_date,
    separation_reason, rehire_eligible, contract_end_date,
  } = req.body || {};
  const allowed = ['PENDING','ACTIVE','NOTICE','SEPARATED'];
  if (!allowed.includes(String(employment_status || '').toUpperCase())) {
    return res.status(400).json({ error: 'Choose Pending, Active, Notice or Separated.' });
  }
  const status = String(employment_status).toUpperCase();
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const isDate = value => {
    if (!value) return true;
    if (!datePattern.test(String(value))) return false;
    const parsed = new Date(String(value) + 'T00:00:00Z');
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0,10) === String(value);
  };
  if (![notice_date,last_working_date,separation_date,contract_end_date].every(isDate)) {
    return res.status(400).json({ error: 'Enter valid employment dates.' });
  }
  if (status === 'NOTICE' && !last_working_date) {
    return res.status(400).json({ error: 'A last working date is required for the notice period.' });
  }
  if (status === 'SEPARATED' && !last_working_date) {
    return res.status(400).json({ error: 'A last working date is required to complete separation.' });
  }
  if (status === 'SEPARATED' && String(last_working_date) > schoolToday()) {
    return res.status(400).json({ error: 'A future final working date must be recorded as Notice, not Separated.' });
  }
  if (status === 'SEPARATED' && !separation_reason) {
    return res.status(400).json({ error: 'Choose a reason for separation.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query(
      'SELECT id,user_id,employment_date,last_working_date,contract_end_date,employment_status FROM staff WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const staff = existing.rows[0];
    if (!staff) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Staff member not found.' });
    }
    const today = schoolToday();
    const proposedContractEnd = contract_end_date || staff.contract_end_date;
    const hasEndedEmployment = (staff.last_working_date && String(staff.last_working_date).slice(0,10) < today) ||
      (proposedContractEnd && String(proposedContractEnd).slice(0,10) < today);
    if (['ACTIVE','PENDING'].includes(status) && hasEndedEmployment) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A separated employee cannot be reactivated in place because that would erase the employment gap. Create a new staff record for a rehire.' });
    }
    if (last_working_date && staff.employment_date && last_working_date < String(staff.employment_date).slice(0,10)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Last working date cannot be before the employment start date.' });
    }
    if (status === 'SEPARATED' && separation_date && last_working_date && separation_date < last_working_date) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Separation recorded date cannot be before the last working date.' });
    }
    if (status === 'NOTICE' && notice_date && last_working_date && notice_date > last_working_date) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Notice date cannot be after the last working date.' });
    }
    if (contract_end_date && staff.employment_date && contract_end_date < String(staff.employment_date).slice(0,10)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Contract end date cannot be before the employment start date.' });
    }

    const isSeparated = status === 'SEPARATED';
    const effectiveStatus = ['ACTIVE','PENDING'].includes(status) && staff.employment_date &&
      String(staff.employment_date).slice(0,10) > schoolToday() ? 'PENDING' :
      status === 'PENDING' ? 'ACTIVE' : status;
    const update = await client.query(
      `UPDATE staff SET
        employment_status=$1,
        notice_date=$2,
        last_working_date=$3,
        separation_date=$4,
        separation_reason=$5,
        rehire_eligible=$6,
        contract_end_date=$7,
        is_active=$8
       WHERE id=$9 AND school_id=$10
       RETURNING *`,
      [
        effectiveStatus,
        status === 'NOTICE' ? (notice_date || schoolToday()) : notice_date || null,
        isSeparated || status === 'NOTICE' ? last_working_date : null,
        isSeparated ? (separation_date || schoolToday()) : null,
        isSeparated || status === 'NOTICE' ? (separation_reason || null) : null,
        rehire_eligible !== false,
        contract_end_date || null,
        !isSeparated,
        req.params.id,
        req.user.school_id,
      ]
    );
    if (staff.user_id) {
      await client.query('UPDATE users SET is_active=$1 WHERE id=$2', [!isSeparated, staff.user_id]);
    }
    await client.query('COMMIT');
    logAudit(req, {
      action: 'employment_status_change',
      entityType: 'staff',
      entityId: req.params.id,
      entityLabel: `${update.rows[0].first_name} ${update.rows[0].last_name}`,
      after: {
        employment_status: effectiveStatus,
        notice_date: notice_date || null,
        last_working_date: last_working_date || null,
        separation_date: isSeparated ? (separation_date || schoolToday()) : null,
        separation_reason: separation_reason || null,
        rehire_eligible: rehire_eligible !== false,
      },
    });
    res.json({ ...update.rows[0], employment_status: effectiveEmploymentStatus(update.rows[0]) });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[staff employment PATCH]', err.message);
    res.status(500).json({ error: 'Unable to update employment status.' });
  } finally { client.release(); }
});

// Legacy deactivate endpoint remains available, but new exits should use /employment
// so the last working date is captured and final-month payroll can still be generated.
router.patch('/:id/deactivate', authorize('admin','super_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query(
      'SELECT id,user_id,first_name,last_name,employment_date,last_working_date FROM staff WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const staffMember = current.rows[0];
    if (!staffMember) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Not found' }); }
    if (staffMember.employment_date && String(staffMember.employment_date).slice(0,10) > schoolToday()) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This employee has not started yet. Use Manage Employment to cancel or update the pending commencement.' });
    }
    const finalDay = staffMember.last_working_date || schoolToday();
    const result = await client.query(
      `UPDATE staff SET
        is_active=false,
        employment_status='SEPARATED',
        last_working_date=$1,
        separation_date=COALESCE(separation_date,$2),
        separation_reason=COALESCE(separation_reason,'OTHER')
       WHERE id=$3 AND school_id=$4
       RETURNING id,user_id,first_name,last_name`,
      [finalDay, schoolToday(), req.params.id, req.user.school_id]
    );
    if (result.rows[0].user_id) await client.query('UPDATE users SET is_active=false WHERE id=$1', [result.rows[0].user_id]);
    await client.query('COMMIT');
    logAudit(req, {
      action: 'deactivate',
      entityType: 'staff',
      entityId: req.params.id,
      entityLabel: `${result.rows[0].first_name} ${result.rows[0].last_name}`,
      after: { last_working_date: finalDay, separation_date: schoolToday(), separation_reason: 'OTHER' },
    });
    res.json({ message: 'Staff member deactivated. Final eligible payroll period has been preserved.' });
  } catch (err) { await client.query('ROLLBACK'); console.error(err); res.status(500).json({ error: 'Server error' }); }
  finally { client.release(); }
});

// PATCH /api/staff/:id/reactivate
router.patch('/:id/reactivate', authorize('admin','super_admin'), async (req, res) => {
  try {
    const existing = await pool.query(
      'SELECT id,user_id,last_working_date,contract_end_date,employment_date FROM staff WHERE id=$1 AND school_id=$2',
      [req.params.id, req.user.school_id]
    );
    if (!existing.rows[0]) return res.status(404).json({ error: 'Not found' });
    if (existing.rows[0].last_working_date || (existing.rows[0].contract_end_date && String(existing.rows[0].contract_end_date).slice(0,10) < schoolToday())) {
      return res.status(409).json({ error: 'A separated employee must be rehired with a new staff record so the employment gap and prior payroll remain accurate.' });
    }
    const nextStatus = existing.rows[0].employment_date &&
      String(existing.rows[0].employment_date).slice(0,10) > schoolToday() ? 'PENDING' : 'ACTIVE';
    const result = await pool.query(
      'UPDATE staff SET is_active=true, employment_status=$1 WHERE id=$2 AND school_id=$3 RETURNING id,user_id,first_name,last_name',
      [nextStatus, req.params.id, req.user.school_id]
    );
    if (result.rows[0].user_id) await pool.query('UPDATE users SET is_active=true WHERE id=$1', [result.rows[0].user_id]);
    logAudit(req, { action: 'reactivate', entityType: 'staff', entityId: req.params.id, entityLabel: `${result.rows[0].first_name} ${result.rows[0].last_name}` });
    res.json({ message: 'Staff member reactivated.', employment_status: nextStatus });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// DELETE /api/staff/:id — permanent delete (super_admin only; use deactivate unless certain)
router.delete('/:id', authorize('super_admin'), async (req, res) => {
  try {
    const result = await pool.query(
      `DELETE FROM staff WHERE id = $1 AND school_id = $2 RETURNING id, first_name, last_name`,
      [req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    logAudit(req, { action: 'delete', entityType: 'staff', entityId: req.params.id, entityLabel: `${result.rows[0].first_name} ${result.rows[0].last_name}` });
    res.json({ message: 'Staff member permanently deleted.' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// POST /api/staff/:id/login-link — generate a password-reset link and return it
// directly so admin can copy/paste it when email is not configured.
router.post('/:id/login-link', authorize('admin', 'super_admin'), async (req, res) => {
  try {
    const staffRes = await pool.query(
      `SELECT s.first_name, u.id as user_id, u.email
       FROM staff s LEFT JOIN users u ON s.user_id = u.id
       WHERE s.id = $1 AND s.school_id = $2`,
      [req.params.id, req.user.school_id]
    );
    const staff = staffRes.rows[0];
    if (!staff) return res.status(404).json({ error: 'Staff not found' });
    if (!staff.user_id) return res.status(400).json({ error: 'No portal account yet. Grant access first.' });

    const crypto = require('crypto');
    const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
    const token = crypto.randomBytes(32).toString('hex');
    const expires_at = new Date(Date.now() + 72 * 60 * 60 * 1000);
    await pool.query(
      'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2,$3)',
      [staff.user_id, hashToken(token), expires_at]
    );
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim();
    const link = `${frontendUrl}/reset-password?token=${token}`;
    res.json({ link, email: staff.email, expires_in: '72 hours' });
  } catch (err) {
    console.error('[login-link]', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
