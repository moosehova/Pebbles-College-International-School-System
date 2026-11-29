'use strict';

const pool = require('../config/database');

const PAYE_BANDS_2026 = [
  { upTo: 5100, rate: 0 },
  { upTo: 7100, rate: 0.20 },
  { upTo: 9200, rate: 0.30 },
  { upTo: null, rate: 0.37 },
];

const PAYE_BANDS_2027 = [
  { upTo: 5100, rate: 0 },
  { upTo: 7100, rate: 0.20 },
  { upTo: 9200, rate: 0.30 },
  { upTo: 37000, rate: 0.37 },
  { upTo: null, rate: 0.395 },
];

const FALLBACK_CONFIG = {
  taxYear: 2026,
  year: 2026,
  napsa_rate: 0.05,
  // Legacy field retained as a contribution cap for older callers.
  napsa_ceiling: 1861.80,
  napsa_earnings_ceiling: 37236,
  nhima_rate: 0.01,
  nhima_basis: 'BASIC',
  sdl_rate: 0.005,
  paye_bands: PAYE_BANDS_2026,
  effective_from: '2026-01-01',
  is_provisional: false,
};

const FALLBACK_CONFIG_2027 = {
  ...FALLBACK_CONFIG,
  taxYear: 2027,
  year: 2027,
  napsa_ceiling: 1861.80,
  napsa_earnings_ceiling: 37236,
  nhima_basis: 'GROSS',
  paye_bands: PAYE_BANDS_2027,
  effective_from: '2027-01-01',
  is_provisional: true,
  notes: 'Provisional 2027 settings. NAPSA earnings ceiling remains a K37,236 placeholder pending the 2027 NAPSA notice. NHIMA GROSS basis is pending final guidance.',
};

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

function asNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normaliseConfig(row, requestedYear) {
  const fallback = Number(requestedYear) >= 2027 ? FALLBACK_CONFIG_2027 : FALLBACK_CONFIG;
  if (!row) return { ...fallback, taxYear: Number(requestedYear), year: Number(requestedYear), is_fallback: true };

  let bands = row.paye_bands ?? fallback.paye_bands;
  if (typeof bands === 'string') {
    try { bands = JSON.parse(bands); } catch (_) { bands = fallback.paye_bands; }
  }

  const rate = asNumber(row.napsa_rate, fallback.napsa_rate);
  const legacyContributionCap = asNumber(row.napsa_ceiling, fallback.napsa_ceiling);
  const earningsCeiling = row.napsa_earnings_ceiling == null
    ? (rate > 0 ? legacyContributionCap / rate : fallback.napsa_earnings_ceiling)
    : asNumber(row.napsa_earnings_ceiling, fallback.napsa_earnings_ceiling);

  return {
    ...row,
    taxYear: Number(row.year ?? requestedYear),
    year: Number(row.year ?? requestedYear),
    napsa_rate: rate,
    napsa_ceiling: legacyContributionCap,
    napsa_earnings_ceiling: earningsCeiling,
    nhima_rate: asNumber(row.nhima_rate, fallback.nhima_rate),
    nhima_basis: String(row.nhima_basis || fallback.nhima_basis).toUpperCase() === 'GROSS' ? 'GROSS' : 'BASIC',
    sdl_rate: asNumber(row.sdl_rate, fallback.sdl_rate),
    paye_bands: Array.isArray(bands) ? bands : fallback.paye_bands,
    effective_from: row.effective_from || fallback.effective_from,
    is_provisional: Boolean(row.is_provisional ?? fallback.is_provisional),
    is_fallback: false,
  };
}

// Configurations are selected by exact tax year. We never silently apply a
// prior year's row to another year; an explicit fallback is returned instead.
async function getStatutoryConfig(schoolId, year) {
  const taxYear = Number(year);
  const result = await pool.query(
    'SELECT * FROM payroll_statutory_config WHERE school_id=$1 AND year=$2 LIMIT 1',
    [schoolId, taxYear]
  );
  return normaliseConfig(result.rows[0], taxYear);
}

function calculatePAYE(chargeableGross, bands) {
  const gross = Math.max(0, asNumber(chargeableGross));
  let tax = 0;
  let previousLimit = 0;

  for (const band of (Array.isArray(bands) ? bands : [])) {
    const bandLimit = band.limit !== undefined ? band.limit : band.upTo;
    const upper = bandLimit == null ? Infinity : asNumber(bandLimit, NaN);
    const rate = asNumber(band.rate, NaN);
    if (!Number.isFinite(upper) && upper !== Infinity) {
      throw new Error('PAYE band limit must be a number or null.');
    }
    if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
      throw new Error('PAYE band rate must be a decimal between 0 and 1.');
    }
    if (gross <= previousLimit) break;
    const taxableInBand = Math.max(0, Math.min(gross, upper) - previousLimit);
    tax += taxableInBand * rate;
    previousLimit = upper;
  }

  return round2(tax);
}

