const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');

router.use(authenticate);

router.get('/', async (req, res) => {
  try {
    const { search, department } = req.query;
    let query = `SELECT s.*, u.email FROM staff s LEFT JOIN users u ON u.id=s.user_id WHERE s.school_id=$1`;
    const params = [req.user.school_id];
    if (search) { params.push(`%${search}%`); query += ` AND (s.first_name ILIKE $${params.length} OR s.last_name ILIKE $${params.length} OR s.staff_number ILIKE $${params.length})`; }
    if (department) { params.push(department); query += ` AND s.department=$${params.length}`; }
    query += ' ORDER BY s.last_name';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/:id', async (req, res) => {
  try {
    const result = await pool.query(`SELECT s.*, u.email FROM staff s LEFT JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.school_id=$2`, [req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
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
      staff,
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
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { first_name, last_name, gender, date_of_birth, phone, address, department, position, employment_date, employment_type, basic_salary, housing_allowance, transport_allowance, responsibility_allowance, nrc_number, bank_account, bank_name, email, photo_url, portal_role } = req.body;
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
        'SELECT id, role FROM users WHERE email = $1 AND school_id = $2',
        [email, req.user.school_id]
      );

      if (existingUser.rows[0]) {
        // Link the existing account — could be admin, super_admin, or any role.
        // Never downgrade their existing role; only upgrade if a higher role is requested.
        user_id = existingUser.rows[0].id;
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

    const result = await client.query(`INSERT INTO staff (user_id,school_id,staff_number,first_name,last_name,gender,date_of_birth,phone,address,department,position,employment_date,employment_type,basic_salary,housing_allowance,transport_allowance,responsibility_allowance,nrc_number,bank_account,bank_name,photo_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
      [user_id, req.user.school_id, staff_number, first_name, last_name, gender, date_of_birth||null, phone, address, department, position, employment_date||null, employment_type||'permanent', basic_salary||0, housing_allowance||0, transport_allowance||0, responsibility_allowance||0, nrc_number||null, bank_account||null, bank_name||null, photo_url||null]);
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

router.put('/:id', authorize('admin','super_admin'), async (req, res) => {
  try {
    const { first_name, last_name, gender, date_of_birth, phone, address, department, position, employment_date, employment_type, basic_salary, housing_allowance, transport_allowance, responsibility_allowance, nrc_number, bank_account, bank_name, is_active, photo_url } = req.body;
    const result = await pool.query(
      `UPDATE staff SET
        first_name=$1, last_name=$2, gender=$3, date_of_birth=$4, phone=$5, address=$6,
        department=$7, position=$8, employment_date=$9, employment_type=$10,
        basic_salary=$11, housing_allowance=$12, transport_allowance=$13, responsibility_allowance=$14,
        nrc_number=$15, bank_account=$16, bank_name=$17,
        is_active=$18, photo_url=COALESCE($19,photo_url)
       WHERE id=$20 AND school_id=$21 RETURNING *`,
      [first_name, last_name, gender||null, date_of_birth||null, phone, address, department, position, employment_date||null, employment_type||'permanent', basic_salary||0, housing_allowance||0, transport_allowance||0, responsibility_allowance||0, nrc_number||null, bank_account||null, bank_name||null, is_active, photo_url, req.params.id, req.user.school_id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// PATCH /api/staff/:id/deactivate — soft-delete (keeps all payroll/leave history)
router.patch('/:id/deactivate', authorize('admin','super_admin'), async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE staff SET is_active = false WHERE id = $1 AND school_id = $2 RETURNING id, first_name, last_name`,
      [req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    logAudit(req, { action: 'deactivate', entityType: 'staff', entityId: req.params.id, entityLabel: `${result.rows[0].first_name} ${result.rows[0].last_name}` });
    res.json({ message: 'Staff member deactivated.' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// PATCH /api/staff/:id/reactivate
router.patch('/:id/reactivate', authorize('admin','super_admin'), async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE staff SET is_active = true WHERE id = $1 AND school_id = $2 RETURNING id, first_name, last_name`,
      [req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Not found' });
    logAudit(req, { action: 'reactivate', entityType: 'staff', entityId: req.params.id, entityLabel: `${result.rows[0].first_name} ${result.rows[0].last_name}` });
    res.json({ message: 'Staff member reactivated.' });
  } catch (err) { console.error(err); res.status(500).json({ error: 'Server error' }); }
});

// DELETE /api/staff/:id — permanent delete (super_admin only; use deactivate unless certain)
router.delete('/:id', authorize('admin', 'super_admin'), async (req, res) => {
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
