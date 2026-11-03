// Financial Authorization Test Suite
// Uses the backend's own pool so SSL/connection settings are identical.
// Creates temporary test users → runs HTTP checks → deletes them.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const http = require('http');
const bcrypt = require('bcryptjs');
const pool = require('./src/config/database');

const TEST_SCHOOL_ID = '00000000-dead-beef-0000-000000000001';
const TEST_PW = 'AuthTest@9999';
// Note: token minting uses jwt directly (see mintToken) to avoid the HTTP
// auth rate limiter after repeated test runs.

async function httpReq(method, urlPath, body, token) {
  return new Promise((resolve) => {
    const data = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: 'localhost', port: 5000,
      path: `/api${urlPath}`, method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
      },
    };
    const r = http.request(opts, (res) => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        let json; try { json = JSON.parse(raw); } catch { json = raw.slice(0, 80); }
        resolve({ status: res.statusCode, body: json });
      });
    });
    r.on('error', (e) => resolve({ status: 0, error: e.message }));
    if (data) r.write(data);
    r.end();
  });
}

// Sign a token directly — bypasses HTTP login and the rate limiter.
// The HTTP login endpoint is not what we're testing here; authorization
// middleware is. Signing directly also removes the bcrypt round-trip cost.
const jwt = require('jsonwebtoken');
async function mintToken(role) {
  const email = `authtest.${role}@authtest.internal`;
  const r = await pool.query(
    'SELECT id, school_id FROM users WHERE email = $1',
    [email]
  );
  if (!r.rows[0]) return null;
  const { id, school_id } = r.rows[0];
  return jwt.sign({ id, role, school_id }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

async function setup() {
  // Apply pending migrations that the backend needs to function
  await pool.query(`
    CREATE TABLE IF NOT EXISTS roles (
      id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id   UUID        NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      slug        TEXT        NOT NULL,
      label       TEXT        NOT NULL,
      base_portal TEXT        NOT NULL,
      is_system   BOOLEAN     NOT NULL DEFAULT false,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (school_id, slug)
    )
  `);
  console.log('  roles table ensured.');

  // add_loans_and_nhima.sql
  await pool.query(`
    ALTER TABLE payroll_items
      ADD COLUMN IF NOT EXISTS nhima_employee   DECIMAL(10,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS nhima_employer   DECIMAL(10,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS loan_deduction   DECIMAL(12,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS other_deductions DECIMAL(12,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS insufficient_pay BOOLEAN       DEFAULT FALSE
  `);
  await pool.query(`
    ALTER TABLE payroll_statutory_config
      ADD COLUMN IF NOT EXISTS nhima_rate DECIMAL(6,4) DEFAULT 0.01
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_loans (
      id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id             UUID NOT NULL REFERENCES schools(id),
      staff_id              UUID NOT NULL REFERENCES staff(id),
      loan_type             TEXT NOT NULL DEFAULT 'loan',
      purpose               TEXT,
      principal_amount      DECIMAL(12,2) NOT NULL,
      disbursed_amount      DECIMAL(12,2),
      disbursement_date     DATE,
      repayment_start_year  INT,
      repayment_start_month INT,
      installment_amount    DECIMAL(12,2) NOT NULL,
      total_repaid          DECIMAL(12,2) NOT NULL DEFAULT 0,
      outstanding_balance   DECIMAL(12,2) NOT NULL,
      status                TEXT NOT NULL DEFAULT 'pending_disbursement',
      authorized_by         UUID REFERENCES users(id),
      authorization_ref     TEXT,
      notes                 TEXT,
      created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by            UUID REFERENCES users(id),
      CONSTRAINT chk_loan_type   CHECK (loan_type IN ('loan','salary_advance')),
      CONSTRAINT chk_loan_status CHECK (status IN ('pending_disbursement','active','completed','suspended','cancelled'))
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_loan_ledger (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      loan_id         UUID NOT NULL REFERENCES staff_loans(id),
      school_id       UUID NOT NULL,
      payroll_run_id  UUID REFERENCES payroll_runs(id),
      payroll_item_id UUID REFERENCES payroll_items(id) ON DELETE SET NULL,
      entry_type      TEXT NOT NULL,
      amount          DECIMAL(12,2) NOT NULL,
      balance_before  DECIMAL(12,2) NOT NULL,
      balance_after   DECIMAL(12,2) NOT NULL,
      notes           TEXT,
      reference       TEXT,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by      UUID REFERENCES users(id),
      CONSTRAINT chk_entry_type CHECK (entry_type IN ('disbursement','repayment','reversal','adjustment')),
      CONSTRAINT uq_payroll_item_loan UNIQUE (payroll_item_id, loan_id)
    )
  `);
  console.log('  loans/NHIMA migration ensured.');

  const hash = await bcrypt.hash(TEST_PW, 10);

  // Minimal school insert — only columns that actually exist in schema
  await pool.query(`
    INSERT INTO schools (id, name) VALUES ($1, 'AuthTest School')
    ON CONFLICT (id) DO NOTHING
  `, [TEST_SCHOOL_ID]);

  // Built-in roles that the users CHECK constraint allows
  const roleList = ['super_admin', 'admin', 'finance', 'teacher', 'parent', 'librarian', 'admin_officer'];
  const ids = {};
  for (const role of roleList) {
    const email = `authtest.${role}@authtest.internal`;
    const r = await pool.query(`
      INSERT INTO users (email, password_hash, role, school_id, is_active)
      VALUES ($1, $2, $3, $4, true)
      ON CONFLICT (email) DO UPDATE SET password_hash=$2, role=$3, school_id=$4, is_active=true
      RETURNING id
    `, [email, hash, role, TEST_SCHOOL_ID]);
    ids[role] = r.rows[0].id;
  }

  // NOTE: base_portal='admin' bypass test requires the roles migration (add_roles.sql).
  // admin_officer still proves authorizeFinance denies by role (not portal).

  return ids;
}

async function teardown() {
  await pool.query(`DELETE FROM users WHERE email LIKE 'authtest.%@authtest.internal'`);
  await pool.query(`DELETE FROM schools WHERE id=$1`, [TEST_SCHOOL_ID]);
}

async function run() {
  console.log('=== Financial Authorization Test Suite ===\n');

  console.log('Setting up test users…');
  await setup();
  console.log('Test users created.\n');

  // Mint tokens directly — avoids rate-limiter on the HTTP login endpoint.
  const roleList = ['super_admin', 'admin', 'finance', 'teacher', 'parent', 'librarian', 'admin_officer'];
  const tk = {};
  for (const role of roleList) {
    tk[role] = await mintToken(role);
    console.log(`  ${role}: token ${tk[role] ? 'OK' : 'FAILED (user not found)'}`);
  }
  console.log();

  let pass = 0, fail = 0;

  function check(endpoint, role, expected, actual, note) {
    const ok = Array.isArray(expected) ? expected.includes(actual) : actual === expected;
    ok ? pass++ : fail++;
    const exp = Array.isArray(expected) ? `one of [${expected.join(',')}]` : expected;
    console.log(`${ok ? '✓' : '✗'} [${role.padEnd(13)}] ${endpoint} → expected ${exp}, got ${actual}${note ? '  (' + note + ')' : ''}`);
  }

  console.log('--- Results ---');

  // ── 1. Unauthenticated ────────────────────────────────────────────────────
  { const r = await httpReq('GET', '/fees/summary', null, null);
    check('/fees/summary',        'unauthenticated', 401, r.status); }

  // ── 2. GET /fees/summary ──────────────────────────────────────────────────
  for (const role of ['finance', 'admin', 'super_admin']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/fees/summary', null, tk[role]);
    check('/fees/summary',        role, 200, r.status, 'financial role → allowed');
  }
  // admin_officer has base_portal='admin' via roles table but role NOT in FINANCIAL_ROLES
  for (const role of ['teacher', 'parent', 'librarian', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/fees/summary', null, tk[role]);
    check('/fees/summary',        role, 403, r.status, 'non-financial → denied');
  }

  // ── 3. GET /fees/invoices ─────────────────────────────────────────────────
  for (const role of ['finance', 'admin']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/fees/invoices', null, tk[role]);
    check('/fees/invoices',       role, 200, r.status);
  }
  for (const role of ['teacher', 'parent', 'librarian', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/fees/invoices', null, tk[role]);
    check('/fees/invoices',       role, 403, r.status);
  }

  // ── 4. GET /fees/structures ───────────────────────────────────────────────
  for (const role of ['finance', 'admin']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/fees/structures', null, tk[role]);
    check('/fees/structures',     role, 200, r.status);
  }
  for (const role of ['teacher', 'parent', 'librarian', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/fees/structures', null, tk[role]);
    check('/fees/structures',     role, 403, r.status);
  }

  // ── 5. GET /payroll (list runs) ───────────────────────────────────────────
  for (const role of ['finance', 'admin', 'super_admin']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/payroll', null, tk[role]);
    check('GET /payroll',         role, 200, r.status);
  }
  for (const role of ['teacher', 'parent', 'librarian', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/payroll', null, tk[role]);
    check('GET /payroll',         role, 403, r.status, 'payroll restricted');
  }

  // ── 6. GET /accounts/accounts (CoA list) ─────────────────────────────────
  // Router mounted at /api/accounts; inner route is /accounts → /api/accounts/accounts
  for (const role of ['finance', 'admin']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/accounts/accounts', null, tk[role]);
    check('GET /accounts/accounts', role, 200, r.status);
  }
  for (const role of ['teacher', 'parent', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/accounts/accounts', null, tk[role]);
    check('GET /accounts/accounts', role, 403, r.status);
  }

  // ── 7. GET /reports/overview ──────────────────────────────────────────────
  for (const role of ['finance', 'admin']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/reports/overview', null, tk[role]);
    check('GET /reports/overview',role, 200, r.status);
  }
  for (const role of ['teacher', 'parent', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/reports/overview', null, tk[role]);
    check('GET /reports/overview',role, 403, r.status);
  }

  // ── 8. GET /zra/status ────────────────────────────────────────────────────
  for (const role of ['finance', 'admin']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/zra/status', null, tk[role]);
    check('GET /zra/status',      role, 200, r.status);
  }
  for (const role of ['teacher', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/zra/status', null, tk[role]);
    check('GET /zra/status',      role, 403, r.status);
  }

  // ── 9. GET /dashboard/admin — financial fields conditional ────────────────
  for (const role of ['admin', 'super_admin']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/dashboard/admin', null, tk[role]);
    check('GET /dashboard/admin', role, 200, r.status);
    const hasFinancials = r.body && 'total_billed' in r.body;
    console.log(`     → ${role} financial fields present: ${hasFinancials} (should be true)`);
  }
  // Teacher gets 403 from dashboard/admin authorize middleware
  for (const role of ['teacher', 'librarian']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/dashboard/admin', null, tk[role]);
    check('GET /dashboard/admin', role, 403, r.status);
  }

  // ── 10. POST /payments/lenco/initiate — teacher/librarian denied ──────────
  const dummyBody = { invoice_id: '00000000-0000-0000-0000-000000000099', phone: '260970000000', amount: 100 };
  for (const role of ['teacher', 'librarian', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('POST', '/payments/lenco/initiate', dummyBody, tk[role]);
    check('POST /lenco/initiate', role, 403, r.status, 'non-payment role denied');
  }
  // parent & finance allowed through to logic (will get 404 for unknown invoice — not 403)
  for (const role of ['parent', 'finance']) {
    if (!tk[role]) continue;
    const r = await httpReq('POST', '/payments/lenco/initiate', dummyBody, tk[role]);
    check('POST /lenco/initiate', role, [400, 404, 200, 201], r.status, 'payment role: not 403');
  }

  // ── 11. GET /payments/lenco/status/:id — teacher denied ──────────────────
  const fakeTxId = '00000000-0000-0000-0000-000000000099';
  for (const role of ['teacher', 'librarian', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', `/payments/lenco/status/${fakeTxId}`, null, tk[role]);
    check('GET /lenco/status/:id',role, 403, r.status, 'non-payment role denied');
  }
  for (const role of ['finance', 'parent']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', `/payments/lenco/status/${fakeTxId}`, null, tk[role]);
    check('GET /lenco/status/:id',role, 404, r.status, 'tx not found — not 403');
  }

  // ── 12. GET /loans — financial roles only ────────────────────────────────
  for (const role of ['finance', 'admin', 'super_admin']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/loans', null, tk[role]);
    check('GET /loans',           role, 200, r.status);
  }
  for (const role of ['teacher', 'parent', 'librarian', 'admin_officer']) {
    if (!tk[role]) continue;
    const r = await httpReq('GET', '/loans', null, tk[role]);
    check('GET /loans',           role, 403, r.status);
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===\n`);

  await teardown();
  console.log('Test users cleaned up.');
  await pool.end();
  process.exit(fail > 0 ? 1 : 0);
}

run().catch(async (err) => {
  console.error('\nFATAL:', err.message);
  await teardown().catch(() => {});
  await pool.end().catch(() => {});
  process.exit(1);
});
