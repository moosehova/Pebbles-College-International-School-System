/**
 * Tests for employee-level statutory deduction controls.
 *
 * Covers:
 * - payrollEngine.computePayrollItem with napsa_enabled / nhima_enabled flags
 *   (each contract switch controls both employee and employer contribution lines)
 * - GET /api/payroll/staff/:id/overrides  (view, auth, school scoping)
 * - PUT /api/payroll/staff/:id/overrides  (update, audit, RBAC, mandatory reason)
 * - No-op behaviour: timestamps must not change
 * - POST /api/payroll/generate respecting per-employee overrides
 * - PAYE remains based on full gross regardless of NAPSA/NHIMA toggles
 * - Employer contribution lines and SDL/CTC totals in generated payroll
 * - Historical processed payroll immutability
 */

// This isolated test suite opts into testing documented NAPSA exception approvals.
// Production remains locked unless its compliance process explicitly enables them.
const originalNapsaConfirmation = process.env.NAPSA_EXEMPTIONS_APPROVED;
process.env.NAPSA_EXEMPTIONS_APPROVED = 'true';

const bcrypt      = require('bcryptjs');
const { app, loginAsAdmin, extractCookie, waitForMigrations } = require('./helpers');
const request     = require('supertest');
const pool        = require('../src/config/database');
const { computePayrollItem, calculatePAYE, FALLBACK_CONFIG } = require('../src/utils/payrollEngine');

let agent, csrfToken, adminUserId;
let teacherAgent, teacherCsrfToken, teacherUserId;
let schoolId, staffId1, staffId2;

// Accumulates every payroll_run id created by this suite so the outer afterAll
// can delete only those exact rows — never a broad year/month sweep.
const createdRunIds = [];

beforeAll(async () => {
  await waitForMigrations();
  ({ agent, csrfToken, user: { id: adminUserId } = {} } = await loginAsAdmin());

  // Also capture adminUserId robustly if the login response doesn't expose it
  if (!adminUserId) {
    const r = await pool.query(
      "SELECT id FROM users WHERE email='admin@pebblescollege.edu.zm' LIMIT 1"
    );
    adminUserId = r.rows[0]?.id;
  }

  const schoolRes = await pool.query('SELECT id FROM schools LIMIT 1');
  schoolId = schoolRes.rows[0]?.id;
  if (!schoolId) throw new Error('No school found in test DB');

  const s1 = await pool.query(`
    INSERT INTO staff (school_id, first_name, last_name, staff_number, employment_type, is_active, basic_salary)
    VALUES ($1, 'Override', 'TestOne', 'OVR001', 'permanent', true, 10000)
    RETURNING id
  `, [schoolId]);
  staffId1 = s1.rows[0].id;

  const s2 = await pool.query(`
    INSERT INTO staff (school_id, first_name, last_name, staff_number, employment_type, is_active, basic_salary)
    VALUES ($1, 'Override', 'TestTwo', 'OVR002', 'permanent', true, 8000)
    RETURNING id
  `, [schoolId]);
  staffId2 = s2.rows[0].id;

  // Create a teacher user to test RBAC
  const passwordHash = await bcrypt.hash('Teacher@Test1234', 10);
  const teacherRes = await pool.query(`
    INSERT INTO users (school_id, email, password_hash, role, is_active)
    VALUES ($1, 'override.teacher.test@pebblescollege.edu.zm', $2, 'teacher', true)
    RETURNING id
  `, [schoolId, passwordHash]);
  teacherUserId = teacherRes.rows[0].id;

  teacherAgent = request.agent(app);
  const tLogin = await teacherAgent.post('/api/auth/login').send({
    email:    'override.teacher.test@pebblescollege.edu.zm',
    password: 'Teacher@Test1234',
  });
  teacherCsrfToken = extractCookie(tLogin, 'csrfToken');
}, 60000);

