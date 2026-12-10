const { app, loginAsAdmin, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');

const TEST_MONTH = 12;
let TEST_YEAR = 2198;

let agent;
let csrfToken;
let schoolId;
let employeeId;
let contractorId;
let mobileMoneyId;
let profileFieldStaffId;
let employeeNumber;
let contractorNumber;
let mobileMoneyStaffNumber;
let mobileMoneyNumber;
let payrollRunId;

beforeAll(async () => {
  await waitForMigrations();
  ({ agent, csrfToken } = await loginAsAdmin());

  const school = await pool.query('SELECT id FROM schools ORDER BY created_at NULLS LAST LIMIT 1');
  schoolId = school.rows[0]?.id;
  if (!schoolId) throw new Error('Contract payroll tests require a school record.');

  // Choose a year beyond any already-approved payroll in this shared test
  // database so contract changes are tested outside immutable payroll periods.
  const latestApproved = await pool.query(`
    SELECT MAX(year)::int AS latest_year
    FROM payroll_runs
    WHERE school_id=$1 AND status IN ('processed','paid')
  `, [schoolId]);
  TEST_YEAR = Math.max(2198, Number(latestApproved.rows[0]?.latest_year || 0) + 1);
  if (TEST_YEAR > 2200) {
    throw new Error('Contract payroll tests require an unused tax year at or before 2200.');
  }

  const suffix = Date.now().toString().slice(-8);
  employeeNumber = `EMP-${suffix}`;
  contractorNumber = `CON-${suffix}`;
  mobileMoneyStaffNumber = `MM-${suffix}`;
  mobileMoneyNumber = '+260977654321';

  const employee = await pool.query(`
    INSERT INTO staff (
      school_id, first_name, last_name, staff_number, employment_type,
      employment_date, is_active, basic_salary, bank_name, bank_account,
      bank_branch, bank_branch_code, bank_sort_code, nrc_number, ssn_number, nhima_number, tpin
    )
    VALUES ($1,'Fixed','TermEmployee',$2,'contract',$3::date,true,15000,'Zanaco','1234567890',
      'Lusaka Main','010101','011010','111111/11/1','NAPSA-EMP-TEST','NHIMA-EMP-TEST','TPIN-EMP-TEST')
    RETURNING id
  `, [schoolId, employeeNumber, `${TEST_YEAR}-01-01`]);
  employeeId = employee.rows[0].id;

  const contractor = await pool.query(`
    INSERT INTO staff (
      school_id, first_name, last_name, staff_number, employment_type,
      is_active, basic_salary, bank_name, bank_account,
      bank_branch, bank_branch_code, bank_sort_code, nrc_number, ssn_number, nhima_number, tpin
    )
    VALUES ($1,'Visiting','Consultant',$2,'contract',true,0,'Stanbic','9876543210',
      'Kitwe Main','020202','022020','222222/22/2','NAPSA-CON-TEST','NHIMA-CON-TEST','TPIN-CON-TEST')
    RETURNING id
  `, [schoolId, contractorNumber]);
  contractorId = contractor.rows[0].id;

  const mobilePayee = await agent.post('/api/staff')
    .set('x-csrf-token', csrfToken)
    .send({
      first_name: 'Mobile',
      last_name: 'Payee',
      position: 'Test Staff',
      employment_type: 'permanent',
      employment_date: `${TEST_YEAR}-01-01`,
      basic_salary: 7000,
      payment_method: 'MOBILE_MONEY',
      mobile_money_provider: 'AIRTEL_MONEY',
      mobile_money_number: mobileMoneyNumber,
    });
  if (mobilePayee.status !== 201) {
    throw new Error(`Mobile money staff creation failed: ${mobilePayee.status} ${JSON.stringify(mobilePayee.body)}`);
  }
  mobileMoneyId = mobilePayee.body.id;
  mobileMoneyStaffNumber = mobilePayee.body.staff_number;
  expect(mobilePayee.body.payment_method).toBe('MOBILE_MONEY');
  expect(mobilePayee.body.mobile_money_provider).toBe('AIRTEL_MONEY');
  expect(mobilePayee.body.mobile_money_number).toBe(mobileMoneyNumber);
}, 60000);

afterAll(async () => {
  if (payrollRunId) {
    const itemIds = await pool.query(
      'SELECT id FROM payroll_items WHERE payroll_run_id=$1',
      [payrollRunId]
    );
    if (itemIds.rows.length) {
      const ids = itemIds.rows.map(row => row.id);
      await pool.query('DELETE FROM document_issuances WHERE source_id=ANY($1::uuid[])', [ids]);
    }
    await pool.query('DELETE FROM payroll_payment_batches WHERE payroll_run_id=$1', [payrollRunId]);
    await pool.query('DELETE FROM payroll_items WHERE payroll_run_id=$1', [payrollRunId]);
    await pool.query('DELETE FROM payroll_runs WHERE id=$1', [payrollRunId]);
  }
  for (const staffId of [employeeId, contractorId, mobileMoneyId, profileFieldStaffId].filter(Boolean)) {
    await pool.query('DELETE FROM staff_statutory_override_audit WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM staff_statutory_overrides WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM payroll_variable_earnings_audit WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM payroll_variable_earnings WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM payroll_custom_deductions_audit WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM payroll_custom_deductions WHERE staff_id=$1', [staffId]);
    await pool.query('DELETE FROM staff WHERE id=$1', [staffId]);
  }
});

describe('dated staff contract classifications and mixed payment batch', () => {
  test('PAYE can be disabled on a fixed-term employee when a classification reason is provided', async () => {
    const current = await agent.get(`/api/staff/${employeeId}/contract`);
    expect(current.status).toBe(200);
    expect(current.body.contract.contract_type).toBe('FIXED_TERM');
    expect(current.body.contract.paye_enabled).toBe(true);

    const updated = await agent.put(`/api/staff/${employeeId}/contract`)
      .set('x-csrf-token', csrfToken)
      .send({
        contract_type: 'FIXED_TERM',
        effective_from: `${TEST_YEAR}-01-01`,
        paye_enabled: false,
        napsa_enabled: true,
        nhima_enabled: true,
        classification_reason: 'Tax residency reviewed; PAYE waived under bilateral agreement',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.contract.paye_enabled).toBe(false);
  });

  test('saving a contract on its existing effective date updates the current version safely', async () => {
    const before = await agent.get(`/api/staff/${employeeId}/contract`);
    expect(before.status).toBe(200);
    const currentContract = before.body.contract;
    const contractId = currentContract.id;
    const effectiveFrom = String(currentContract.effective_from).slice(0, 10);

    const saved = await agent.put(`/api/staff/${employeeId}/contract`)
      .set('x-csrf-token', csrfToken)
      .send({
        contract_type: 'FIXED_TERM',
        contract_reference: `REVIEW-${employeeNumber}`,
        effective_from: effectiveFrom,
        effective_to: null,
        fee_basis: 'FLAT',
        contract_fee_amount: 0,
        hourly_rate: 0,
        paye_enabled: true,
        napsa_enabled: true,
        nhima_enabled: true,
        wht_rate: 0,
        wht_category: 'NONE',
        tax_residency: 'RESIDENT',
        wht_scope_confirmed: false,
        independent_contractor_verified: false,
        classification_reason: 'Reviewed existing fixed-term agreement',
      });

    expect(saved.status).toBe(200);
    expect(saved.body.contract.id).toBe(contractId);
    expect(saved.body.contract.is_current).toBe(true);
    expect(saved.body.contract.effective_to).toBeNull();
    expect(saved.body.previous_contract.id).toBe(contractId);

    const history = await pool.query(
      'SELECT id, is_current, effective_from, effective_to FROM staff_contracts WHERE staff_id=$1 ORDER BY effective_from',
      [employeeId]
    );
    expect(history.rows).toHaveLength(1);
    expect(history.rows[0].id).toBe(contractId);
    expect(history.rows[0].is_current).toBe(true);
    expect(history.rows[0].effective_to).toBeNull();

    const audit = await pool.query(
      'SELECT id FROM staff_contract_audit WHERE staff_id=$1 AND staff_contract_id=$2',
      [employeeId, contractId]
    );
    expect(audit.rows.length).toBeGreaterThan(0);
  });

  test('staff create and edit persist statutory IDs, bank routing, named allowances and gratuity balance', async () => {
    const created = await agent.post('/api/staff')
      .set('x-csrf-token', csrfToken)
      .send({
        first_name: 'Payroll',
        last_name: 'Profile',
        position: 'Test Staff',
        department: 'Finance',
        employment_type: 'permanent',
        employment_date: `${TEST_YEAR}-01-01`,
        basic_salary: 1000,
        housing_allowance: 100,
        transport_allowance: 50,
        responsibility_allowance: 25,
        lunch_allowance: 30,
        children_bus_care_allowance: 40,
        gratuity_opening_balance: 9000,
        nrc_number: '333333/33/3',
        ssn_number: 'NAPSA-PROFILE-TEST',
        nhima_number: 'NHIMA-PROFILE-TEST',
        tpin: 'TPIN-PROFILE-TEST',
        bank_name: 'Test Bank',
        bank_account: '1234509876',
        bank_branch: 'Test Branch',
        bank_branch_code: '030303',
        bank_sort_code: '033030',
      });
    expect(created.status).toBe(201);
    profileFieldStaffId = created.body.id;
    expect(Number(created.body.lunch_allowance)).toBe(30);
    expect(Number(created.body.children_bus_care_allowance)).toBe(40);
    expect(Number(created.body.gratuity_opening_balance)).toBe(9000);
    expect(created.body.ssn_number).toBe('NAPSA-PROFILE-TEST');

    const createdContract = await agent.get(`/api/staff/${profileFieldStaffId}/contract`);
    expect(createdContract.status).toBe(200);
    expect(String(createdContract.body.employment_date).slice(0, 10)).toBe(`${TEST_YEAR}-01-01`);
    expect(String(createdContract.body.contract.effective_from).slice(0, 10)).toBe(`${TEST_YEAR}-01-01`);

    const savedWithoutDate = await agent.put(`/api/staff/${profileFieldStaffId}/contract`)
      .set('x-csrf-token', csrfToken)
      .send({
        contract_type: 'PERMANENT',
        fee_basis: 'FLAT',
        effective_to: null,
        contract_fee_amount: 0,
        hourly_rate: 0,
        unit_label: 'unit',
        unit_rate: 0,
        paye_enabled: true,
        napsa_enabled: true,
        nhima_enabled: true,
        wht_rate: 0,
        wht_category: 'NONE',
        tax_residency: 'RESIDENT',
        wht_scope_confirmed: false,
        independent_contractor_verified: false,
        classification_reason: 'Verify original hire date fallback',
      });
    expect(savedWithoutDate.status).toBe(200);
    expect(String(savedWithoutDate.body.contract.effective_from).slice(0, 10)).toBe(`${TEST_YEAR}-01-01`);

    const updated = await agent.put(`/api/staff/${profileFieldStaffId}`)
      .set('x-csrf-token', csrfToken)
      .send({
        ...created.body,
        is_active: false,
        lunch_allowance: 35,
        children_bus_care_allowance: 45,
        gratuity_opening_balance: 9500,
        bank_branch: 'Updated Branch',
        bank_branch_code: '040404',
        payment_method: 'MOBILE_MONEY',
        mobile_money_provider: 'ZAMTEL_KWACHA',
        mobile_money_number: '0977000011',
      });
    expect(updated.status).toBe(200);
    expect(Number(updated.body.lunch_allowance)).toBe(35);
    expect(Number(updated.body.children_bus_care_allowance)).toBe(45);
    expect(Number(updated.body.gratuity_opening_balance)).toBe(9500);
    expect(updated.body.payment_method).toBe('MOBILE_MONEY');
    expect(updated.body.mobile_money_provider).toBe('ZAMTEL_KWACHA');
    expect(updated.body.mobile_money_number).toBe('0977000011');
    expect(updated.body.bank_name).toBeNull();
    expect(updated.body.bank_account).toBeNull();
    expect(updated.body.mobile_money_provider_other).toBeNull();
  });

  test('staff directory lookups do not expose bank or mobile-money destination details', async () => {
    const list = await agent.get(`/api/staff?search=${mobileMoneyStaffNumber}`);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).not.toHaveProperty('bank_account');
    expect(list.body[0]).not.toHaveProperty('mobile_money_number');
    expect(list.body[0]).not.toHaveProperty('mobile_money_provider');

    const single = await agent.get(`/api/staff/${mobileMoneyId}`);
    expect(single.status).toBe(200);
    expect(single.body).not.toHaveProperty('mobile_money_number');

    const adminProfile = await agent.get(`/api/staff/${mobileMoneyId}/profile`);
    expect(adminProfile.status).toBe(200);
    expect(adminProfile.body.staff.mobile_money_provider).toBe('AIRTEL_MONEY');
    expect(adminProfile.body.staff.mobile_money_number).toBe(mobileMoneyNumber);
  });

  test('admin cannot permanently delete a staff record and erase payroll history', async () => {
    const response = await agent.delete(`/api/staff/${mobileMoneyId}`)
      .set('x-csrf-token', csrfToken);

    expect(response.status).toBe(403);

    const retained = await pool.query(
      'SELECT id FROM staff WHERE id=$1 AND school_id=$2',
      [mobileMoneyId, schoolId]
    );
    expect(retained.rows).toHaveLength(1);
  });

  test('mobile money wallet details require a supported provider and a valid number', async () => {
    const rejected = await agent.post('/api/staff')
      .set('x-csrf-token', csrfToken)
      .send({
        first_name: 'Invalid',
        last_name: 'Wallet',
        position: 'Test Staff',
        employment_type: 'permanent',
        payment_method: 'MOBILE_MONEY',
        mobile_money_provider: 'AIRTEL_MONEY',
        mobile_money_number: 'not-a-number',
      });
    expect(rejected.status).toBe(400);
    expect(rejected.body.error).toMatch(/wallet number/i);
  });

  test('contractor classification requires verified independence and valid WHT category', async () => {
    const unverified = await agent.put(`/api/staff/${contractorId}/contract`)
      .set('x-csrf-token', csrfToken)
      .send({
        contract_type: 'CONTRACTOR',
        effective_from: `${TEST_YEAR}-01-01`,
        paye_enabled: false,
        napsa_enabled: false,
        nhima_enabled: false,
        wht_rate: 0.15,
        wht_category: 'MANAGEMENT_CONSULTANCY',
        tax_residency: 'RESIDENT',
        wht_scope_confirmed: true,
        independent_contractor_verified: false,
        classification_reason: 'Service provider contract reviewed',
      });
    expect(unverified.status).toBe(400);
    expect(unverified.body.code).toBe('CONTRACTOR_CLASSIFICATION_REVIEW_REQUIRED');

    const saved = await agent.put(`/api/staff/${contractorId}/contract`)
      .set('x-csrf-token', csrfToken)
      .send({
        contract_type: 'CONTRACTOR',
        effective_from: `${TEST_YEAR}-01-01`,
        fee_basis: 'UNIT',
        contract_fee_amount: 0,
        unit_label: 'session',
        unit_rate: 300,
        paye_enabled: false,
        napsa_enabled: false,
        nhima_enabled: false,
        wht_rate: 0.15,
        wht_category: 'MANAGEMENT_CONSULTANCY',
        tax_residency: 'RESIDENT',
        wht_scope_confirmed: true,
        independent_contractor_verified: true,
        classification_reason: 'Independent consultancy services reviewed',
      });
    expect(saved.status).toBe(200);
    expect(saved.body.contract.contract_type).toBe('CONTRACTOR');
    expect(saved.body.contract.fee_basis).toBe('UNIT');
    expect(saved.body.contract.unit_label).toBe('session');
    expect(Number(saved.body.contract.unit_rate)).toBe(300);
    expect(saved.body.contract.paye_enabled).toBe(false);
    expect(Number(saved.body.contract.wht_rate)).toBe(0.15);
  });

  test('a contractor payment subject to WHT must record the actual tax point date', async () => {
    const response = await agent.put('/api/payroll/variable-earnings')
      .set('x-csrf-token', csrfToken)
      .send({
        month: TEST_MONTH,
        year: TEST_YEAR,
        reason: 'Validate contractor WHT tax point entry',
        entries: [{
          staff_id: contractorId,
          contract_fee_amount: 10000,
          contract_hours: 0,
          contract_hourly_rate: 0,
          contract_reimbursements: 1000,
          stipend_amount: 0,
          custom_deduction: 0,
        }],
      });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('WHT_TAX_POINT_DATE_REQUIRED');
  });

  test('approved batch includes both payees while statutory returns filter contractors out', async () => {
    const earnings = await agent.put('/api/payroll/variable-earnings')
      .set('x-csrf-token', csrfToken)
      .send({
        month: TEST_MONTH,
        year: TEST_YEAR,
        reason: 'Approved contract fees and monthly employee payroll',
        entries: [
          {
            staff_id: employeeId,
            bonus: 0,
            overtime: 0,
            commission: 0,
            leave_pay: 0,
            fees: 0,
            other_taxable_emoluments: 0,
            contract_fee_amount: 0,
            contract_hours: 0,
            contract_hourly_rate: 0,
            contract_reimbursements: 0,
            stipend_amount: 0,
            custom_deduction: 0,
          },
          {
            staff_id: mobileMoneyId,
            bonus: 0,
            overtime: 0,
            commission: 0,
            leave_pay: 0,
            fees: 0,
            other_taxable_emoluments: 0,
            contract_fee_amount: 0,
            contract_hours: 0,
            contract_hourly_rate: 0,
            contract_reimbursements: 0,
            stipend_amount: 0,
            custom_deduction: 0,
          },
          {
            staff_id: contractorId,
            bonus: 0,
            overtime: 0,
            commission: 0,
            leave_pay: 0,
            fees: 0,
            other_taxable_emoluments: 0,
            contract_fee_amount: 0,
            contract_hours: 0,
            contract_hourly_rate: 0,
            contract_units: 7,
            contract_unit_rate: 300,
            contract_reimbursements: 1000,
            stipend_amount: 0,
            custom_deduction: 250,
            wht_tax_point_date: '2198-12-31',
          },
        ],
      });
    expect(earnings.status).toBe(200);

    const generated = await agent.post('/api/payroll/generate')
      .set('x-csrf-token', csrfToken)
      .send({ month: TEST_MONTH, year: TEST_YEAR });
    expect(generated.status).toBe(200);
    payrollRunId = generated.body.run.id;

    const employeeItem = generated.body.items.find(item => item.staff_id === employeeId);
    const contractorItem = generated.body.items.find(item => item.staff_id === contractorId);
    const mobileMoneyItem = generated.body.items.find(item => item.staff_id === mobileMoneyId);
    expect(employeeItem).toBeDefined();
    expect(contractorItem).toBeDefined();
    expect(mobileMoneyItem).toBeDefined();

    expect(employeeItem.contract_type).toBe('FIXED_TERM');
    expect(Number(employeeItem.paye_tax)).toBeGreaterThan(0);
    expect(Number(employeeItem.napsa_employee)).toBeGreaterThan(0);
    expect(Number(employeeItem.nhima_employee)).toBeGreaterThan(0);
    expect(Number(employeeItem.employer_sdl)).toBeGreaterThan(0);

    expect(contractorItem.contract_type).toBe('CONTRACTOR');
    expect(Number(contractorItem.gross_salary)).toBe(3100);
    expect(Number(contractorItem.contract_fee_amount)).toBe(2100);
    expect(Number(contractorItem.contract_units)).toBe(7);
    expect(Number(contractorItem.contract_unit_rate)).toBe(300);
    expect(Number(contractorItem.contract_reimbursements)).toBe(1000);
    expect(Number(contractorItem.paye_tax)).toBe(0);
    expect(Number(contractorItem.napsa_employee)).toBe(0);
    expect(Number(contractorItem.napsa_employer)).toBe(0);
    expect(Number(contractorItem.nhima_employee)).toBe(0);
    expect(Number(contractorItem.nhima_employer)).toBe(0);
    expect(Number(contractorItem.employer_sdl)).toBe(0);
    expect(Number(contractorItem.withholding_tax)).toBe(315);
    expect(String(contractorItem.wht_tax_point_date).slice(0,10)).toBe('2198-12-31');
    expect(Number(contractorItem.other_deductions)).toBe(250);
    expect(Number(contractorItem.net_salary)).toBe(2535);
    expect(contractorItem.contract_snapshot.whtCategory).toBe('MANAGEMENT_CONSULTANCY');
    expect(mobileMoneyItem.contract_type).toBe('PERMANENT');

    const approved = await agent.put(`/api/payroll/${payrollRunId}/approve`)
      .set('x-csrf-token', csrfToken);
    expect(approved.status).toBe(200);
    expect(approved.body.payment_batch.status).toBe('APPROVED');
    expect(Number(approved.body.payment_batch.total_net_pay)).toBeGreaterThan(0);

    const batch = await pool.query(
      'SELECT * FROM payroll_payment_batch_items WHERE batch_id=$1 ORDER BY payee_name',
      [approved.body.payment_batch.id]
    );
    expect(batch.rows).toHaveLength(3);
    expect(batch.rows.every(row => row.status === 'APPROVED' && Number(row.net_pay) > 0)).toBe(true);
    const mobileSnapshot = batch.rows.find(row => row.staff_id === mobileMoneyId);
    expect(mobileSnapshot.payment_method).toBe('MOBILE_MONEY');
    expect(mobileSnapshot.mobile_money_provider).toBe('AIRTEL_MONEY');
    expect(mobileSnapshot.mobile_money_number).toBe(mobileMoneyNumber);
    expect(mobileSnapshot.bank_account).toBeNull();

    const eft = await agent.get(`/api/payroll/${payrollRunId}/eft.csv`);
    expect(eft.status).toBe(200);
    expect(eft.text).toContain(employeeNumber);
    expect(eft.text).toContain(contractorNumber);
    expect(eft.text).toContain('9876543210');
    expect(eft.text).toContain('Lusaka Main');
    expect(eft.text).toContain('010101');
    expect(eft.text).toContain('022020');
    expect(eft.text).not.toContain(mobileMoneyStaffNumber);
    expect(eft.text).not.toContain(mobileMoneyNumber);

    const mobileCsv = await agent.get(`/api/payroll/${payrollRunId}/mobile-money.csv`);
    expect(mobileCsv.status).toBe(200);
    expect(mobileCsv.text).toContain(mobileMoneyStaffNumber);
    expect(mobileCsv.text).toContain('Airtel Money');
    expect(mobileCsv.text).toContain(mobileMoneyNumber);
    expect(mobileCsv.text).not.toContain('1234567890');

    const disbursementPdf = await agent.get(`/api/payroll/${payrollRunId}/disbursement.pdf`);
    expect(disbursementPdf.status).toBe(200);
    expect(disbursementPdf.headers['content-type']).toContain('application/pdf');

    const paye = await agent.get(`/api/payroll/${payrollRunId}/returns/paye.csv`);
    expect(paye.status).toBe(200);
    expect(paye.text).toContain(employeeNumber);
    expect(paye.text).toContain('TPIN-EMP-TEST');
    expect(paye.text).toContain('111111/11/1');
    expect(paye.text).not.toContain(contractorNumber);

    const napsaSummary = await agent.get(`/api/payroll/${payrollRunId}/returns/napsa/summary`);
    expect(napsaSummary.status).toBe(200);
    expect(napsaSummary.body).toMatchObject({ eligible_count: 2, registered_count: 1, missing_number_count: 1 });

    const napsa = await agent.get(`/api/payroll/${payrollRunId}/returns/napsa.csv`);
    expect(napsa.status).toBe(200);
    expect(napsa.text.charCodeAt(0)).not.toBe(0xFEFF);
    expect(napsa.text).toContain('6600942');
    expect(napsa.text).toContain('NAPSA-EMP-TEST');
    expect(napsa.text).not.toContain(employeeNumber);
    expect(napsa.text).not.toContain(contractorNumber);
    const napsaRows = napsa.text.trim().split(/\r?\n/);
    expect(napsaRows).toHaveLength(1);
    expect(napsaRows[0].split(',')).toHaveLength(12);

    const napsaInternal = await agent.get(`/api/payroll/${payrollRunId}/returns/napsa.csv?mode=all`);
    expect(napsaInternal.status).toBe(200);
    expect(napsaInternal.text).toContain('Payee');
    expect(napsaInternal.text).toContain('Mobile');
    expect(napsaInternal.text).toContain('NAPSA-EMP-TEST');
    expect(napsaInternal.text).not.toContain(contractorNumber);
    expect(napsaInternal.text.trim().split(/\r?\n/)).toHaveLength(2);

    const nhima = await agent.get(`/api/payroll/${payrollRunId}/returns/nhima.csv`);
    expect(nhima.status).toBe(200);
    expect(nhima.text).toContain(employeeNumber);
    expect(nhima.text).toContain('NHIMA-EMP-TEST');
    expect(nhima.text).not.toContain(contractorNumber);

    const wht = await agent.get(`/api/payroll/${payrollRunId}/returns/wht.csv`);
    expect(wht.status).toBe(200);
    expect(wht.text).toContain(contractorNumber);
    expect(wht.text).toContain('315.00');
    expect(wht.text).toContain('2198-12-31');
    expect(wht.text).toContain('2199-01-14');

    const voucher = await agent.get(`/api/payroll/items/${contractorItem.id}/payslip.pdf`);
    expect(voucher.status).toBe(200);
    expect(voucher.headers['content-type']).toContain('application/pdf');
    expect(voucher.headers['content-disposition']).toContain('payment-voucher');

    const register = await agent.get(`/api/payroll/${payrollRunId}/register.csv`);
    expect(register.status).toBe(200);
    const registerLines = register.text.replace(/^\uFEFF/, '').split(/\r?\n/);
    const parseCsvLine = line => [...line.matchAll(/"((?:[^"]|"")*)"/g)]
      .map(match => match[1].replace(/""/g, '"'));
    const registerHeaders = parseCsvLine(registerLines[0]);
    const contractorLine = registerLines.find(line => line.includes(`"${contractorNumber}"`));
    expect(contractorLine).toBeTruthy();
    const contractorValues = parseCsvLine(contractorLine);
    expect(registerHeaders).toContain('Contract Type');
    expect(registerHeaders).toContain('Withholding Tax');
    expect(contractorValues[registerHeaders.indexOf('Contract Type')]).toBe('CONTRACTOR');
    expect(contractorValues[registerHeaders.indexOf('Withholding Tax')]).toBe('315.00');
    expect(contractorValues[registerHeaders.indexOf('Total Deductions')]).toBe('565.00');
  });

  test('marks the approved batch paid after bank confirmation and prevents a duplicate EFT export', async () => {
    if (!payrollRunId) return;
    const paid = await agent.put(`/api/payroll/${payrollRunId}/payment-batch/paid`)
      .set('x-csrf-token', csrfToken);
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe('PAID');
    expect(paid.body.paid_at).toBeTruthy();

    const batchItems = await pool.query(
      'SELECT status FROM payroll_payment_batch_items WHERE batch_id=$1',
      [paid.body.id]
    );
    expect(batchItems.rows.length).toBe(3);
    expect(batchItems.rows.every(row => row.status === 'PAID')).toBe(true);

    const duplicateEft = await agent.get(`/api/payroll/${payrollRunId}/eft.csv`);
    expect(duplicateEft.status).toBe(409);
  });

  test('a standard employee receives a payslip PDF rather than a payment voucher', async () => {
    if (!payrollRunId) return;
    const item = await pool.query(
      'SELECT id FROM payroll_items WHERE payroll_run_id=$1 AND staff_id=$2',
      [payrollRunId, employeeId]
    );
    const response = await agent.get(`/api/payroll/items/${item.rows[0].id}/payslip.pdf`);
    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toContain('payslip');
    expect(response.headers['content-disposition']).not.toContain('payment-voucher');
  });
});
