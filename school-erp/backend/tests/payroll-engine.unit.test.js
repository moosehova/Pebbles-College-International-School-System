'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  FALLBACK_CONFIG,
  calculatePAYE,
  calculateChargeableGross,
  computePayrollItem,
} = require('../src/utils/payrollEngine');

const CONFIG_2026 = {
  ...FALLBACK_CONFIG,
  napsa_rate: 0.05,
  napsa_ceiling: 1861.80,
  nhima_rate: 0.01,
  paye_bands: [
    { upTo: 5100, rate: 0 },
    { upTo: 7100, rate: 0.20 },
    { upTo: 9200, rate: 0.30 },
    { upTo: null, rate: 0.37 },
  ],
};

test('chargeable gross includes fixed and variable taxable emoluments', () => {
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

test('2026 ZRA example: PAYE on K15,000 gross is K3,176', () => {
  assert.equal(calculatePAYE(15000, CONFIG_2026.paye_bands), 3176);
});

test('PAYE is calculated on full gross and is identical with NAPSA ON or OFF', () => {
  const gross = 15000;
  const withNapsa = computePayrollItem(gross, CONFIG_2026, {
    napsa_enabled: true,
    nhima_enabled: true,
  });
  const withoutNapsa = computePayrollItem(gross, CONFIG_2026, {
    napsa_enabled: false,
    nhima_enabled: true,
  });

  const expectedPaye = calculatePAYE(gross, CONFIG_2026.paye_bands);
  assert.equal(withNapsa.paye_tax, expectedPaye);
  assert.equal(withoutNapsa.paye_tax, expectedPaye);
  assert.equal(withNapsa.paye_tax, withoutNapsa.paye_tax);
  assert.equal(withNapsa.napsa_employee, 750);
  assert.equal(withoutNapsa.napsa_employee, 0);
  assert.equal(withoutNapsa.napsa_employer, withNapsa.napsa_employer);
  assert.equal(
    Number((withoutNapsa.net_salary - withNapsa.net_salary).toFixed(2)),
    750
  );
});

test('NAPSA employee and employer contributions each respect the K1,861.80 2026 ceiling', () => {
  const result = computePayrollItem(50000, CONFIG_2026);
  assert.equal(result.napsa_employee, 1861.80);
  assert.equal(result.napsa_employer, 1861.80);
});

test('PAYE remains on full gross when both employee NAPSA and NHIMA are OFF', () => {
  const gross = 10000;
  const allOn = computePayrollItem(gross, CONFIG_2026, {
    napsa_enabled: true,
    nhima_enabled: true,
  });
  const allOff = computePayrollItem(gross, CONFIG_2026, {
    napsa_enabled: false,
    nhima_enabled: false,
  });

  assert.equal(allOn.paye_tax, calculatePAYE(gross, CONFIG_2026.paye_bands));
  assert.equal(allOff.paye_tax, allOn.paye_tax);
  assert.equal(allOff.napsa_employee, 0);
  assert.equal(allOff.nhima_employee, 0);
  assert.equal(allOff.napsa_employer, allOn.napsa_employer);
  assert.equal(allOff.nhima_employer, allOn.nhima_employer);
});

test('loan deduction is capped after PAYE and statutory deductions, never making net pay negative', () => {
  const result = computePayrollItem(10000, CONFIG_2026, {
    napsa_enabled: true,
    nhima_enabled: true,
    loanDeduction: 20000,
  });

  assert.equal(result.net_salary, 0);
  assert.equal(result.insufficient_pay, true);
  assert.ok(result.loan_deduction >= 0);
});
