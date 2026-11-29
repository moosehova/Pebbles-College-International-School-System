'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  FALLBACK_CONFIG,
  calculatePAYE,
  calculateChargeableGross,
  computePayslip,
  computePayrollItem,
} = require('../src/utils/payrollEngine');

const CONFIG_2026 = {
  ...FALLBACK_CONFIG,
  taxYear: 2026,
  napsa_rate: 0.05,
  napsa_earnings_ceiling: 37236,
  nhima_rate: 0.01,
  nhima_basis: 'BASIC',
  sdl_rate: 0.005,
  paye_bands: [
    { upTo: 5100, rate: 0 },
    { upTo: 7100, rate: 0.20 },
    { upTo: 9200, rate: 0.30 },
    { upTo: null, rate: 0.37 },
  ],
};

const CONFIG_2027 = {
  ...CONFIG_2026,
  taxYear: 2027,
  nhima_basis: 'GROSS',
  is_provisional: true,
  paye_bands: [
    { upTo: 5100, rate: 0 },
    { upTo: 7100, rate: 0.20 },
    { upTo: 9200, rate: 0.30 },
    { upTo: 37000, rate: 0.37 },
    { upTo: null, rate: 0.395 },
  ],
};

test('chargeable gross includes basic salary, all fixed cash allowances and variable taxable emoluments', () => {
  const gross = calculateChargeableGross({
    basic_salary: 10000,
    housing_allowance: 500,
    transport_allowance: 250,
    responsibility_allowance: 250,
    bonus: 1000,
    overtime: 300,
    commission: 200,
    leave_pay: 150,
    fees: 100,
    other_taxable_emoluments: 50,
  });
  assert.equal(gross, 12800);
});

