const pool = require('../config/database');

// Statutory rates (NAPSA ceiling, PAYE bands) live in payroll_statutory_config
// so they can be corrected as ZRA updates them without a code deploy — see
// GET/PUT /api/payroll/statutory-config. This is only a last-resort fallback
// if a school somehow has no config row for the requested year.
const FALLBACK_CONFIG = {
  napsa_rate: 0.05,
  napsa_ceiling: 1861.80,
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

// Runs one staff member's full payroll calculation for a given gross salary.
// Shared by the /payroll/generate route and the demo seed script so payslip
// numbers are never hand-typed in two places.
function computePayrollItem(gross, config) {
  const napsa_employee = calculateNAPSA(gross, config);
  const napsa_employer = calculateNAPSA(gross, config);
  const paye_tax = calculatePAYE(gross - napsa_employee, config.paye_bands);
  const net_salary = gross - napsa_employee - paye_tax;
  return { napsa_employee, napsa_employer, paye_tax, net_salary };
}

module.exports = { FALLBACK_CONFIG, getStatutoryConfig, calculatePAYE, calculateNAPSA, computePayrollItem };
