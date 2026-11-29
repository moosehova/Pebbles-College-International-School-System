const pool = require('../config/database');

// Statutory rates live in payroll_statutory_config so they can be corrected as
// ZRA/NHIMA update them without a code deploy. This is only a last-resort
// fallback if a school has no config row for the requested year.
const FALLBACK_CONFIG = {
  napsa_rate:   0.05,
  napsa_ceiling: 1861.80,
  nhima_rate:   0.01,
  paye_bands: [{ upTo: 5100, rate: 0 }, { upTo: 7100, rate: 0.20 }, { upTo: 9200, rate: 0.30 }, { upTo: null, rate: 0.37 }],
};

async function getStatutoryConfig(schoolId, year) {
  const result = await pool.query(`
    SELECT * FROM payroll_statutory_config WHERE school_id = $1 AND year <= $2
    ORDER BY year DESC LIMIT 1
  `, [schoolId, year]);
  return result.rows[0] || FALLBACK_CONFIG;
}

function calculatePAYE(taxableIncome, bands) {
  let tax = 0;
  let lastCap = 0;
  for (const band of bands) {
    const cap = band.upTo === null ? Infinity : parseFloat(band.upTo);
    if (taxableIncome <= lastCap) break;
    const taxableInBand = Math.min(taxableIncome, cap) - lastCap;
    if (taxableInBand > 0) tax += taxableInBand * parseFloat(band.rate);
    lastCap = cap;
  }
  return tax;
}

function calculateNAPSA(gross, config) {
  const contribution = gross * parseFloat(config.napsa_rate);
  return Math.min(contribution, parseFloat(config.napsa_ceiling));
}

function calculateNHIMA(gross, config) {
  const rate = parseFloat(config.nhima_rate ?? 0.01);
  return parseFloat((gross * rate).toFixed(2));
}

// Runs one staff member's full payroll calculation for chargeable gross emoluments.
// PAYE is calculated on full chargeable gross, with no deduction for employee
// NAPSA or NHIMA contributions. This follows ZRA's pension-contribution treatment
// effective 1 January 2018. Employee statutory deductions affect net pay only.
// NAPSA/NHIMA switches apply only to employee deductions. Employer contributions
// remain independent statutory obligations; PAYE is never toggleable.
// NAPSA exceptions require a separate documented statutory-compliance approval.
function computePayrollItem(gross, config, {
  loanDeduction = 0,
  napsa_enabled = true,
  nhima_enabled = true,
} = {}) {
  const napsa_employee = napsa_enabled ? calculateNAPSA(gross, config) : 0;
  const napsa_employer = calculateNAPSA(gross, config);
  const nhima_employee = nhima_enabled ? calculateNHIMA(gross, config) : 0;
  const nhima_employer = calculateNHIMA(gross, config);
  // Pension contributions never reduce PAYE chargeable emoluments.
  const paye_tax = calculatePAYE(gross, config.paye_bands);
  const availableAfterStatutory = gross - napsa_employee - nhima_employee - paye_tax;
  const actualLoan = parseFloat(Math.min(
    parseFloat(loanDeduction.toFixed(2)),
    Math.max(0, parseFloat(availableAfterStatutory.toFixed(2)))
  ).toFixed(2));
  const insufficient_pay = loanDeduction > 0 && actualLoan < loanDeduction - 0.005;
  const net_salary = parseFloat((availableAfterStatutory - actualLoan).toFixed(2));
  return {
    napsa_employee: parseFloat(napsa_employee.toFixed(2)),
    napsa_employer: parseFloat(napsa_employer.toFixed(2)),
    nhima_employee,
    nhima_employer,
    paye_tax:       parseFloat(paye_tax.toFixed(2)),
    net_salary,
    loan_deduction: actualLoan,
    insufficient_pay,
  };
}

// Chargeable emoluments include basic pay, fixed taxable allowances and
// all period-specific taxable earnings. Non-taxable reimbursements must not be
// passed into this function.
function calculateChargeableGross(earnings = {}) {
  const fields = [
    'basic_salary',
    'housing_allowance',
    'transport_allowance',
    'responsibility_allowance',
    'bonus',
    'overtime',
    'commission',
    'leave_pay',
    'fees',
    'other_taxable_emoluments',
  ];
  const total = fields.reduce((sum, field) => {
    const value = parseFloat(earnings[field] || 0);
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);
  return parseFloat(total.toFixed(2));
}

module.exports = { FALLBACK_CONFIG, getStatutoryConfig, calculatePAYE, calculateNAPSA, calculateNHIMA, calculateChargeableGross, computePayrollItem };
