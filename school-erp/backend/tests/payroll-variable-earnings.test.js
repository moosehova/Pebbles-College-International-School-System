const { app, loginAsAdmin, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');
const { calculatePAYE, getStatutoryConfig } = require('../src/utils/payrollEngine');

const TEST_MONTH = 12;
const TEST_YEAR = 2199;

let agent;
let csrfToken;
let schoolId;
let staffId;
let payrollRunId;

const variableEarnings = {
  bonus: 1000,
  overtime: 500,
  commission: 200,
  leave_pay: 100,
  fees: 10,
  other_taxable_emoluments: 10,
  gratuity: 500,
  gratuity_accrual: 700,
};

const expectedFixedGross = 10900;
const expectedVariableGross = 2320;
const expectedGross = expectedFixedGross + expectedVariableGross;

beforeAll(async () => {
  await waitForMigrations();
  ({ agent, csrfToken } = await loginAsAdmin());

  const school = await pool.query('SELECT id FROM schools ORDER BY created_at NULLS LAST LIMIT 1');
  schoolId = school.rows[0]?.id;
  if (!schoolId) throw new Error('Payroll variable earnings test requires a school record.');

  const staffNumber = `VAR-${Date.now().toString().slice(-9)}`;
  const created = await pool.query(`
    INSERT INTO staff (
      school_id, first_name, last_name, staff_number, employment_type,
      is_active, basic_salary, housing_allowance, transport_allowance,
      responsibility_allowance, lunch_allowance, children_bus_care_allowance
    )
    VALUES ($1,'Variable','Earnings',$2,'permanent',true,10000,500,100,200,25,75)
    RETURNING id
  `, [schoolId, staffNumber]);
  staffId = created.rows[0].id;
}, 60000);

afterAll(async () => {
  if (!payrollRunId && schoolId) {
    const foundRun = await pool.query(
      'SELECT id FROM payroll_runs WHERE school_id=$1 AND month=$2 AND year=$3',
      [schoolId, TEST_MONTH, TEST_YEAR]
    );
    payrollRunId = foundRun.rows[0]?.id || null;
  }
  if (payrollRunId) {
    await pool.query('DELETE FROM payroll_items WHERE payroll_run_id=$1', [payrollRunId]);
    await pool.query('DELETE FROM payroll_runs WHERE id=$1', [payrollRunId]);
  }
  if (staffId) {
    await pool.query('DELETE FROM payroll_custom_deductions_audit WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM payroll_custom_deductions WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM payroll_variable_earnings_audit WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM payroll_variable_earnings WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM staff WHERE id=$1', [staffId]);
  }
});

describe('period variable taxable emoluments', () => {
  test('returns employee with zero variable amounts before entry', async () => {
    const res = await agent.get('/api/payroll/variable-earnings')
      .query({ month: TEST_MONTH, year: TEST_YEAR });

    expect(res.status).toBe(200);
    const row = res.body.find(item => item.staff_id === staffId);
    expect(row).toBeDefined();
    expect(Number(row.bonus)).toBe(0);
    expect(Number(row.overtime)).toBe(0);
    expect(Number(row.commission)).toBe(0);
    expect(Number(row.custom_deduction)).toBe(0);
  });

  test('rejects negative earnings and missing audit reason', async () => {
    const negative = await agent.put('/api/payroll/variable-earnings')
      .set('x-csrf-token', csrfToken)
      .send({
        month: TEST_MONTH,
        year: TEST_YEAR,
        reason: 'Test negative amount',
        entries: [{ staff_id: staffId, bonus: -1 }],
      });
    expect(negative.status).toBe(400);

    const negativeDeduction = await agent.put('/api/payroll/variable-earnings')
      .set('x-csrf-token', csrfToken)
      .send({
        month: TEST_MONTH,
        year: TEST_YEAR,
        reason: 'Test negative custom deduction',
        entries: [{ staff_id: staffId, custom_deduction: -1 }],
      });
    expect(negativeDeduction.status).toBe(400);

    const noReason = await agent.put('/api/payroll/variable-earnings')
      .set('x-csrf-token', csrfToken)
      .send({
        month: TEST_MONTH,
        year: TEST_YEAR,
        entries: [{ staff_id: staffId, bonus: 100 }],
      });
    expect(noReason.status).toBe(400);
  });

  test('saves variable emoluments with an auditable reason', async () => {
    const res = await agent.put('/api/payroll/variable-earnings')
      .set('x-csrf-token', csrfToken)
      .send({
        month: TEST_MONTH,
        year: TEST_YEAR,
        reason: 'Approved monthly variable earnings and deductions',
        entries: [{
          staff_id: staffId,
          ...variableEarnings,
          custom_deduction: 250,
          notes: 'Approved by Finance',
        }],
      });

    expect(res.status).toBe(200);
    expect(res.body.saved).toBe(1);
    expect(res.body.changed).toBe(2);

    const audit = await pool.query(
      'SELECT reason, new_values FROM payroll_variable_earnings_audit WHERE staff_id=$1 AND month=$2 AND year=$3',
      [staffId, TEST_MONTH, TEST_YEAR]
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].reason).toBe('Approved monthly variable earnings and deductions');
    expect(Number(audit.rows[0].new_values.bonus)).toBe(1000);
    expect(Number(audit.rows[0].new_values.other_taxable_emoluments)).toBe(10);

    const deductionAudit = await pool.query(
      'SELECT previous_amount, new_amount, reason FROM payroll_custom_deductions_audit WHERE staff_id=$1 AND month=$2 AND year=$3',
      [staffId, TEST_MONTH, TEST_YEAR]
    );
    expect(deductionAudit.rows).toHaveLength(1);
    expect(deductionAudit.rows[0].previous_amount).toBeNull();
    expect(Number(deductionAudit.rows[0].new_amount)).toBe(250);
    expect(deductionAudit.rows[0].reason).toBe('Approved monthly variable earnings and deductions');
  });

  test('includes every taxable earning in gross, PAYE and the saved payslip item', async () => {
    const res = await agent.post('/api/payroll/generate')
      .set('x-csrf-token', csrfToken)
      .send({ month: TEST_MONTH, year: TEST_YEAR });

    expect(res.status).toBe(200);
    payrollRunId = res.body.run.id;

    const saved = await pool.query(
      'SELECT * FROM payroll_items WHERE payroll_run_id=$1 AND staff_id=$2',
      [payrollRunId, staffId]
    );
    expect(saved.rows).toHaveLength(1);
    const item = saved.rows[0];

    expect(Number(item.basic_salary)).toBe(10000);
    expect(Number(item.allowances)).toBe(900);
    expect(Number(item.lunch_allowance)).toBe(25);
    expect(Number(item.children_bus_care_allowance)).toBe(75);
    expect(Number(item.gratuity)).toBe(500);
    expect(Number(item.gratuity_accrual)).toBe(700);
    expect(Number(item.variable_earnings_total)).toBe(expectedVariableGross);
    expect(Number(item.gross_salary)).toBe(expectedGross);
    expect(Number(item.bonus)).toBe(1000);
    expect(Number(item.overtime)).toBe(500);
    expect(Number(item.commission)).toBe(200);
    expect(Number(item.leave_pay)).toBe(100);
    expect(Number(item.fees)).toBe(10);
    expect(Number(item.other_taxable_emoluments)).toBe(10);
    expect(Number(item.other_deductions)).toBe(250);

    const config = await getStatutoryConfig(schoolId, TEST_YEAR);
    expect(Number(item.paye_tax)).toBeCloseTo(
      calculatePAYE(expectedGross, config.paye_bands),
      2
    );
    expect(config.taxYear).toBe(TEST_YEAR);
    expect(config.nhima_basis).toBe('GROSS');
    expect(Number(item.nhima_employee)).toBeCloseTo(expectedGross * 0.01, 2);
    expect(Number(item.nhima_employer)).toBeCloseTo(expectedGross * 0.01, 2);
    expect(Number(item.employer_sdl)).toBeCloseTo(expectedGross * 0.005, 2);
    expect(Number(item.total_employee_deductions)).toBeCloseTo(
      Number(item.paye_tax) + Number(item.napsa_employee) + Number(item.nhima_employee) +
      Number(item.loan_deduction || 0) + Number(item.other_deductions || 0),
      2
    );
    expect(Number(item.total_employer_statutory)).toBeCloseTo(
      Number(item.napsa_employer) + Number(item.nhima_employer) + Number(item.employer_sdl),
      2
    );
    expect(Number(item.total_cost_to_company)).toBeCloseTo(
      expectedGross + Number(item.total_employer_statutory) + 700,
      2
    );

    const snapshot = await pool.query(
      'SELECT statutory_config_snapshot FROM payroll_runs WHERE id=$1',
      [payrollRunId]
    );
    expect(snapshot.rows[0].statutory_config_snapshot.taxYear).toBe(TEST_YEAR);
    expect(snapshot.rows[0].statutory_config_snapshot.nhima_basis).toBe('GROSS');

    const csvRun = await agent.get(`/api/payroll/${payrollRunId}/register.csv`);
    expect(csvRun.status).toBe(200);
    expect(csvRun.text).toContain('Other Taxable Emoluments');
    expect(csvRun.text).toContain('Gratuity Paid');
    expect(csvRun.text).toContain('Gratuity Accrued');
    expect(csvRun.text).toContain('Bus Care');
    expect(csvRun.text).toContain('SDL (Employer)');
    expect(csvRun.text).toContain('Employer Cost (CTC)');
    expect(csvRun.text).toContain('1000.00');

    // A changed earning invalidates any existing draft calculation and prevents
    // direct approval until payroll has been recalculated.
    const correction = await agent.put('/api/payroll/variable-earnings')
      .set('x-csrf-token', csrfToken)
      .send({
        month: TEST_MONTH,
        year: TEST_YEAR,
        reason: 'Finance approved a corrected bonus amount',
        entries: [{
          staff_id: staffId,
          ...variableEarnings,
          bonus: 1100,
          custom_deduction: 250,
          notes: 'Corrected bonus approved by Finance',
        }],
      });
    expect(correction.status).toBe(200);
    expect(correction.body.requires_recalculation).toBe(true);

    const staleItems = await pool.query(
      'SELECT COUNT(*)::int AS item_count FROM payroll_items WHERE payroll_run_id=$1',
      [payrollRunId]
    );
    expect(staleItems.rows[0].item_count).toBe(0);

    const staleApproval = await agent.put(`/api/payroll/${payrollRunId}/approve`)
      .set('x-csrf-token', csrfToken);
    expect(staleApproval.status).toBe(409);

    const recalculated = await agent.post('/api/payroll/generate')
      .set('x-csrf-token', csrfToken)
      .send({ month: TEST_MONTH, year: TEST_YEAR });
    expect(recalculated.status).toBe(200);

    const refreshed = await pool.query(
      'SELECT gross_salary, bonus, paye_tax FROM payroll_items WHERE payroll_run_id=$1 AND staff_id=$2',
      [payrollRunId, staffId]
    );
    expect(refreshed.rows).toHaveLength(1);
    expect(Number(refreshed.rows[0].bonus)).toBe(1100);
    expect(Number(refreshed.rows[0].gross_salary)).toBe(expectedGross + 100);
    const refreshedDeduction = await pool.query(
      'SELECT other_deductions, total_employee_deductions, net_salary FROM payroll_items WHERE payroll_run_id=$1 AND staff_id=$2',
      [payrollRunId, staffId]
    );
    expect(Number(refreshedDeduction.rows[0].other_deductions)).toBe(250);
    expect(Number(refreshed.rows[0].paye_tax)).toBeCloseTo(
      calculatePAYE(expectedGross + 100, config.paye_bands),
      2
    );
  });

  test('prevents editing variable earnings after the payroll period is processed', async () => {
    await pool.query(
      "UPDATE payroll_runs SET status='processed', processed_at=NOW() WHERE id=$1",
      [payrollRunId]
    );

    const res = await agent.put('/api/payroll/variable-earnings')
      .set('x-csrf-token', csrfToken)
      .send({
        month: TEST_MONTH,
        year: TEST_YEAR,
        reason: 'Attempt to change approved amount',
        entries: [{ staff_id: staffId, bonus: 2000 }],
      });

    expect(res.status).toBe(409);
  });
});