test('2026 matrix case 1: NAPSA ON, BASIC NHIMA, PAYE and net pay match the statutory schedule', () => {
  const result = computePayslip({
    basicSalary: 15000,
    taxableAllowances: 0,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, CONFIG_2026);

  assert.equal(result.gross, 15000);
  assert.equal(result.paye, 3176);
  assert.equal(result.employeeNapsa, 750);
  assert.equal(result.employeeNhima, 150);
  assert.equal(result.netPay, 10924);
  assert.equal(result.employerNapsa, 750);
  assert.equal(result.employerNhima, 150);
  assert.equal(result.employerSdl, 75);
  assert.equal(result.totalEmployeeDeductions, 4076);
  assert.equal(result.totalEmployerStatutory, 975);
  assert.equal(result.totalCostToCompany, 15975);
});

test('2026 matrix case 2: NAPSA OFF changes NAPSA and net pay while PAYE stays identical', () => {
  const result = computePayslip({
    basicSalary: 15000,
    taxableAllowances: 0,
    napsaEnabled: false,
    nhimaEnabled: true,
  }, CONFIG_2026);

  assert.equal(result.paye, 3176);
  assert.equal(result.employeeNapsa, 0);
  assert.equal(result.employeeNhima, 150);
  assert.equal(result.netPay, 11674);
  assert.equal(result.employerNapsa, 0);
  assert.equal(result.totalEmployerStatutory, 225);
  assert.equal(result.totalCostToCompany, 15225);
});

test('2027 matrix case 3: split earnings, GROSS NHIMA basis and NAPSA earnings ceiling', () => {
  const result = computePayslip({
    basicSalary: 35000,
    taxableAllowances: 15000,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, CONFIG_2027);

  assert.equal(result.gross, 50000);
  assert.equal(result.paye, 16451);
  assert.equal(result.employeeNapsa, 1861.80);
  assert.equal(result.employeeNhima, 500);
  assert.equal(result.netPay, 31187.20);
  assert.equal(result.employerSdl, 250);
  assert.equal(result.totalEmployerStatutory, 2611.80);
  assert.equal(result.totalCostToCompany, 52611.80);
});

test('2027 matrix case 4: BASIC NHIMA basis changes NHIMA only, not PAYE or NAPSA', () => {
  const result = computePayslip({
    basicSalary: 35000,
    taxableAllowances: 15000,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, { ...CONFIG_2027, nhima_basis: 'BASIC' });

  assert.equal(result.gross, 50000);
  assert.equal(result.paye, 16451);
  assert.equal(result.employeeNapsa, 1861.80);
  assert.equal(result.employeeNhima, 350);
  assert.equal(result.netPay, 31337.20);
});

test('2027 matrix case 5: crossing K37,000 activates the 39.5% top band', () => {
  const result = computePayslip({
    basicSalary: 32000,
    taxableAllowances: 6000,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, CONFIG_2027);

  assert.equal(result.gross, 38000);
  assert.equal(calculatePAYE(37000, CONFIG_2027.paye_bands), 11316);
  assert.equal(result.paye, 11711);
  assert.equal(result.employeeNapsa, 1861.80);
  assert.equal(result.employeeNhima, 380);
  assert.equal(result.netPay, 24047.20);
  assert.equal(result.employerSdl, 190);
  assert.equal(result.totalCostToCompany, 40431.80);
});

test('PAYE is progressively calculated and rounded to two decimals', () => {
  assert.equal(calculatePAYE(15000, CONFIG_2026.paye_bands), 3176);
  assert.equal(calculatePAYE(50000, CONFIG_2027.paye_bands), 16451);
});

test('NAPSA contract toggle applies to both NAPSA sides but never changes PAYE', () => {
  const on = computePayrollItem(15000, CONFIG_2026, {
    napsa_enabled: true,
    nhima_enabled: true,
  });
  const off = computePayrollItem(15000, CONFIG_2026, {
    napsa_enabled: false,
    nhima_enabled: true,
  });

  assert.equal(on.paye_tax, off.paye_tax);
  assert.equal(off.napsa_employee, 0);
  assert.equal(off.napsa_employer, 0);
  assert.equal(Number((off.net_salary - on.net_salary).toFixed(2)), on.napsa_employee);
});

test('NAPSA employee and employer contributions each respect the earnings ceiling', () => {
  const result = computePayrollItem(50000, CONFIG_2026);
  assert.equal(result.napsa_employee, 1861.80);
  assert.equal(result.napsa_employer, 1861.80);
});

test('NHIMA basis is configurable and the contract switch controls both NHIMA sides', () => {
  const basic = computePayslip({
    basicSalary: 35000,
    taxableAllowances: 15000,
    napsaEnabled: false,
    nhimaEnabled: false,
  }, { ...CONFIG_2027, nhima_basis: 'BASIC' });

  const gross = computePayslip({
    basicSalary: 35000,
    taxableAllowances: 15000,
    napsaEnabled: false,
    nhimaEnabled: false,
  }, CONFIG_2027);

  assert.equal(basic.employeeNhima, 0);
  assert.equal(basic.employerNhima, 0);
  assert.equal(gross.employeeNhima, 0);
  assert.equal(gross.employerNhima, 0);
  assert.equal(basic.paye, gross.paye);
});

test('SDL is employer-only and included in cost to company, never employee deductions', () => {
  const result = computePayslip({
    basicSalary: 15000,
    taxableAllowances: 0,
  }, CONFIG_2026);

  assert.equal(result.employerSdl, 75);
  assert.equal(result.totalEmployeeDeductions, 4076);
  assert.equal(result.netPay, 10924);
  assert.equal(result.totalCostToCompany, 15975);
});

test('verified contractor fee uses WHT only and excludes employee statutory lines', () => {
  const result = computePayslip({
    contractType: 'CONTRACTOR',
    basicSalary: 0,
    taxableAllowances: 11000,
    contractFeeAmount: 10000,
    whtRate: 0.15,
    payeEnabled: false,
    napsaEnabled: false,
    nhimaEnabled: false,
  }, CONFIG_2026);

  assert.equal(result.gross, 11000);
  assert.equal(result.paye, 0);
  assert.equal(result.employeeNapsa, 0);
  assert.equal(result.employerNapsa, 0);
  assert.equal(result.employeeNhima, 0);
  assert.equal(result.employerNhima, 0);
  assert.equal(result.employerSdl, 0);
  assert.equal(result.withholdingTax, 1500);
  assert.equal(result.totalEmployeeDeductions, 1500);
  assert.equal(result.netPay, 9500);
  assert.equal(result.totalCostToCompany, 11000);
});

test('contractor WHT is calculated on contract fee, excluding separately paid reimbursements', () => {
  const result = computePayslip({
    contractType: 'CONTRACTOR',
    basicSalary: 0,
    taxableAllowances: 11000,
    contractFeeAmount: 10000,
    whtRate: 0.15,
    payeEnabled: false,
    napsaEnabled: false,
    nhimaEnabled: false,
    otherDeductions: 250,
  }, CONFIG_2026);

  assert.equal(result.withholdingTax, 1500);
  assert.equal(result.gross, 11000);
  assert.equal(result.netPay, 9250);
});

test('fixed-term employment stays on employee PAYE and statutory calculation', () => {
  const result = computePayslip({
    contractType: 'FIXED_TERM',
    basicSalary: 15000,
    taxableAllowances: 0,
    payeEnabled: true,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, CONFIG_2026);

  assert.equal(result.paye, 3176);
  assert.equal(result.employeeNapsa, 750);
  assert.equal(result.employeeNhima, 150);
  assert.equal(result.employerSdl, 75);
  assert.equal(result.withholdingTax, 0);
});

test('stipend payment structure can be configured without employee statutory deductions', () => {
  const result = computePayslip({
    contractType: 'STIPEND',
    basicSalary: 0,
    taxableAllowances: 2500,
    payeEnabled: false,
    napsaEnabled: false,
    nhimaEnabled: false,
  }, CONFIG_2026);

  assert.equal(result.gross, 2500);
  assert.equal(result.paye, 0);
  assert.equal(result.employeeNapsa, 0);
  assert.equal(result.employeeNhima, 0);
  assert.equal(result.employerSdl, 0);
  assert.equal(result.withholdingTax, 0);
  assert.equal(result.netPay, 2500);
});

test('custom deductions are subtracted after PAYE, NAPSA and NHIMA', () => {
  const withoutCustom = computePayslip({
    basicSalary: 15000,
    taxableAllowances: 0,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, CONFIG_2026);

  const withCustom = computePayslip({
    basicSalary: 15000,
    taxableAllowances: 0,
    napsaEnabled: true,
    nhimaEnabled: true,
    otherDeductions: 250,
  }, CONFIG_2026);

  assert.equal(withCustom.otherDeductions, 250);
  assert.equal(withCustom.totalEmployeeDeductions, withoutCustom.totalEmployeeDeductions + 250);
  assert.equal(withCustom.netPay, withoutCustom.netPay - 250);
  assert.equal(withCustom.totalCostToCompany, withoutCustom.totalCostToCompany);
});

test('loan deductions are capped after statutory deductions and never make net pay negative', () => {
  const result = computePayrollItem(10000, CONFIG_2026, {
    napsa_enabled: true,
    nhima_enabled: true,
    loanDeduction: 20000,
  });

  assert.equal(result.net_salary, 0);
  assert.equal(result.insufficient_pay, true);
  assert.ok(result.loan_deduction >= 0);
});


test('paid gratuity is included in gross while employer gratuity accrual only increases company cost', () => {
  const beforePaidGratuity = computePayslip({
    basicSalary: 4000,
    taxableAllowances: 11076.92,
    payeEnabled: true,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, CONFIG_2026);

  const afterPaidGratuity = computePayslip({
    basicSalary: 4000,
    taxableAllowances: 12209.33,
    payeEnabled: true,
    napsaEnabled: true,
    nhimaEnabled: true,
  }, CONFIG_2026);

  assert.equal(Number((afterPaidGratuity.gross - beforePaidGratuity.gross).toFixed(2)), 1132.41);
  assert.ok(afterPaidGratuity.paye > beforePaidGratuity.paye);
  assert.ok(afterPaidGratuity.netPay > beforePaidGratuity.netPay);

  const withoutAccrual = computePayrollItem(15076.92, CONFIG_2026, {
    basicSalary: 4000,
    taxableAllowances: 11076.92,
    payeEnabled: true,
    napsaEnabled: true,
    nhimaEnabled: true,
  });
  const withAccrual = computePayrollItem(15076.92, CONFIG_2026, {
    basicSalary: 4000,
    taxableAllowances: 11076.92,
    payeEnabled: true,
    napsaEnabled: true,
    nhimaEnabled: true,
    employerGratuityAccrual: 1000,
  });

  assert.equal(withAccrual.gross, withoutAccrual.gross);
  assert.equal(withAccrual.net_salary, withoutAccrual.net_salary);
  assert.equal(withAccrual.total_employee_deductions, withoutAccrual.total_employee_deductions);
  assert.equal(withAccrual.total_employer_statutory, withoutAccrual.total_employer_statutory);
  assert.equal(withAccrual.employer_gratuity_accrual, 1000);
  assert.equal(withAccrual.total_cost_to_company, withoutAccrual.total_cost_to_company + 1000);
});
