const router = require('express').Router();
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { Resend } = require('resend');
const { FIREBASE_CONFIGURED } = require('../utils/storage');

// GET /api/health/detailed — admin-only comprehensive health check
router.get('/detailed', authenticate, authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  const start = Date.now();
  const checks = [];

  // ── 1. Database connectivity ──────────────────────────────────────────────
  try {
    const t0 = Date.now();
    await pool.query('SELECT 1');
    checks.push({ name: 'Database', status: 'ok', detail: `Connected (${Date.now() - t0}ms)` });
  } catch (err) {
    checks.push({ name: 'Database', status: 'error', detail: err.message });
  }

  // ── 2. Key table record counts ────────────────────────────────────────────
  const tables = [
    { key: 'students',       label: 'Students',       col: 'school_id' },
    { key: 'staff',          label: 'Staff',           col: 'school_id' },
    { key: 'users',          label: 'Users',           col: 'school_id' },
    { key: 'classes',        label: 'Classes',         col: 'school_id' },
    { key: 'academic_years', label: 'Academic Years',  col: 'school_id' },
    { key: 'schools',        label: 'School Record',   col: 'id' },
  ];

  for (const { key, label, col } of tables) {
    try {
      const r = await pool.query(`SELECT COUNT(*) FROM ${key} WHERE ${col} = $1`, [req.user.school_id]);
      checks.push({ name: label, status: 'ok', detail: `${r.rows[0].count} record(s)` });
    } catch (err) {
      checks.push({ name: label, status: 'error', detail: err.message });
    }
  }

  // ── 3. Academic year / term configuration ─────────────────────────────────
  try {
    const yr = await pool.query('SELECT COUNT(*) FROM academic_years WHERE school_id=$1 AND is_current=true', [req.user.school_id]);
    const currentYears = parseInt(yr.rows[0].count);
    if (currentYears === 1) {
      const termRes = await pool.query(
        `SELECT COUNT(*) FROM terms t
         JOIN academic_years ay ON ay.id = t.academic_year_id
         WHERE ay.school_id=$1 AND ay.is_current=true AND t.is_current=true`,
        [req.user.school_id]
      );
      const currentTerms = parseInt(termRes.rows[0].count);
      checks.push({
        name: 'Academic Year',
        status: currentTerms >= 1 ? 'ok' : 'warn',
        detail: currentTerms >= 1 ? 'Current year + term set' : 'No current term set',
      });
    } else {
      checks.push({
        name: 'Academic Year',
        status: currentYears === 0 ? 'warn' : 'warn',
        detail: currentYears === 0 ? 'No current academic year set' : `${currentYears} years marked current (should be 1)`,
      });
    }
  } catch (err) {
    checks.push({ name: 'Academic Year', status: 'error', detail: err.message });
  }

  // ── 4. Fee structures ─────────────────────────────────────────────────────
  try {
    const r = await pool.query('SELECT COUNT(*) FROM fee_structures WHERE school_id=$1', [req.user.school_id]);
    const count = parseInt(r.rows[0].count);
    checks.push({ name: 'Fee Structures', status: count > 0 ? 'ok' : 'warn', detail: `${count} structure(s) configured` });
  } catch (err) {
    checks.push({ name: 'Fee Structures', status: 'error', detail: err.message });
  }

  // ── 5. Email service ──────────────────────────────────────────────────────
  if (process.env.RESEND_API_KEY) {
    try {
      const resend = new Resend(process.env.RESEND_API_KEY);
      const { data, error } = await resend.domains.list();
      if (error) throw new Error(error.message);
      checks.push({ name: 'Email (Resend)', status: 'ok', detail: `API key valid, ${(data?.data || []).length} domain(s)` });
    } catch (err) {
      checks.push({ name: 'Email (Resend)', status: 'warn', detail: `Key present but: ${err.message}` });
    }
  } else if (process.env.SMTP_HOST) {
    checks.push({ name: 'Email (SMTP)', status: 'ok', detail: `${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587}` });
  } else {
    checks.push({ name: 'Email', status: 'warn', detail: 'No email provider configured — password reset emails will not send' });
  }

  // ── 6. Environment variables ──────────────────────────────────────────────
  const envChecks = [
    { key: 'DATABASE_URL',   label: 'Database URL' },
    { key: 'JWT_SECRET',     label: 'JWT Secret' },
    { key: 'FRONTEND_URL',   label: 'Frontend URL' },
  ];
  for (const { key, label } of envChecks) {
    const present = !!process.env[key];
    checks.push({ name: label, status: present ? 'ok' : 'error', detail: present ? 'Set' : 'Missing — required' });
  }

  const optionalEnv = [
    { key: 'RESEND_API_KEY',     label: 'Resend API Key' },
    { key: 'PARENT_PORTAL_URL',  label: 'Parent Portal URL' },
    { key: 'STORAGE_BUCKET',     label: 'Storage Bucket' },
    { key: 'ZRA_CLIENT_ID',      label: 'ZRA Client ID' },
  ];
  for (const { key, label } of optionalEnv) {
    const present = !!process.env[key];
    checks.push({ name: label, status: present ? 'ok' : 'warn', detail: present ? 'Set' : 'Not configured (optional)' });
  }

  // ── 7. Recent audit logs (proves auth middleware working) ─────────────────
  try {
    const r = await pool.query(
      'SELECT COUNT(*) FROM audit_logs WHERE school_id=$1 AND created_at > NOW() - INTERVAL \'7 days\'',
      [req.user.school_id]
    );
    checks.push({ name: 'Audit Logs', status: 'ok', detail: `${r.rows[0].count} event(s) in last 7 days` });
  } catch (err) {
    checks.push({ name: 'Audit Logs', status: 'warn', detail: `Table may not exist: ${err.message}` });
  }

  // ── 8. Recent errors in system (maintenance log) ──────────────────────────
  try {
    const r = await pool.query(
      `SELECT COUNT(*) FROM maintenance_requests WHERE school_id=$1 AND priority='urgent' AND status IN ('open','in_progress')`,
      [req.user.school_id]
    );
    const urgent = parseInt(r.rows[0].count);
    checks.push({ name: 'Urgent Maintenance', status: urgent > 0 ? 'warn' : 'ok', detail: urgent > 0 ? `${urgent} urgent open request(s)` : 'No urgent open requests' });
  } catch {
    // table may not exist — skip silently
  }

  const summary = {
    ok:    checks.filter(c => c.status === 'ok').length,
    warn:  checks.filter(c => c.status === 'warn').length,
    error: checks.filter(c => c.status === 'error').length,
    total: checks.length,
    durationMs: Date.now() - start,
  };

  res.json({ summary, checks, checkedAt: new Date().toISOString() });
});

// GET /api/health — public ping
router.get('/', (req, res) => res.json({ status: 'ok', time: new Date(), private_storage_ready: FIREBASE_CONFIGURED, email_provider_ready: !!(process.env.RESEND_API_KEY || process.env.SMTP_HOST) }));

module.exports = router;