function calculateNAPSA(gross, config = FALLBACK_CONFIG) {
  const rate = asNumber(config.napsa_rate, 0.05);
  const earningsCeiling = config.napsa_earnings_ceiling == null
    ? (rate > 0 ? asNumber(config.napsa_ceiling, 1861.80) / rate : asNumber(gross))
    : asNumber(config.napsa_earnings_ceiling, asNumber(gross));
  const contributionBase = Math.min(Math.max(0, asNumber(gross)), Math.max(0, earningsCeiling));
  return round2(contributionBase * rate);
}

function calculateNHIMA(basicSalary, gross, config = FALLBACK_CONFIG) {
  const rate = asNumber(config.nhima_rate, 0.01);
  const basis = String(config.nhima_basis || 'BASIC').toUpperCase() === 'GROSS'
    ? Math.max(0, asNumber(gross))
    : Math.max(0, asNumber(basicSalary));
  return round2(basis * rate);
}

// Accepts either the TypeScript reference shape (camelCase) or the legacy
// payroll database shape (snake_case). Employer contributions remain separate
// from employee deduction switches.
function computePayslip(input = {}, config = FALLBACK_CONFIG) {
  const basicSalary = round2(input.basicSalary ?? input.basic_salary ?? 0);
  const taxableAllowances = round2(
    input.taxableAllowances ?? input.taxable_allowances ?? input.fixedTaxableAllowances ?? 0
  );
  const gross = round2(basicSalary + taxableAllowances);
  const contractType = String(input.contractType ?? input.contract_type ?? 'PERMANENT').toUpperCase();
  const payeEnabled = input.payeEnabled ?? input.paye_enabled ?? true;
  const napsaEnabled = input.napsaEnabled ?? input.napsa_enabled ?? true;
  const nhimaEnabled = input.nhimaEnabled ?? input.nhima_enabled ?? true;

  // PAYE is calculated first on the full gross base when the reviewed contract
  // classification says this is employment emoluments.
  const paye = payeEnabled ? calculatePAYE(gross, config.paye_bands) : 0;

  // The supplied contract rule binds the employee and employer sides to the
  // same contract eligibility switch. SDL is employer-only and applies to
  // employee emoluments, not contractor or non-employment stipend payments.
  const calculatedNapsa = calculateNAPSA(gross, config);
  const employeeNapsa = napsaEnabled ? calculatedNapsa : 0;
  const employerNapsa = employeeNapsa;

  const nhimaBasis = String(config.nhima_basis || 'BASIC').toUpperCase() === 'GROSS' ? 'GROSS' : 'BASIC';
  const calculatedNhima = calculateNHIMA(basicSalary, gross, config);
  const employeeNhima = nhimaEnabled ? calculatedNhima : 0;
  const employerNhima = employeeNhima;

  const employerSdl = payeEnabled ? round2(gross * asNumber(config.sdl_rate, 0.005)) : 0;

  // WHT is withheld from the service fee only. Separately itemised
  // reimbursements are included in the EFT gross but are not treated as the
  // contract-fee tax base by this calculation.
  const whtRate = asNumber(input.whtRate ?? input.wht_rate, 0);
  const contractFeeAmount = round2(input.contractFeeAmount ?? input.contract_fee_amount ?? gross);
  const withholdingTax = !payeEnabled && whtRate > 0
    ? round2(contractFeeAmount * whtRate)
    : 0;

  const requestedOtherDeductions = round2(input.otherDeductions ?? input.other_deductions ?? input.customDeductions ?? 0);
  const requestedLoan = round2(input.loanDeduction ?? input.loan_deduction ?? 0);
  const availableAfterStatutory = Math.max(0, round2(
    gross - paye - employeeNapsa - employeeNhima - withholdingTax
  ));
  const otherDeductions = Math.min(requestedOtherDeductions, availableAfterStatutory);
  const availableForLoan = Math.max(0, round2(availableAfterStatutory - otherDeductions));
  const loanDeduction = Math.min(requestedLoan, availableForLoan);

  const totalEmployeeDeductions = round2(
    paye + employeeNapsa + employeeNhima + withholdingTax + otherDeductions + loanDeduction
  );
  const netPay = round2(Math.max(0, gross - totalEmployeeDeductions));
  const totalEmployerStatutory = round2(employerNapsa + employerNhima + employerSdl);
  const employerGratuityAccrual = round2(input.employerGratuityAccrual ?? input.employer_gratuity_accrual ?? 0);
  const totalCostToCompany = round2(gross + totalEmployerStatutory + employerGratuityAccrual);

  return {
    gross,
    paye,
    employeeNapsa: round2(employeeNapsa),
    employerNapsa: round2(employerNapsa),
    employeeNhima: round2(employeeNhima),
    employerNhima: round2(employerNhima),
    employerSdl: round2(employerSdl),
    withholdingTax: round2(withholdingTax),
    whtRate: round2(whtRate),
    contractType,
    payeEnabled: Boolean(payeEnabled),
    napsaEnabled: Boolean(napsaEnabled),
    nhimaEnabled: Boolean(nhimaEnabled),
    otherDeductions: round2(otherDeductions),
    loanDeduction: round2(loanDeduction),
    totalEmployeeDeductions,
    netPay,
    totalEmployerStatutory,
    employerGratuityAccrual,
    totalCostToCompany,
    nhimaBasis,
    taxYear: Number(config.taxYear ?? config.year ?? new Date().getFullYear()),
    insufficientPay: requestedLoan > loanDeduction + 0.005,
  };
}