afterAll(async () => {
  // Delete only the exact payroll run IDs created by this suite (items first, FK order).
  // No broad staff-based or period-based sweeps — only rows this suite created.
  for (const runId of createdRunIds) {
    await pool.query('DELETE FROM payroll_items WHERE payroll_run_id=$1', [runId]);
    await pool.query('DELETE FROM payroll_runs WHERE id=$1', [runId]);
  }
  if (schoolId) {
    await pool.query(
      'DELETE FROM payroll_statutory_config_audit WHERE school_id=$1 AND tax_year=$2',
      [schoolId, 2099]
    );
    await pool.query(
      'DELETE FROM payroll_statutory_config WHERE school_id=$1 AND year=$2',
      [schoolId, 2099]
    );
  }
  if (staffId1)      await pool.query('DELETE FROM staff WHERE id=$1',  [staffId1]);
  if (staffId2)      await pool.query('DELETE FROM staff WHERE id=$1',  [staffId2]);
  if (teacherUserId) await pool.query('DELETE FROM users WHERE id=$1',  [teacherUserId]);
  if (originalNapsaConfirmation === undefined) delete process.env.NAPSA_EXEMPTIONS_APPROVED;
  else process.env.NAPSA_EXEMPTIONS_APPROVED = originalNapsaConfirmation;
});

// ─── payrollEngine unit tests ──────────────────────────────────────────────────

describe('payrollEngine.computePayrollItem — statutory override options', () => {
  const gross  = 10000;
  const config = FALLBACK_CONFIG;

  test('all enabled: standard NAPSA, NHIMA, PAYE apply', () => {
    const r = computePayrollItem(gross, config, { napsa_enabled: true, nhima_enabled: true });
    expect(r.napsa_employee).toBeGreaterThan(0);
    expect(r.napsa_employer).toBeGreaterThan(0);
    expect(r.nhima_employee).toBeGreaterThan(0);
    expect(r.nhima_employer).toBeGreaterThan(0);
    expect(r.paye_tax).toBeGreaterThan(0);
    expect(r.net_salary).toBeLessThan(gross);
  });

  test('NAPSA employee deduction does not reduce PAYE on full chargeable gross', () => {
    const withNapsa    = computePayrollItem(gross, config, { napsa_enabled: true,  nhima_enabled: true });
    const withoutNapsa = computePayrollItem(gross, config, { napsa_enabled: false, nhima_enabled: true });

    expect(withNapsa.napsa_employee).toBeGreaterThan(0);
    expect(withoutNapsa.napsa_employee).toBe(0);
    // The reference calculation ties both NAPSA sides to the contract switch.
    expect(withoutNapsa.napsa_employer).toBe(0);
    expect(withNapsa.napsa_employer).toBeGreaterThan(0);
    // PAYE must be the same regardless of NAPSA and must equal tax on full gross.
    const expectedPaye = calculatePAYE(gross, config.paye_bands);
    expect(withNapsa.paye_tax).toBeCloseTo(expectedPaye, 2);
    expect(withoutNapsa.paye_tax).toBeCloseTo(expectedPaye, 2);
    // PAYE remains fixed; the NAPSA contract switch changes NAPSA and related net pay.
    expect(withoutNapsa.net_salary - withNapsa.net_salary)
      .toBeCloseTo(withNapsa.napsa_employee, 2);
  });

  test('nhima_enabled=false: both NHIMA sides are 0, PAYE unchanged', () => {
    const withNhima    = computePayrollItem(gross, config, { napsa_enabled: true, nhima_enabled: true });
    const withoutNhima = computePayrollItem(gross, config, { napsa_enabled: true, nhima_enabled: false });

    expect(withoutNhima.nhima_employee).toBe(0);
    expect(withoutNhima.nhima_employer).toBe(0);
    expect(withNhima.nhima_employer).toBeGreaterThan(0);
    expect(withoutNhima.net_salary).toBeGreaterThan(withNhima.net_salary);
    // NHIMA does not affect taxable income
    expect(withoutNhima.paye_tax).toBeCloseTo(withNhima.paye_tax, 2);
  });

  test('both disabled: both NAPSA and NHIMA sides are zero while PAYE and SDL remain', () => {
    const allOff = computePayrollItem(gross, config, { napsa_enabled: false, nhima_enabled: false });

    expect(allOff.napsa_employee).toBe(0);
    expect(allOff.nhima_employee).toBe(0);
    expect(allOff.napsa_employer).toBe(0);
    expect(allOff.nhima_employer).toBe(0);
    expect(allOff.employer_sdl).toBeGreaterThan(0);
    // PAYE stays based on full gross even when both employee deductions are off.
    const allOn = computePayrollItem(gross, config, { napsa_enabled: true, nhima_enabled: true });
    expect(allOff.paye_tax).toBeCloseTo(allOn.paye_tax, 2);
    expect(allOff.paye_tax).toBeCloseTo(calculatePAYE(gross, config.paye_bands), 2);
  });

  test('default options (no override args): behaves identically to all-enabled', () => {
    const defaults = computePayrollItem(gross, config);
    const explicit  = computePayrollItem(gross, config, { napsa_enabled: true, nhima_enabled: true });
    expect(defaults).toEqual(explicit);
  });

  test('loan deduction still works with napsa disabled', () => {
    const r = computePayrollItem(gross, config, { napsa_enabled: false, nhima_enabled: true, loanDeduction: 500 });
    expect(r.loan_deduction).toBe(500);
    expect(r.net_salary).toBe(parseFloat(r.net_salary.toFixed(2)));
  });
});

