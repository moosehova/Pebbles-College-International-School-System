const round2 = value => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const asNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

function calculatePaye(gross, bands = []) {
  let tax = 0;
  let previousLimit = 0;
  for (const band of (Array.isArray(bands) ? bands : [])) {
    const rawLimit = band.limit !== undefined ? band.limit : band.upTo;
    const upper = rawLimit == null ? Infinity : asNumber(rawLimit, NaN);
    const rate = asNumber(band.rate, NaN);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1) continue;
    if (!Number.isFinite(upper) && upper !== Infinity) continue;
    if (gross <= previousLimit) break;
    tax += Math.max(0, Math.min(gross, upper) - previousLimit) * rate;
    previousLimit = upper;
  }
  return round2(tax);
}

/**
 * Browser-safe counterpart of backend/src/utils/payrollEngine.js.
 * It deliberately accepts the live, unsaved form values and an API-loaded
 * statutory config. It does not make requests or persist anything.
 */
export function computePayslip(input = {}, config = {}) {
  const basicSalary = round2(input.basicSalary ?? input.basic_salary ?? 0);
  const taxableAllowances = round2(
    input.taxableAllowances ?? input.taxable_allowances ?? 0
  );
  const gross = round2(basicSalary + taxableAllowances);

  const payeEnabled = input.payeEnabled ?? input.paye_enabled ?? true;
  const napsaEnabled = input.napsaEnabled ?? input.napsa_enabled ?? true;
  const nhimaEnabled = input.nhimaEnabled ?? input.nhima_enabled ?? true;

  const paye = payeEnabled ? calculatePaye(gross, config.paye_bands) : 0;

  const napsaRate = asNumber(config.napsa_rate, 0.05);
  const napsaEarningsCeiling = config.napsa_earnings_ceiling == null
    ? (napsaRate > 0 ? asNumber(config.napsa_ceiling, 1861.8) / napsaRate : gross)
    : asNumber(config.napsa_earnings_ceiling, gross);
  const calculatedNapsa = round2(Math.min(Math.max(0, gross), Math.max(0, napsaEarningsCeiling)) * napsaRate);
  const employeeNapsa = napsaEnabled ? calculatedNapsa : 0;
  const employerNapsa = employeeNapsa;

  const nhimaRate = asNumber(config.nhima_rate, 0.01);
  const nhimaBasis = String(config.nhima_basis || 'BASIC').toUpperCase() === 'GROSS' ? 'GROSS' : 'BASIC';
  const nhimaBase = nhimaBasis === 'GROSS' ? gross : basicSalary;
  const calculatedNhima = round2(Math.max(0, nhimaBase) * nhimaRate);
  const employeeNhima = nhimaEnabled ? calculatedNhima : 0;
  const employerNhima = employeeNhima;

  const employerSdl = payeEnabled ? round2(gross * asNumber(config.sdl_rate, 0.005)) : 0;
  const whtRate = asNumber(input.whtRate ?? input.wht_rate, 0);
  const contractFeeAmount = round2(input.contractFeeAmount ?? input.contract_fee_amount ?? gross);
  const withholdingTax = !payeEnabled && whtRate > 0
    ? round2(contractFeeAmount * whtRate)
    : 0;

  const employerGratuityAccrual = round2(
    input.employerGratuityAccrual ?? input.employer_gratuity_accrual ?? 0
  );
  const totalDeductions = round2(paye + employeeNapsa + employeeNhima + withholdingTax);
  const netPay = round2(Math.max(0, gross - totalDeductions));
  const totalEmployerStatutory = round2(employerNapsa + employerNhima + employerSdl);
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
    totalDeductions,
    netPay,
    employerGratuityAccrual,
    totalEmployerStatutory,
    totalCostToCompany,
    nhimaBasis,
    taxYear: Number(config.taxYear ?? config.year ?? new Date().getFullYear()),
  };
}