function computePayrollItem(gross, config = FALLBACK_CONFIG, options = {}) {
  const totalGross = round2(gross);
  const basicSalary = round2(options.basicSalary ?? options.basic_salary ?? totalGross);
  const taxableAllowances = round2(
    options.taxableAllowances ?? options.taxable_allowances ?? Math.max(0, totalGross - basicSalary)
  );
  const result = computePayslip({
    basicSalary,
    taxableAllowances,
    otherDeductions: options.otherDeductions ?? options.other_deductions ?? 0,
    loanDeduction: options.loanDeduction ?? options.loan_deduction ?? 0,
    contractType: options.contractType ?? options.contract_type ?? 'PERMANENT',
    contractFeeAmount: options.contractFeeAmount ?? options.contract_fee_amount ?? totalGross,
    payeEnabled: options.payeEnabled ?? options.paye_enabled ?? true,
    napsaEnabled: options.napsaEnabled ?? options.napsa_enabled ?? true,
    nhimaEnabled: options.nhimaEnabled ?? options.nhima_enabled ?? true,
    whtRate: options.whtRate ?? options.wht_rate ?? 0,
    employerGratuityAccrual: options.employerGratuityAccrual ?? options.employer_gratuity_accrual ?? 0,
  }, config);

  return {
    contract_type: result.contractType,
    paye_enabled: result.payeEnabled,
    napsa_enabled: result.napsaEnabled,
    nhima_enabled: result.nhimaEnabled,
    wht_rate: result.whtRate,
    withholding_tax: result.withholdingTax,
    napsa_employee: result.employeeNapsa,
    napsa_employer: result.employerNapsa,
    nhima_employee: result.employeeNhima,
    nhima_employer: result.employerNhima,
    employer_sdl: result.employerSdl,
    paye_tax: result.paye,
    total_employee_deductions: result.totalEmployeeDeductions,
    total_employer_statutory: result.totalEmployerStatutory,
    employer_gratuity_accrual: result.employerGratuityAccrual,
    total_cost_to_company: result.totalCostToCompany,
    net_salary: result.netPay,
    loan_deduction: result.loanDeduction,
    other_deductions: result.otherDeductions,
    nhima_basis: result.nhimaBasis,
    tax_year: result.taxYear,
    insufficient_pay: result.insufficientPay,
  };
}

function calculateChargeableGross(earnings = {}) {
  const fields = [
    'basic_salary',
    'housing_allowance',
    'transport_allowance',
    'responsibility_allowance',
    'lunch_allowance',
    'children_bus_care_allowance',
    'gratuity',
    'bonus',
    'overtime',
    'commission',
    'leave_pay',
    'fees',
    'other_taxable_emoluments',
  ];
  const total = fields.reduce((sum, field) => {
    const value = asNumber(earnings[field], 0);
    return sum + value;
  }, 0);
  return round2(total);
}

module.exports = {
  PAYE_BANDS_2026,
  PAYE_BANDS_2027,
  FALLBACK_CONFIG,
  FALLBACK_CONFIG_2027,
  round2,
  getStatutoryConfig,
  calculatePAYE,
  calculatePaye: calculatePAYE,
  calculateNAPSA,
  calculateNHIMA,
  calculateChargeableGross,
  computePayslip,
  computePayrollItem,
};