// ─── Year-versioned statutory configuration ────────────────────────────────────

describe('GET /api/payroll/statutory-config — exact tax-year versions', () => {
  test('returns the 2026 four-band schedule and the provisional 2027 five-band schedule', async () => {
    const config2026 = await agent.get('/api/payroll/statutory-config').query({ year: 2026 });
    expect(config2026.status).toBe(200);
    expect(config2026.body.isFallback).toBe(false);
    expect(config2026.body.taxYear).toBe(2026);
    expect(config2026.body.nhima_basis).toBe('BASIC');
    expect(config2026.body.paye_bands).toHaveLength(4);
    expect(config2026.body.paye_bands[3].rate).toBe(0.37);

    const config2027 = await agent.get('/api/payroll/statutory-config').query({ taxYear: 2027 });
    expect(config2027.status).toBe(200);
    expect(config2027.body.isFallback).toBe(false);
    expect(config2027.body.taxYear).toBe(2027);
    expect(config2027.body.nhima_basis).toBe('GROSS');
    expect(config2027.body.is_provisional).toBe(true);
    expect(Number(config2027.body.napsa_earnings_ceiling)).toBe(37236);
    expect(config2027.body.paye_bands).toHaveLength(5);
    expect(Number(config2027.body.paye_bands[3].upTo)).toBe(37000);
    expect(Number(config2027.body.paye_bands[4].rate)).toBe(0.395);
  });
});

// ─── API: update a future statutory configuration ─────────────────────────────

describe('PUT /api/payroll/statutory-config', () => {
  test('saves editable future-year bands, NAPSA ceiling, NHIMA basis and SDL with an audit record', async () => {
    const payload = {
      taxYear: 2099,
      napsa_rate: 0.05,
      napsa_earnings_ceiling: 36000,
      nhima_rate: 0.01,
      nhima_basis: 'GROSS',
      sdl_rate: 0.005,
      effective_from: '2099-01-01',
      is_provisional: true,
      paye_bands: [
        { upTo: 5100, rate: 0 },
        { upTo: 7100, rate: 0.20 },
        { upTo: 9200, rate: 0.30 },
        { upTo: 37000, rate: 0.37 },
        { upTo: null, rate: 0.395 },
      ],
      notes: 'Integration test: future year statutory rates',
    };

    const saved = await agent
      .put('/api/payroll/statutory-config')
      .set('x-csrf-token', csrfToken)
      .send(payload);

    expect(saved.status).toBe(200);
    expect(Number(saved.body.napsa_earnings_ceiling)).toBe(36000);
    expect(Number(saved.body.napsa_ceiling)).toBe(1800);
    expect(saved.body.nhima_basis).toBe('GROSS');
    expect(Number(saved.body.sdl_rate)).toBe(0.005);
    expect(saved.body.paye_bands).toHaveLength(5);
    expect(saved.body.is_provisional).toBe(true);

    const loaded = await agent.get('/api/payroll/statutory-config').query({ taxYear: 2099 });
    expect(loaded.status).toBe(200);
    expect(loaded.body.taxYear).toBe(2099);
    expect(loaded.body.nhima_basis).toBe('GROSS');
    expect(loaded.body.isFallback).toBe(false);

    const audit = await pool.query(
      'SELECT previous_config, new_config, reason FROM payroll_statutory_config_audit WHERE school_id=$1 AND tax_year=$2 ORDER BY changed_at DESC LIMIT 1',
      [schoolId, 2099]
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].previous_config).toBeNull();
    expect(audit.rows[0].new_config.nhima_basis).toBe('GROSS');
    expect(audit.rows[0].reason).toBe(payload.notes);
  });

  test('rejects malformed progressive PAYE band thresholds', async () => {
    const response = await agent
      .put('/api/payroll/statutory-config')
      .set('x-csrf-token', csrfToken)
      .send({
        taxYear: 2099,
        napsa_rate: 0.05,
        napsa_earnings_ceiling: 36000,
        paye_bands: [
          { upTo: 7100, rate: 0.20 },
          { upTo: 5100, rate: 0 },
          { upTo: null, rate: 0.395 },
        ],
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/upper limits/i);
  });
});

// ─── API: GET overrides ───────────────────────────────────────────────────────

describe('GET /api/payroll/staff/:id/overrides', () => {
  test('returns defaults (enabled=true) for a new staff member', async () => {
    const res = await agent.get(`/api/payroll/staff/${staffId1}/overrides`);
    expect(res.status).toBe(200);
    expect(res.body.overrides.napsa_enabled).toBe(true);
    expect(res.body.overrides.nhima_enabled).toBe(true);
    expect(res.body.overrides.paye_enabled).toBe(true);
    expect(Array.isArray(res.body.audit)).toBe(true);
  });

  test('returns 404 for a staff ID not belonging to this school', async () => {
    const res = await agent.get('/api/payroll/staff/00000000-0000-0000-0000-000000000000/overrides');
    expect(res.status).toBe(404);
  });

  test('requires authentication', async () => {
    const res = await request(app).get(`/api/payroll/staff/${staffId1}/overrides`);
    expect(res.status).toBe(401);
  });
});

// ─── API: PUT overrides ───────────────────────────────────────────────────────
//
// State progression through this describe (staffId1 starts napsa=T, nhima=T):
//   1. disable NAPSA           → napsa=F
//   2. disable NHIMA (staffId2)
//   3. no-op napsa=F           → no change, no reason needed
//   4. reject empty reason     → no change (stays napsa=F)
//   5. reject whitespace reason→ no change (stays napsa=F)
//   6. re-enable NAPSA         → napsa=T
//   7-11. validation checks    → no state change
//   12. teacher RBAC           → no state change
//   13. no-op timestamp check  → no state change (napsa=T, no-op)

describe('PUT /api/payroll/staff/:id/overrides', () => {
  test('NAPSA contract toggle works independently of the legacy global environment flag', async () => {
    delete process.env.NAPSA_EXEMPTIONS_APPROVED;
    try {
      const current = await agent.get(`/api/payroll/staff/${staffId1}/overrides`);
      expect(current.status).toBe(200);
      expect(current.body.overrides.napsa_enabled).toBe(true);
      expect(current.body.overrides.napsa_exemption_locked).toBe(false);

      const disabled = await agent
        .put(`/api/payroll/staff/${staffId1}/overrides`)
        .set('x-csrf-token', csrfToken)
        .send({ napsa_enabled: false, reason: 'Test contract-level employee NAPSA switch' });
      expect(disabled.status).toBe(200);
      expect(disabled.body.overrides.napsa_enabled).toBe(false);

      const reenabled = await agent
        .put(`/api/payroll/staff/${staffId1}/overrides`)
        .set('x-csrf-token', csrfToken)
        .send({ napsa_enabled: true, reason: 'Restore test employee NAPSA setting' });
      expect(reenabled.status).toBe(200);
      expect(reenabled.body.overrides.napsa_enabled).toBe(true);
    } finally {
      process.env.NAPSA_EXEMPTIONS_APPROVED = 'true';
    }
  });

  test('disables NAPSA and records audit entry', async () => {
    const res = await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: false, reason: 'Test: exempt from NAPSA' });

    expect(res.status).toBe(200);
    expect(res.body.overrides.napsa_enabled).toBe(false);
    expect(res.body.overrides.nhima_enabled).toBe(true);
    expect(res.body.overrides.paye_enabled).toBe(true);

    const auditRes = await agent.get(`/api/payroll/staff/${staffId1}/overrides`);
    expect(auditRes.body.audit.length).toBeGreaterThan(0);
    const entry = auditRes.body.audit[0];
    expect(entry.deduction_type).toBe('napsa');
    expect(entry.previous_value).toBe(true);
    expect(entry.new_value).toBe(false);
    expect(entry.reason).toBe('Test: exempt from NAPSA');
  });

  test('actor is derived from the authenticated session, not client input', async () => {
    // adminUserId must be set — if the beforeAll login failed this test must fail, not skip
    expect(adminUserId).toBeDefined();
    const r = await pool.query(
      'SELECT changed_by FROM staff_statutory_override_audit WHERE staff_id=$1 ORDER BY changed_at DESC LIMIT 1',
      [staffId1]
    );
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows[0].changed_by).toBe(adminUserId);
  });

  test('disables NHIMA independently without affecting NAPSA', async () => {
    const res = await agent
      .put(`/api/payroll/staff/${staffId2}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ nhima_enabled: false, reason: 'Test: NHIMA exempt' });

    expect(res.status).toBe(200);
    expect(res.body.overrides.nhima_enabled).toBe(false);
    expect(res.body.overrides.napsa_enabled).toBe(true);
  });

  test('no-op when value already matches — reason is NOT required', async () => {
    // staffId1 already has napsa_enabled=false from previous test
    const res = await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: false });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/no changes/i);
  });

  test('rejects empty string reason when value would change', async () => {
    // staffId1 napsa is false; sending true is a real change that requires a reason
    const res = await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: true, reason: '' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/reason/i);
  });

  test('rejects whitespace-only reason when value would change', async () => {
    const res = await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: true, reason: '   ' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/reason/i);
  });

  test('re-enables NAPSA with valid reason and writes a second audit entry', async () => {
    const res = await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: true, reason: 'Reinstated' });

    expect(res.status).toBe(200);
    expect(res.body.overrides.napsa_enabled).toBe(true);

    const auditRes = await agent.get(`/api/payroll/staff/${staffId1}/overrides`);
    expect(auditRes.body.audit.length).toBeGreaterThanOrEqual(2);
  });

  test('rejects PAYE toggle attempt', async () => {
    const res = await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ paye_enabled: false });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/paye/i);
  });

  test('rejects non-boolean value', async () => {
    const res = await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: 'yes' });

    expect(res.status).toBe(400);
  });

  test('rejects empty body (no deduction specified)', async () => {
    const res = await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({});

    expect(res.status).toBe(400);
  });

  test('returns 404 for unknown staff', async () => {
    const res = await agent
      .put('/api/payroll/staff/00000000-0000-0000-0000-000000000000/overrides')
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: false, reason: 'Should not reach DB' });

    expect(res.status).toBe(404);
  });

  test('requires authentication', async () => {
    const res = await request(app)
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .send({ napsa_enabled: false });
    expect(res.status).toBe(401);
  });

  test('teacher role cannot update overrides (403)', async () => {
    const res = await teacherAgent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', teacherCsrfToken)
      .send({ napsa_enabled: false, reason: 'Should be blocked' });

    expect(res.status).toBe(403);
  });

  test('no-op does not update the updated_at timestamp', async () => {
    // staffId1 is currently napsa=true; a no-op must leave updated_at untouched
    const before = await pool.query(
      'SELECT updated_at FROM staff_statutory_overrides WHERE staff_id=$1',
      [staffId1]
    );

    await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: true }); // same value → no-op

    const after = await pool.query(
      'SELECT updated_at FROM staff_statutory_overrides WHERE staff_id=$1',
      [staffId1]
    );

    // Both queries must return exactly one row; if either fails the test fails,
    // which is the desired outcome (the row must exist for the guard to be meaningful).
    expect(before.rows).toHaveLength(1);
    expect(after.rows).toHaveLength(1);
    expect(after.rows[0].updated_at).toEqual(before.rows[0].updated_at);
  });
});

// ─── Payroll generate respects overrides ─────────────────────────────────────

describe('POST /api/payroll/generate — per-employee overrides', () => {
  const TEST_MONTH = 11;
  const TEST_YEAR  = 2089;

  // Tracks the run created by the currently running test so afterEach can
  // delete that exact row — never a broad year/month sweep.
  let currentRunId = null;

  afterEach(async () => {
    if (currentRunId) {
      await pool.query('DELETE FROM payroll_items WHERE payroll_run_id=$1', [currentRunId]);
      await pool.query('DELETE FROM payroll_runs WHERE id=$1', [currentRunId]);
      currentRunId = null;
    }
  });

  test('generates payroll respecting NAPSA-disabled override for one employee', async () => {
    // Set known state: staffId1 NAPSA off, staffId2 NAPSA on
    await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: false, reason: 'Generate test: disable NAPSA for staffId1' });

    // staffId2 napsa is true already (this is a no-op, no reason needed)
    await agent
      .put(`/api/payroll/staff/${staffId2}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: true });

    const genRes = await agent
      .post('/api/payroll/generate')
      .set('x-csrf-token', csrfToken)
      .send({ month: TEST_MONTH, year: TEST_YEAR });

    expect(genRes.status).toBe(200);
    const runId = genRes.body.run?.id || genRes.body.id;
    currentRunId = runId;
    createdRunIds.push(runId);

    const runSnapshotRes = await pool.query(
      'SELECT statutory_config_snapshot FROM payroll_runs WHERE id=$1',
      [runId]
    );
    expect(runSnapshotRes.rows).toHaveLength(1);
    expect(runSnapshotRes.rows[0].statutory_config_snapshot.taxYear).toBe(TEST_YEAR);

    const itemsRes = await pool.query(
      'SELECT * FROM payroll_items WHERE payroll_run_id=$1',
      [runId]
    );

    const item1 = itemsRes.rows.find(r => r.staff_id === staffId1);
    const item2 = itemsRes.rows.find(r => r.staff_id === staffId2);

    // Both employees must be present — conditional guards are not acceptable here.
    expect(item1).toBeDefined();
    expect(item2).toBeDefined();
    expect(parseFloat(item1.napsa_employee)).toBe(0);
    expect(parseFloat(item2.napsa_employee)).toBeGreaterThan(0);

    // Generated PAYE must equal the progressive tax on each employee's full
    // gross salary, without subtracting NAPSA or NHIMA employee contributions.
    const configRes = await pool.query(
      'SELECT paye_bands FROM payroll_statutory_config WHERE school_id=$1 AND year <= $2 ORDER BY year DESC LIMIT 1',
      [schoolId, TEST_YEAR]
    );
    const payeBands = configRes.rows[0]?.paye_bands || FALLBACK_CONFIG.paye_bands;
    for (const item of [item1, item2]) {
      expect(parseFloat(item.paye_tax)).toBeCloseTo(
        calculatePAYE(parseFloat(item.gross_salary), payeBands),
        2
      );
    }
  });

  test('employee statutory overrides apply when the selected contract starts after the payroll period', async () => {
    await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({
        napsa_enabled: false,
        nhima_enabled: false,
        reason: 'Regression: employee statutory exemptions apply independently of contract effective date',
      });

    // Simulate a newly issued contract that starts after the payroll month.
    // The payroll-period contract lookup will therefore return its normal
    // defaults, but the employee-level statutory switches must still apply.
    const previousContract = await pool.query(`
      SELECT effective_from FROM staff_contracts
      WHERE school_id=$1 AND staff_id=$2 AND is_current=true
    `, [schoolId, staffId1]);
    expect(previousContract.rows).toHaveLength(1);
    const previousEffectiveFrom = previousContract.rows[0].effective_from;

    const futureContract = await pool.query(`
      UPDATE staff_contracts
      SET effective_from=$1::date, effective_to=NULL, updated_at=NOW()
      WHERE school_id=$2 AND staff_id=$3 AND is_current=true
      RETURNING id
    `, [`${TEST_YEAR + 1}-01-01`, schoolId, staffId1]);
    expect(futureContract.rows).toHaveLength(1);

    const genRes = await agent
      .post('/api/payroll/generate')
      .set('x-csrf-token', csrfToken)
      .send({ month: 12, year: TEST_YEAR });

    expect(genRes.status).toBe(200);
    const runId = genRes.body.run?.id || genRes.body.id;
    currentRunId = runId;
    createdRunIds.push(runId);

    const itemRes = await pool.query(
      'SELECT * FROM payroll_items WHERE payroll_run_id=$1 AND staff_id=$2',
      [runId, staffId1]
    );
    expect(itemRes.rows).toHaveLength(1);
    const item = itemRes.rows[0];

    expect(item.napsa_enabled).toBe(false);
    expect(item.nhima_enabled).toBe(false);
    expect(Number(item.napsa_employee)).toBe(0);
    expect(Number(item.napsa_employer)).toBe(0);
    expect(Number(item.nhima_employee)).toBe(0);
    expect(Number(item.nhima_employer)).toBe(0);
    expect(Number(item.employer_sdl)).toBeGreaterThan(0);

    // Restore the fixture for the following test: NAPSA remains off, NHIMA
    // is re-enabled, and the original contract date is put back.
    await pool.query(`
      UPDATE staff_contracts
      SET effective_from=$1::date, updated_at=NOW()
      WHERE school_id=$2 AND staff_id=$3 AND is_current=true
    `, [previousEffectiveFrom, schoolId, staffId1]);
    await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({
        nhima_enabled: true,
        reason: 'Restore statutory override test fixture after effective-date regression',
      });
  });

  test('NAPSA OFF removes both NAPSA sides while SDL remains employer-only', async () => {
    // staffId1 napsa already off from previous test (no change needed)
    const genRes = await agent
      .post('/api/payroll/generate')
      .set('x-csrf-token', csrfToken)
      .send({ month: TEST_MONTH, year: TEST_YEAR });

    expect(genRes.status).toBe(200);
    const runId = genRes.body.run?.id || genRes.body.id;
    currentRunId = runId;
    createdRunIds.push(runId);

    const itemsRes = await pool.query(
      'SELECT * FROM payroll_items WHERE payroll_run_id=$1 AND staff_id=$2',
      [runId, staffId1]
    );

    expect(itemsRes.rows.length).toBe(1);
    const item = itemsRes.rows[0];

    // Employee-side deduction is 0 (toggled off)
    expect(parseFloat(item.napsa_employee)).toBe(0);
    // The contract switch mirrors the supplied reference for both NAPSA sides.
    expect(parseFloat(item.napsa_employer)).toBe(0);
    // NHIMA remains enabled on this employee, so both NHIMA sides remain.
    expect(parseFloat(item.nhima_employer)).toBeGreaterThan(0);
    expect(parseFloat(item.employer_sdl)).toBeGreaterThan(0);
    expect(parseFloat(item.total_employer_statutory)).toBeCloseTo(
      parseFloat(item.napsa_employer) + parseFloat(item.nhima_employer) + parseFloat(item.employer_sdl),
      2
    );
    expect(parseFloat(item.total_cost_to_company)).toBeCloseTo(
      parseFloat(item.gross_salary) + parseFloat(item.total_employer_statutory),
      2
    );
    expect(parseFloat(item.total_employee_deductions)).toBeCloseTo(
      parseFloat(item.paye_tax) + parseFloat(item.nhima_employee) + parseFloat(item.loan_deduction),
      2
    );
  });

  test('disabling one employee does not affect another (cross-employee isolation)', async () => {
    // staffId1 NAPSA off (from above), staffId2 NAPSA on
    const genRes = await agent
      .post('/api/payroll/generate')
      .set('x-csrf-token', csrfToken)
      .send({ month: TEST_MONTH, year: TEST_YEAR });

    expect(genRes.status).toBe(200);
    const runId = genRes.body.run?.id || genRes.body.id;
    currentRunId = runId;
    createdRunIds.push(runId);

    const itemsRes = await pool.query(
      'SELECT staff_id, napsa_employee FROM payroll_items WHERE payroll_run_id=$1 AND staff_id = ANY($2)',
      [runId, [staffId1, staffId2]]
    );

    expect(itemsRes.rows.length).toBe(2);
    const byStaff = Object.fromEntries(itemsRes.rows.map(r => [r.staff_id, r]));

    expect(parseFloat(byStaff[staffId1].napsa_employee)).toBe(0);
    expect(parseFloat(byStaff[staffId2].napsa_employee)).toBeGreaterThan(0);
  }, 60000);
});

// ─── Historical payroll immutability ─────────────────────────────────────────

describe('Historical processed payroll records are immutable after override changes', () => {
  const HIST_MONTH = 10;
  const HIST_YEAR  = 2088;
  let histRunId;

  afterAll(async () => {
    if (histRunId) {
      // payroll_items FK — delete items before the run
      await pool.query('DELETE FROM payroll_items WHERE payroll_run_id=$1', [histRunId]);
      await pool.query('DELETE FROM payroll_runs WHERE id=$1', [histRunId]);
    }
    // Restore staffId1 NAPSA to true so later tests are unaffected
    await pool.query(
      'UPDATE staff_statutory_overrides SET napsa_enabled=true WHERE staff_id=$1',
      [staffId1]
    );
  });

  test('processed payroll items are unchanged when override changes after the run', async () => {
    // 1. Set staffId1 NAPSA enabled
    await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: true, reason: 'Historical test: set NAPSA enabled before run' });

    // 2. Generate a draft payroll
    const genRes = await agent
      .post('/api/payroll/generate')
      .set('x-csrf-token', csrfToken)
      .send({ month: HIST_MONTH, year: HIST_YEAR });

    expect(genRes.status).toBe(200);
    histRunId = genRes.body.run?.id || genRes.body.id;
    createdRunIds.push(histRunId);

    // 3. Record the original napsa_employee value for staffId1
    const originalRes = await pool.query(
      'SELECT napsa_employee FROM payroll_items WHERE payroll_run_id=$1 AND staff_id=$2',
      [histRunId, staffId1]
    );
    expect(originalRes.rows.length).toBe(1);
    const originalNapsa = parseFloat(originalRes.rows[0].napsa_employee);
    expect(originalNapsa).toBeGreaterThan(0);

    // 4. Mark the run as processed (simulating finalisation)
    await pool.query('UPDATE payroll_runs SET status=$1 WHERE id=$2', ['processed', histRunId]);

    // 5. Change the override AFTER the run is processed
    await agent
      .put(`/api/payroll/staff/${staffId1}/overrides`)
      .set('x-csrf-token', csrfToken)
      .send({ napsa_enabled: false, reason: 'Historical test: disable after run is processed' });

    // 6. The processed payroll_item must be unchanged — override changes are not retroactive
    const afterRes = await pool.query(
      'SELECT napsa_employee FROM payroll_items WHERE payroll_run_id=$1 AND staff_id=$2',
      [histRunId, staffId1]
    );
    expect(parseFloat(afterRes.rows[0].napsa_employee)).toBe(originalNapsa);
  }, 60000);

  test('regenerating a processed period returns 409 and leaves run untouched', async () => {
    // histRunId was marked processed in the previous test
    expect(histRunId).toBeDefined();

    const regenRes = await agent
      .post('/api/payroll/generate')
      .set('x-csrf-token', csrfToken)
      .send({ month: HIST_MONTH, year: HIST_YEAR });

    expect(regenRes.status).toBe(409);

    // Run status must still be 'processed'
    const runRes = await pool.query(
      'SELECT status FROM payroll_runs WHERE id=$1',
      [histRunId]
    );
    expect(runRes.rows).toHaveLength(1);
    expect(runRes.rows[0].status).toBe('processed');

    // All payroll items for the run must be unchanged — no new items, no altered values
    const itemsRes = await pool.query(
      'SELECT staff_id, napsa_employee FROM payroll_items WHERE payroll_run_id=$1',
      [histRunId]
    );
    // Items were inserted in the previous test with NAPSA enabled for staffId1
    const item1 = itemsRes.rows.find(r => r.staff_id === staffId1);
    expect(item1).toBeDefined();
    expect(parseFloat(item1.napsa_employee)).toBeGreaterThan(0);
  }, 30000);
});
