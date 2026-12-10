const router = require('express').Router();
const PDFDocument = require('pdfkit');
const pool = require('../config/database');
const { authenticate, requirePermission } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');
const { getStatutoryConfig, computePayrollItem, calculateChargeableGross } = require('../utils/payrollEngine');
const { calculateStaffPayrollProration } = require('../utils/employmentLifecycle');

router.use(authenticate);

const QRCode = require('qrcode');
const { getOrCreateIssuance } = require('../utils/documentIssuance');
const {
  MARGIN, BRAND, LOGO_PATH, FONT_REG, FONT_BOLD,
  registerFonts, fmtDate,
  drawPageHeader, drawLabelValue, drawKeyFigureBox, drawVerificationBlock, drawFooter,
} = require('../utils/pdfHelpers');

const MONTH_NAMES = ['January','February','March','April','May','June',
                     'July','August','September','October','November','December'];

const isTrueFlag = value => value === true || value === 'true';

// ── Statutory config ──────────────────────────────────────────────────────────

router.get('/statutory-config', requirePermission('payroll.view'), async (req, res) => {
  try {
    const requestedYear = Number(req.query.taxYear ?? req.query.year ?? new Date().getFullYear());
    if (!Number.isInteger(requestedYear) || requestedYear < 2000 || requestedYear > 2200) {
      return res.status(400).json({ error: 'A valid statutory tax year is required.' });
    }
    const config = await getStatutoryConfig(req.user.school_id, requestedYear);
    res.json({
      ...config,
      year: config.year || requestedYear,
      taxYear: config.taxYear || requestedYear,
      isFallback: Boolean(config.is_fallback),
    });
  } catch (err) {
    console.error('[payroll statutory config GET]', err.message);
    res.status(500).json({ error: 'Unable to load statutory configuration.' });
  }
});

router.put('/statutory-config', requirePermission('payroll.manage'), async (req, res) => {
  const body = req.body || {};
  const taxYear = Number(body.taxYear ?? body.year);
  const napsaRate = Number(body.napsa_rate);
  const nhimaRate = body.nhima_rate == null ? 0.01 : Number(body.nhima_rate);
  const sdlRate = body.sdl_rate == null ? 0.005 : Number(body.sdl_rate);
  const nhimaBasis = String(body.nhima_basis || (taxYear >= 2027 ? 'GROSS' : 'BASIC')).toUpperCase();
  const earningsCeiling = body.napsa_earnings_ceiling == null
    ? (napsaRate > 0 ? Number(body.napsa_ceiling) / napsaRate : 37236)
    : Number(body.napsa_earnings_ceiling);
  const bandsInput = Array.isArray(body.paye_bands) ? body.paye_bands : [];

  if (!Number.isInteger(taxYear) || taxYear < 2000 || taxYear > 2200) {
    return res.status(400).json({ error: 'taxYear must be a valid year.' });
  }
  if (![napsaRate, nhimaRate, sdlRate].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
    return res.status(400).json({ error: 'NAPSA, NHIMA and SDL rates must be decimals between 0 and 1.' });
  }
  if (!Number.isFinite(earningsCeiling) || earningsCeiling < 0) {
    return res.status(400).json({ error: 'NAPSA earnings ceiling must be a valid non-negative amount.' });
  }
  if (!['BASIC', 'GROSS'].includes(nhimaBasis)) {
    return res.status(400).json({ error: 'nhima_basis must be BASIC or GROSS.' });
  }
  if (!bandsInput.length) {
    return res.status(400).json({ error: 'At least one progressive PAYE band is required.' });
  }

  const payeBands = [];
  let previousLimit = 0;
  for (let index = 0; index < bandsInput.length; index += 1) {
    const band = bandsInput[index] || {};
    const rawLimit = band.limit !== undefined ? band.limit : band.upTo;
    const limit = rawLimit == null || rawLimit === '' ? null : Number(rawLimit);
    const rate = Number(band.rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
      return res.status(400).json({ error: `PAYE band ${index + 1} has an invalid rate.` });
    }
    if (limit === null) {
      if (index !== bandsInput.length - 1) {
        return res.status(400).json({ error: 'Only the final PAYE band may have an unlimited upper limit.' });
      }
    } else if (!Number.isFinite(limit) || limit <= previousLimit) {
      return res.status(400).json({ error: 'PAYE band upper limits must be positive and strictly increasing.' });
    }
    payeBands.push({ upTo: limit, rate });
    if (limit !== null) previousLimit = limit;
  }
  if (payeBands[payeBands.length - 1].upTo !== null) {
    return res.status(400).json({ error: 'The final PAYE band must be unlimited.' });
  }

  const contributionCeiling = Number((earningsCeiling * napsaRate).toFixed(2));
  const effectiveFrom = body.effective_from || `${taxYear}-01-01`;
  const isProvisional = typeof body.is_provisional === 'boolean'
    ? body.is_provisional
    : taxYear >= 2027;
  const notes = typeof body.notes === 'string' ? body.notes.trim() : null;

  let client;
  let inTransaction = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    inTransaction = true;

    const previousRes = await client.query(
      'SELECT * FROM payroll_statutory_config WHERE school_id=$1 AND year=$2 FOR UPDATE',
      [req.user.school_id, taxYear]
    );

    const result = await client.query(`
      INSERT INTO payroll_statutory_config
        (school_id, year, napsa_rate, napsa_ceiling, napsa_earnings_ceiling,
         nhima_rate, nhima_basis, sdl_rate, paye_bands, effective_from,
         is_provisional, notes, updated_by, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,NOW())
      ON CONFLICT (school_id, year) DO UPDATE SET
        napsa_rate=EXCLUDED.napsa_rate,
        napsa_ceiling=EXCLUDED.napsa_ceiling,
        napsa_earnings_ceiling=EXCLUDED.napsa_earnings_ceiling,
        nhima_rate=EXCLUDED.nhima_rate,
        nhima_basis=EXCLUDED.nhima_basis,
        sdl_rate=EXCLUDED.sdl_rate,
        paye_bands=EXCLUDED.paye_bands,
        effective_from=EXCLUDED.effective_from,
        is_provisional=EXCLUDED.is_provisional,
        notes=EXCLUDED.notes,
        updated_by=EXCLUDED.updated_by,
        updated_at=NOW()
      RETURNING *
    `, [
      req.user.school_id, taxYear, napsaRate, contributionCeiling, earningsCeiling,
      nhimaRate, nhimaBasis, sdlRate, JSON.stringify(payeBands), effectiveFrom,
      isProvisional, notes, req.user.id,
    ]);

    await client.query(`
      INSERT INTO payroll_statutory_config_audit
        (school_id, tax_year, previous_config, new_config, reason, changed_by)
      VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6)
    `, [
      req.user.school_id,
      taxYear,
      previousRes.rows[0] ? JSON.stringify(previousRes.rows[0]) : null,
      JSON.stringify(result.rows[0]),
      notes || 'Statutory configuration updated',
      req.user.id,
    ]);

    await client.query('COMMIT');
    inTransaction = false;
    res.json({ ...result.rows[0], taxYear, year: taxYear, isFallback: false });
  } catch (err) {
    if (inTransaction && client) {
      try { await client.query('ROLLBACK'); } catch (_) {}
    }
    console.error('[payroll statutory config PUT]', err.message);
    res.status(500).json({ error: 'Unable to save statutory configuration.' });
  } finally {
    if (client) client.release();
  }
});

// ── Period variable taxable emoluments ────────────────────────────────────────

const VARIABLE_EARNING_FIELDS = [
  'bonus', 'overtime', 'commission', 'leave_pay', 'fees', 'other_taxable_emoluments', 'gratuity',
];

function asIsoDateOnly(value) {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '';
}

function validPayrollPeriod(month, year) {
  return Number.isInteger(Number(month)) &&
    Number(month) >= 1 && Number(month) <= 12 &&
    Number.isInteger(Number(year)) &&
    Number(year) >= 2000 && Number(year) <= 2200;
}

// Variable emoluments and custom deductions belong to a staff member and payroll period, not their
// permanent salary profile.
router.get('/variable-earnings', requirePermission('payroll.view'), async (req, res) => {
  try {
    const { month, year } = req.query;
    if (!validPayrollPeriod(month, year)) {
      return res.status(400).json({ error: 'A valid payroll month and year are required.' });
    }
    const result = await pool.query(`
      SELECT
        s.id AS staff_id, s.staff_number, s.first_name, s.last_name, s.position,
        s.employment_date, s.last_working_date, s.contract_end_date, s.employment_status,
        sc.effective_from AS contract_effective_from, sc.effective_to AS contract_effective_to,
        COALESCE(s.basic_salary, 0) AS basic_salary,
        COALESCE(s.housing_allowance, 0) AS housing_allowance,
        COALESCE(s.transport_allowance, 0) AS transport_allowance,
        COALESCE(s.responsibility_allowance, 0) AS responsibility_allowance,
        COALESCE(s.lunch_allowance, 0) AS lunch_allowance,
        COALESCE(s.children_bus_care_allowance, 0) AS children_bus_care_allowance,
        COALESCE(sc.contract_type, 'PERMANENT') AS contract_type,
        COALESCE(ss.code, 'STANDARD_EMPLOYEE') AS salary_structure_code,
        COALESCE(sc.fee_basis, 'FLAT') AS fee_basis,
        COALESCE(sc.contract_fee_amount, 0) AS contract_default_fee_amount,
        COALESCE(sc.hourly_rate, 0) AS contract_default_hourly_rate,
        COALESCE(sc.unit_label, 'unit') AS contract_unit_label,
        COALESCE(sc.unit_rate, 0) AS contract_default_unit_rate,
        COALESCE(sc.paye_enabled, true) AS paye_enabled,
        COALESCE(sc.napsa_enabled, true) AS napsa_enabled,
        COALESCE(sc.nhima_enabled, true) AS nhima_enabled,
        COALESCE(sc.wht_rate, 0) AS wht_rate,
        COALESCE(sc.wht_category, 'NONE') AS wht_category,
        COALESCE(sc.tax_residency, 'RESIDENT') AS tax_residency,
        COALESCE(NULLIF(v.contract_fee_amount,0), sc.contract_fee_amount, 0) AS contract_fee_amount,
        COALESCE(v.contract_hours, 0) AS contract_hours,
        COALESCE(NULLIF(v.contract_hourly_rate,0), sc.hourly_rate, 0) AS contract_hourly_rate,
        COALESCE(v.contract_units, 0) AS contract_units,
        COALESCE(NULLIF(v.contract_unit_rate,0), sc.unit_rate, 0) AS contract_unit_rate,
        COALESCE(v.contract_reimbursements, 0) AS contract_reimbursements,
        COALESCE(NULLIF(v.stipend_amount,0), sc.contract_fee_amount, 0) AS stipend_amount,
        COALESCE(v.wht_tax_point_date::TEXT, '') AS wht_tax_point_date,
        COALESCE(v.bonus, 0) AS bonus,
        COALESCE(v.overtime, 0) AS overtime,
        COALESCE(v.commission, 0) AS commission,
        COALESCE(v.leave_pay, 0) AS leave_pay,
        COALESCE(v.fees, 0) AS fees,
        COALESCE(v.other_taxable_emoluments, 0) AS other_taxable_emoluments,
        COALESCE(v.gratuity, 0) AS gratuity,
        COALESCE(v.gratuity_accrual, 0) AS gratuity_accrual,
        COALESCE(d.amount, 0) AS custom_deduction,
        COALESCE(v.notes, '') AS notes,
        v.updated_at
      FROM staff s
      LEFT JOIN payroll_variable_earnings v
        ON v.staff_id=s.id AND v.school_id=s.school_id
       AND v.month=$2 AND v.year=$3
      LEFT JOIN payroll_custom_deductions d
        ON d.staff_id=s.id AND d.school_id=s.school_id
       AND d.month=$2 AND d.year=$3
      LEFT JOIN LATERAL (
        SELECT sc.*
        FROM staff_contracts sc
        WHERE sc.staff_id=s.id AND sc.school_id=s.school_id
          AND sc.effective_from <= (make_date($3,$2,1) + INTERVAL '1 month - 1 day')::date
          AND (sc.effective_to IS NULL OR sc.effective_to >= make_date($3,$2,1))
        ORDER BY sc.effective_from DESC
        LIMIT 1
      ) sc ON true
      LEFT JOIN salary_structures ss ON ss.id=sc.salary_structure_id
      WHERE s.school_id=$1
        AND (s.employment_date IS NULL OR s.employment_date <= (make_date($3,$2,1) + INTERVAL '1 month - 1 day')::date)
        AND (s.last_working_date IS NULL OR s.last_working_date >= make_date($3,$2,1))
        AND (s.contract_end_date IS NULL OR s.contract_end_date >= make_date($3,$2,1))
        AND (s.is_active=true OR s.last_working_date IS NOT NULL)
      ORDER BY s.last_name, s.first_name
    `, [req.user.school_id, Number(month), Number(year)]);
    res.json(result.rows.map(row => ({
      ...row,
      ...calculateStaffPayrollProration(row, Number(year), Number(month)),
    })));
  } catch (err) {
    console.error('[payroll variable earnings GET]', err.message);
    res.status(500).json({ error: 'Unable to load variable earnings.' });
  }
});

// Saved changes are auditable and locked after the payroll run is processed.
router.put('/variable-earnings', requirePermission('payroll.manage'), async (req, res) => {
  const { month, year, entries, reason } = req.body || {};
  if (!validPayrollPeriod(month, year)) {
    return res.status(400).json({ error: 'A valid payroll month and year are required.' });
  }
  if (!Array.isArray(entries) || entries.length > 1000) {
    return res.status(400).json({ error: 'entries must be an array of no more than 1,000 employees.' });
  }
  const changeReason = typeof reason === 'string' ? reason.trim() : '';
  if (changeReason.length < 5) {
    return res.status(400).json({ error: 'Enter a reason of at least 5 characters for this payroll update.' });
  }

  const seen = new Set();
  const normalised = [];
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  for (const entry of entries) {
    if (!entry || typeof entry.staff_id !== 'string' || !uuidPattern.test(entry.staff_id) || seen.has(entry.staff_id)) {
      return res.status(400).json({ error: 'Each employee must have one valid, unique staff_id.' });
    }
    seen.add(entry.staff_id);
    const values = {};
    for (const field of VARIABLE_EARNING_FIELDS) {
      const raw = entry[field] === '' || entry[field] == null ? 0 : Number(entry[field]);
      if (!Number.isFinite(raw) || raw < 0 || raw > 100000000) {
        return res.status(400).json({ error: `${field} must be a non-negative amount.` });
      }
      values[field] = Number(raw.toFixed(2));
    }
    const contractorFields = {};
    for (const field of ['contract_fee_amount', 'contract_hours', 'contract_hourly_rate', 'contract_units', 'contract_unit_rate', 'contract_reimbursements', 'stipend_amount']) {
      const raw = entry[field] === '' || entry[field] == null ? 0 : Number(entry[field]);
      if (!Number.isFinite(raw) || raw < 0 || raw > 100000000) {
        return res.status(400).json({ error: `${field} must be a non-negative amount.` });
      }
      contractorFields[field] = Number(raw.toFixed(2));
    }
    const rawGratuityAccrual = entry.gratuity_accrual === '' || entry.gratuity_accrual == null ? 0 : Number(entry.gratuity_accrual);
    if (!Number.isFinite(rawGratuityAccrual) || rawGratuityAccrual < 0 || rawGratuityAccrual > 100000000) {
      return res.status(400).json({ error: 'gratuity_accrual must be a non-negative amount.' });
    }
    contractorFields.gratuity_accrual = Number(rawGratuityAccrual.toFixed(2));
    const rawTaxPointDate = typeof entry.wht_tax_point_date === 'string' ? entry.wht_tax_point_date.trim() : '';
    if (rawTaxPointDate) {
      const parsedTaxPointDate = new Date(`${rawTaxPointDate}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawTaxPointDate) ||
          Number.isNaN(parsedTaxPointDate.getTime()) ||
          parsedTaxPointDate.toISOString().slice(0, 10) !== rawTaxPointDate) {
        return res.status(400).json({ error: 'wht_tax_point_date must be a valid ISO date (YYYY-MM-DD).' });
      }
    }
    contractorFields.wht_tax_point_date = rawTaxPointDate || null;

    const rawCustomDeduction = entry.custom_deduction === '' || entry.custom_deduction == null
      ? 0
      : Number(entry.custom_deduction);
    if (!Number.isFinite(rawCustomDeduction) || rawCustomDeduction < 0 || rawCustomDeduction > 100000000) {
      return res.status(400).json({ error: 'custom_deduction must be a non-negative amount.' });
    }
    const customDeduction = Number(rawCustomDeduction.toFixed(2));
    const notes = typeof entry.notes === 'string' ? entry.notes.trim() : '';
    if (notes.length > 500) {
      return res.status(400).json({ error: 'Employee earnings notes must be 500 characters or fewer.' });
    }
    normalised.push({ staff_id: entry.staff_id, ...values, ...contractorFields, custom_deduction: customDeduction, notes });
  }

  let client;
  let transactionStarted = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',
      [`payroll-period:${req.user.school_id}:${Number(year)}:${Number(month)}`]
    );

    const runRes = await client.query(
      'SELECT id, status FROM payroll_runs WHERE school_id=$1 AND month=$2 AND year=$3 FOR UPDATE',
      [req.user.school_id, Number(month), Number(year)]
    );
    if (runRes.rows[0]?.status === 'processed') {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(409).json({ error: 'This payroll period has already been approved. Reverse it before changing earnings.' });
    }

    const staffIds = normalised.map(entry => entry.staff_id);
    if (staffIds.length) {
      const staffRes = await client.query(`
        SELECT s.id,
               COALESCE(s.basic_salary, 0)::NUMERIC AS basic_salary,
               COALESCE(s.housing_allowance, 0)::NUMERIC AS housing_allowance,
               COALESCE(s.transport_allowance, 0)::NUMERIC AS transport_allowance,
               COALESCE(s.responsibility_allowance, 0)::NUMERIC AS responsibility_allowance,
               COALESCE(s.lunch_allowance, 0)::NUMERIC AS lunch_allowance,
               COALESCE(s.children_bus_care_allowance, 0)::NUMERIC AS children_bus_care_allowance,
               COALESCE(sc.contract_type, 'PERMANENT') AS contract_type,
               COALESCE(sc.fee_basis, 'FLAT') AS fee_basis,
               COALESCE(sc.contract_fee_amount, 0)::NUMERIC AS contract_default_fee,
               COALESCE(sc.hourly_rate, 0)::NUMERIC AS contract_default_hourly_rate,
               COALESCE(sc.unit_rate, 0)::NUMERIC AS contract_default_unit_rate,
               COALESCE(sc.wht_rate, 0)::NUMERIC AS contract_wht_rate
        FROM staff s
        LEFT JOIN LATERAL (
          SELECT *
          FROM staff_contracts sc
          WHERE sc.staff_id=s.id AND sc.school_id=s.school_id
            AND sc.effective_from <= (make_date($3,$4,1) + INTERVAL '1 month - 1 day')::date
            AND (sc.effective_to IS NULL OR sc.effective_to >= make_date($3,$4,1))
          ORDER BY sc.effective_from DESC LIMIT 1
        ) sc ON true
        WHERE s.school_id=$1 AND s.id=ANY($2::uuid[])
          AND (s.employment_date IS NULL OR s.employment_date <= (make_date($3,$4,1) + INTERVAL '1 month - 1 day')::date)
          AND (s.last_working_date IS NULL OR s.last_working_date >= make_date($3,$4,1))
          AND (s.contract_end_date IS NULL OR s.contract_end_date >= make_date($3,$4,1))
          AND (s.is_active=true OR s.last_working_date IS NOT NULL)
        FOR UPDATE OF s
      `, [req.user.school_id, staffIds, Number(year), Number(month)]);
      if (staffRes.rows.length !== staffIds.length) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return res.status(400).json({ error: 'One or more employees are not active in this school.' });
      }

      const entryByStaff = new Map(normalised.map(entry => [entry.staff_id, entry]));
      for (const staff of staffRes.rows) {
        const entry = entryByStaff.get(staff.id);
        const contractFee = staff.fee_basis === 'HOURLY'
          ? entry.contract_hours * (entry.contract_hourly_rate || Number(staff.contract_default_hourly_rate))
          : staff.fee_basis === 'UNIT'
            ? entry.contract_units * (entry.contract_unit_rate || Number(staff.contract_default_unit_rate))
            : (entry.contract_fee_amount || Number(staff.contract_default_fee));
        const contractorGross = contractFee + entry.contract_reimbursements;
        const stipendGross = entry.stipend_amount || Number(staff.contract_default_fee);
        if (staff.contract_type === 'CONTRACTOR' && Number(staff.contract_wht_rate) > 0 && !entry.wht_tax_point_date) {
          await client.query('ROLLBACK');
          transactionStarted = false;
          return res.status(400).json({
            error: 'Enter the earliest WHT tax point date (payment, accrual or when the fee becomes due) for every contractor payment with withholding tax.',
            code: 'WHT_TAX_POINT_DATE_REQUIRED',
          });
        }
        const fixedGross = Number(staff.basic_salary) +
          Number(staff.housing_allowance) +
          Number(staff.transport_allowance) +
          Number(staff.responsibility_allowance) +
          Number(staff.lunch_allowance) +
          Number(staff.children_bus_care_allowance);
        const variableGross = VARIABLE_EARNING_FIELDS.reduce((sum, field) => sum + entry[field], 0);
        const totalGross = Number((
          staff.contract_type === 'CONTRACTOR' ? contractorGross
            : staff.contract_type === 'STIPEND' ? stipendGross
              : fixedGross + variableGross
        ).toFixed(2));
        // payroll_items.gross_salary is DECIMAL(10,2), whose maximum is K99,999,999.99.
        if (!Number.isFinite(totalGross) || totalGross > 99999999.99) {
          await client.query('ROLLBACK');
          transactionStarted = false;
          return res.status(400).json({
            error: `Total gross emoluments exceed the supported amount for staff ${staff.id}.`,
          });
        }
      }
    }

    let changedCount = 0;
    for (const entry of normalised) {
      const existingRes = await client.query(`
        SELECT bonus, overtime, commission, leave_pay, fees,
               other_taxable_emoluments, gratuity, gratuity_accrual,
               contract_fee_amount, contract_hours, contract_hourly_rate,
               contract_units, contract_unit_rate, contract_reimbursements, stipend_amount,
               wht_tax_point_date, notes
        FROM payroll_variable_earnings
        WHERE school_id=$1 AND staff_id=$2 AND month=$3 AND year=$4
        FOR UPDATE
      `, [req.user.school_id, entry.staff_id, Number(month), Number(year)]);

      const previous = existingRes.rows[0] || null;
      const nextValues = {
        bonus: entry.bonus,
        overtime: entry.overtime,
        commission: entry.commission,
        leave_pay: entry.leave_pay,
        fees: entry.fees,
        other_taxable_emoluments: entry.other_taxable_emoluments,
        gratuity: entry.gratuity,
        gratuity_accrual: entry.gratuity_accrual,
        contract_fee_amount: entry.contract_fee_amount,
        contract_hours: entry.contract_hours,
        contract_hourly_rate: entry.contract_hourly_rate,
        contract_units: entry.contract_units,
        contract_unit_rate: entry.contract_unit_rate,
        contract_reimbursements: entry.contract_reimbursements,
        stipend_amount: entry.stipend_amount,
        wht_tax_point_date: entry.wht_tax_point_date,
        notes: entry.notes || null,
      };
      const hasAnyEarnings = VARIABLE_EARNING_FIELDS.some(field => nextValues[field] > 0) ||
        ['gratuity_accrual','contract_fee_amount','contract_hours','contract_hourly_rate','contract_units','contract_unit_rate','contract_reimbursements','stipend_amount'].some(field => nextValues[field] > 0);
      const hasNotes = Boolean(nextValues.notes);
      const changed = previous
        ? VARIABLE_EARNING_FIELDS.some(field =>
            Number(previous[field] || 0) !== nextValues[field]
          ) || ['gratuity_accrual','contract_fee_amount','contract_hours','contract_hourly_rate','contract_units','contract_unit_rate','contract_reimbursements','stipend_amount'].some(field =>
            Number(previous[field] || 0) !== nextValues[field]
          ) || (asIsoDateOnly(previous.wht_tax_point_date) || null) !== nextValues.wht_tax_point_date
          || (previous.notes || '') !== (nextValues.notes || '')
        : hasAnyEarnings || hasNotes;

      // A first-time all-zero row is already the default. Do not create noisy
      // empty records or audit events for staff with no variable earnings.
      if (changed) {
        await client.query(`
          INSERT INTO payroll_variable_earnings
            (school_id, staff_id, month, year, bonus, overtime, commission,
             leave_pay, fees, other_taxable_emoluments, gratuity, gratuity_accrual,
             contract_fee_amount, contract_hours, contract_hourly_rate, contract_units,
             contract_unit_rate, contract_reimbursements, stipend_amount, wht_tax_point_date,
             notes, created_by, updated_by, updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::date,$21,$22,$22,NOW())
          ON CONFLICT (school_id, staff_id, month, year) DO UPDATE SET
            bonus=EXCLUDED.bonus,
            overtime=EXCLUDED.overtime,
            commission=EXCLUDED.commission,
            leave_pay=EXCLUDED.leave_pay,
            fees=EXCLUDED.fees,
            other_taxable_emoluments=EXCLUDED.other_taxable_emoluments,
            gratuity=EXCLUDED.gratuity,
            gratuity_accrual=EXCLUDED.gratuity_accrual,
            contract_fee_amount=EXCLUDED.contract_fee_amount,
            contract_hours=EXCLUDED.contract_hours,
            contract_hourly_rate=EXCLUDED.contract_hourly_rate,
            contract_units=EXCLUDED.contract_units,
            contract_unit_rate=EXCLUDED.contract_unit_rate,
            contract_reimbursements=EXCLUDED.contract_reimbursements,
            stipend_amount=EXCLUDED.stipend_amount,
            wht_tax_point_date=EXCLUDED.wht_tax_point_date,
            notes=EXCLUDED.notes,
            updated_by=EXCLUDED.updated_by,
            updated_at=NOW()
        `, [
          req.user.school_id, entry.staff_id, Number(month), Number(year),
          entry.bonus, entry.overtime, entry.commission, entry.leave_pay,
          entry.fees, entry.other_taxable_emoluments, entry.gratuity, entry.gratuity_accrual,
          entry.contract_fee_amount, entry.contract_hours, entry.contract_hourly_rate,
          entry.contract_units, entry.contract_unit_rate, entry.contract_reimbursements,
          entry.stipend_amount, entry.wht_tax_point_date, nextValues.notes, req.user.id,
        ]);

        await client.query(`
          INSERT INTO payroll_variable_earnings_audit
            (school_id, staff_id, month, year, previous_values, new_values, reason, changed_by)
          VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)
        `, [
          req.user.school_id, entry.staff_id, Number(month), Number(year),
          previous ? JSON.stringify(previous) : null,
          JSON.stringify(nextValues), changeReason, req.user.id,
        ]);
        changedCount += 1;
      }

      const deductionRes = await client.query(`
        SELECT amount
        FROM payroll_custom_deductions
        WHERE school_id=$1 AND staff_id=$2 AND month=$3 AND year=$4
        FOR UPDATE
      `, [req.user.school_id, entry.staff_id, Number(month), Number(year)]);
      const previousDeduction = deductionRes.rows[0]
        ? Number(deductionRes.rows[0].amount || 0)
        : null;
      const deductionChanged = previousDeduction === null
        ? entry.custom_deduction > 0
        : previousDeduction !== entry.custom_deduction;

      if (deductionChanged) {
        await client.query(`
          INSERT INTO payroll_custom_deductions
            (school_id, staff_id, month, year, amount, created_by, updated_by, updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$6,NOW())
          ON CONFLICT (school_id, staff_id, month, year) DO UPDATE SET
            amount=EXCLUDED.amount,
            updated_by=EXCLUDED.updated_by,
            updated_at=NOW()
        `, [
          req.user.school_id, entry.staff_id, Number(month), Number(year),
          entry.custom_deduction, req.user.id,
        ]);

        await client.query(`
          INSERT INTO payroll_custom_deductions_audit
            (school_id, staff_id, month, year, previous_amount, new_amount, reason, changed_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        `, [
          req.user.school_id, entry.staff_id, Number(month), Number(year),
          previousDeduction, entry.custom_deduction, changeReason, req.user.id,
        ]);
        changedCount += 1;
      }
    }

    const requiresRecalculation = changedCount > 0 && Boolean(runRes.rows[0]);
    if (requiresRecalculation) {
      // Do not leave stale draft payroll items available for approval after an
      // earnings adjustment. A fresh payroll calculation is mandatory.
      await client.query('DELETE FROM payroll_items WHERE payroll_run_id=$1', [runRes.rows[0].id]);
    }

    await client.query('COMMIT');
    transactionStarted = false;
    res.json({
      saved: normalised.length,
      changed: changedCount,
      month: Number(month),
      year: Number(year),
      requires_recalculation: requiresRecalculation,
      message: requiresRecalculation
        ? 'Payroll changes saved. Recalculate before review and approval.'
        : 'Payroll earnings and deductions saved for this period.',
    });
  } catch (err) {
    if (transactionStarted && client) {
      try { await client.query('ROLLBACK'); } catch (_) {}
    }
    console.error('[payroll variable earnings PUT]', err.message);
    res.status(500).json({ error: 'Unable to save variable earnings.' });
  } finally {
    if (client) client.release();
  }
});

// ── List runs ─────────────────────────────────────────────────────────────────

router.get('/', requirePermission('payroll.view'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT pr.*, u.email as processed_by_email,
             COUNT(pi.id) as staff_count,
             SUM(pi.net_salary::NUMERIC) as total_net,
             SUM(pi.gross_salary::NUMERIC) as total_gross,
             pb.id AS payment_batch_id,
             pb.status AS payment_batch_status,
             pb.currency AS payment_batch_currency,
             pb.item_count AS payment_batch_item_count,
             pb.total_net_pay AS payment_batch_total_net_pay,
             pb.paid_at AS payment_batch_paid_at
      FROM payroll_runs pr
      LEFT JOIN users u ON u.id = pr.processed_by
      LEFT JOIN payroll_items pi ON pi.payroll_run_id = pr.id
      LEFT JOIN payroll_payment_batches pb ON pb.payroll_run_id=pr.id
      WHERE pr.school_id = $1
      GROUP BY pr.id, u.email, pb.id
      ORDER BY pr.year DESC, pr.month DESC
    `, [req.user.school_id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── Items for a run ───────────────────────────────────────────────────────────

router.get('/:id/items', requirePermission('payroll.view'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT pi.*, s.first_name || ' ' || s.last_name as staff_name,
             s.staff_number, s.position, s.department
      FROM payroll_items pi
      JOIN staff s ON s.id = pi.staff_id
      WHERE pi.payroll_run_id = $1
      ORDER BY s.last_name
    `, [req.params.id]);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// ── Generate payroll ──────────────────────────────────────────────────────────

router.post('/generate', requirePermission('payroll.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { month, year } = req.body;
    if (!validPayrollPeriod(month, year)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'A valid payroll month and year are required.' });
    }
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',
      [`payroll-period:${req.user.school_id}:${Number(year)}:${Number(month)}`]
    );

    // Atomically create or reclaim a draft run. WHERE clause on DO UPDATE
    // prevents overwriting a processed run — no race window between a
    // separate pre-check and this write.
    const runRes = await client.query(`
      INSERT INTO payroll_runs (school_id, month, year, status, processed_by)
      VALUES ($1,$2,$3,'draft',$4)
      ON CONFLICT (school_id, month, year) DO UPDATE
        SET status='draft', processed_by=EXCLUDED.processed_by
        WHERE payroll_runs.status <> 'processed'
      RETURNING *
    `, [req.user.school_id, month, year, req.user.id]);

    if (!runRes.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A processed payroll run already exists for this period. Reverse the approved run before regenerating.' });
    }

    const run = runRes.rows[0];
    const config = await getStatutoryConfig(req.user.school_id, year);
    const configSnapshot = {
      ...config,
      taxYear: Number(year),
      capturedAt: new Date().toISOString(),
    };
    await client.query(
      'UPDATE payroll_runs SET statutory_config_snapshot=$1::jsonb WHERE id=$2 AND status=\'draft\'',
      [JSON.stringify(configSnapshot), run.id]
    );

    await client.query('DELETE FROM payroll_items WHERE payroll_run_id = $1', [run.id]);

    const staffRes = await client.query(`
      SELECT s.*,
             sc.id AS contract_id,
             COALESCE(sc.contract_type, 'PERMANENT') AS contract_type,
             COALESCE(ss.code, 'STANDARD_EMPLOYEE') AS salary_structure_code,
             COALESCE(sc.fee_basis, 'FLAT') AS fee_basis,
             COALESCE(sc.contract_fee_amount, 0)::NUMERIC AS contract_default_fee,
             COALESCE(sc.hourly_rate, 0)::NUMERIC AS contract_default_hourly_rate,
             COALESCE(sc.unit_label, 'unit') AS contract_unit_label,
             COALESCE(sc.unit_rate, 0)::NUMERIC AS contract_default_unit_rate,
             COALESCE(sc.paye_enabled, TRUE) AS contract_paye_enabled,
             COALESCE(sc.napsa_enabled, TRUE) AS contract_napsa_enabled,
             COALESCE(sc.nhima_enabled, TRUE) AS contract_nhima_enabled,
             COALESCE(sc.wht_rate, 0)::NUMERIC AS contract_wht_rate,
             COALESCE(sc.wht_category, 'NONE') AS contract_wht_category,
             COALESCE(sc.tax_residency, 'RESIDENT') AS contract_tax_residency,
             COALESCE(sc.wht_exemption_reference, '') AS wht_exemption_reference,
             COALESCE(sc.wht_exemption_valid_until::TEXT, '') AS wht_exemption_valid_until,
             COALESCE(sc.independent_contractor_verified, FALSE) AS independent_contractor_verified,
             COALESCE(sc.classification_reason, '') AS classification_reason,
             sc.effective_from AS contract_effective_from,
             sc.effective_to AS contract_effective_to
      FROM staff s
      LEFT JOIN LATERAL (
        SELECT *
        FROM staff_contracts sc
        WHERE sc.staff_id=s.id AND sc.school_id=s.school_id
          AND sc.effective_from <= (make_date($2,$3,1) + INTERVAL '1 month - 1 day')::date
          AND (sc.effective_to IS NULL OR sc.effective_to >= make_date($2,$3,1))
        ORDER BY sc.effective_from DESC LIMIT 1
      ) sc ON true
      LEFT JOIN salary_structures ss ON ss.id=sc.salary_structure_id
      WHERE s.school_id=$1
        AND (s.employment_date IS NULL OR s.employment_date <= (make_date($2,$3,1) + INTERVAL '1 month - 1 day')::date)
        AND (s.last_working_date IS NULL OR s.last_working_date >= make_date($2,$3,1))
        AND (s.contract_end_date IS NULL OR s.contract_end_date >= make_date($2,$3,1))
        AND (s.is_active=true OR s.last_working_date IS NOT NULL)
      ORDER BY s.last_name, s.first_name
    `, [req.user.school_id, Number(year), Number(month)]);

    // Fetch employee-level statutory settings in one query. Missing rows retain
    // the historic behaviour: both employee deductions remain enabled.
    const staffIds = staffRes.rows.map((staff) => staff.id);
    const overrideRows = staffIds.length
      ? await client.query(
          'SELECT staff_id, napsa_enabled, nhima_enabled FROM staff_statutory_overrides WHERE staff_id = ANY($1)',
          [staffIds]
        )
      : { rows: [] };
    const overridesByStaff = new Map(
      overrideRows.rows.map((row) => [row.staff_id, row])
    );

    const variableRes = staffIds.length
      ? await client.query(`
          SELECT s.id AS staff_id,
                 COALESCE(v.bonus,0) AS bonus,
                 COALESCE(v.overtime,0) AS overtime,
                 COALESCE(v.commission,0) AS commission,
                 COALESCE(v.leave_pay,0) AS leave_pay,
                 COALESCE(v.fees,0) AS fees,
                 COALESCE(v.other_taxable_emoluments,0) AS other_taxable_emoluments,
                 COALESCE(v.gratuity,0) AS gratuity,
                 COALESCE(v.gratuity_accrual,0) AS gratuity_accrual,
                 COALESCE(NULLIF(v.contract_fee_amount,0), sc.contract_fee_amount, 0) AS contract_fee_amount,
                 COALESCE(v.contract_hours,0) AS contract_hours,
                 COALESCE(NULLIF(v.contract_hourly_rate,0), sc.hourly_rate, 0) AS contract_hourly_rate,
                 COALESCE(v.contract_units,0) AS contract_units,
                 COALESCE(NULLIF(v.contract_unit_rate,0), sc.unit_rate, 0) AS contract_unit_rate,
                 COALESCE(v.contract_reimbursements,0) AS contract_reimbursements,
                 COALESCE(NULLIF(v.stipend_amount,0), sc.contract_fee_amount, 0) AS stipend_amount,
                 v.wht_tax_point_date,
                 COALESCE(d.amount,0) AS custom_deduction
          FROM staff s
          LEFT JOIN payroll_variable_earnings v
            ON v.school_id=s.school_id AND v.staff_id=s.id AND v.month=$3 AND v.year=$4
          LEFT JOIN payroll_custom_deductions d
            ON d.school_id=s.school_id AND d.staff_id=s.id AND d.month=$3 AND d.year=$4
          LEFT JOIN LATERAL (
            SELECT *
            FROM staff_contracts sc
            WHERE sc.staff_id=s.id AND sc.school_id=s.school_id
              AND sc.effective_from <= (make_date($4,$3,1) + INTERVAL '1 month - 1 day')::date
              AND (sc.effective_to IS NULL OR sc.effective_to >= make_date($4,$3,1))
            ORDER BY sc.effective_from DESC LIMIT 1
          ) sc ON true
          WHERE s.school_id=$1 AND s.id=ANY($2::uuid[])
            AND (s.employment_date IS NULL OR s.employment_date <= (make_date($4,$3,1) + INTERVAL '1 month - 1 day')::date)
            AND (s.last_working_date IS NULL OR s.last_working_date >= make_date($4,$3,1))
            AND (s.contract_end_date IS NULL OR s.contract_end_date >= make_date($4,$3,1))
            AND (s.is_active=true OR s.last_working_date IS NOT NULL)
        `, [req.user.school_id, staffIds, month, year])
      : { rows: [] };
    const variableByStaff = new Map(
      variableRes.rows.map((row) => [row.staff_id, row])
    );

    const items = [];
    for (const staff of staffRes.rows) {
      const employmentProration = calculateStaffPayrollProration(staff, Number(year), Number(month));
      if (!employmentProration.eligible) {
        throw new Error(`Staff member ${staff.first_name} ${staff.last_name} has no eligible employment days in this payroll period.`);
      }
      const employmentProrationApplied = !['CONTRACTOR'].includes(String(staff.contract_type || 'PERMANENT').toUpperCase());
      const employmentProrationFactor = employmentProrationApplied ? employmentProration.factor : 1;
      const employmentEndCandidates = [staff.last_working_date, staff.contract_end_date, staff.contract_effective_to]
        .filter(Boolean).map(value => String(value).slice(0,10)).sort();
      const employmentFinalEndDate = employmentEndCandidates[0] || null;
      const employmentFinalPeriod = Boolean(
        employmentFinalEndDate &&
        employmentFinalEndDate >= employmentProration.periodStart &&
        employmentFinalEndDate <= employmentProration.periodEnd
      );
      const contractType = String(staff.contract_type || 'PERMANENT').toUpperCase();
      const salaryStructureCode = staff.salary_structure_code || 'STANDARD_EMPLOYEE';
      const variable = variableByStaff.get(staff.id) || {};
      const customDeduction = parseFloat(variable.custom_deduction || 0);
      const contractFee = staff.fee_basis === 'HOURLY'
        ? Number(variable.contract_hours || 0) * Number(variable.contract_hourly_rate || staff.contract_default_hourly_rate || 0)
        : staff.fee_basis === 'UNIT'
          ? Number(variable.contract_units || 0) * Number(variable.contract_unit_rate || staff.contract_default_unit_rate || 0)
          : Number(variable.contract_fee_amount || staff.contract_default_fee || 0);
      const contractHours = Number(variable.contract_hours || 0);
      const contractHourlyRate = Number(variable.contract_hourly_rate || staff.contract_default_hourly_rate || 0);
      const contractUnits = Number(variable.contract_units || 0);
      const contractUnitRate = Number(variable.contract_unit_rate || staff.contract_default_unit_rate || 0);
      const contractUnitLabel = String(staff.contract_unit_label || 'unit');
      const contractReimbursements = Number(variable.contract_reimbursements || 0);
      const stipendAmount = Number(variable.stipend_amount || staff.contract_default_fee || 0);

      let basic = 0;
      let housing = 0;
      let transp = 0;
      let resp = 0;
      let lunch = 0;
      let busCare = 0;
      let gratuity = 0;
      let gratuityAccrual = Number((Number(variable.gratuity_accrual || 0) * employmentProrationFactor).toFixed(2));
      let allowances = 0;
      let bonus = 0;
      let overtime = 0;
      let commission = 0;
      let leavePay = 0;
      let fees = 0;
      let otherTaxable = 0;
      let variableEarningsTotal = 0;
      let gross = 0;
      let contractorFeeForWht = 0;
      const customEarnings = {
        bonus: parseFloat(variable.bonus || 0),
        overtime: parseFloat(variable.overtime || 0),
        commission: parseFloat(variable.commission || 0),
        leave_pay: parseFloat(variable.leave_pay || 0),
        fees: parseFloat(variable.fees || 0),
        other_taxable_emoluments: parseFloat(variable.other_taxable_emoluments || 0),
        gratuity: parseFloat(variable.gratuity || 0),
      };

      if (contractType === 'CONTRACTOR') {
        contractorFeeForWht = contractFee;
        gross = Number((contractFee + contractReimbursements).toFixed(2));
        allowances = gross;
      } else if (contractType === 'STIPEND') {
        gross = Number((stipendAmount * employmentProrationFactor).toFixed(2));
        allowances = gross;
      } else {
        basic = Number((parseFloat(staff.basic_salary || 0) * employmentProrationFactor).toFixed(2));
        housing = Number((parseFloat(staff.housing_allowance || 0) * employmentProrationFactor).toFixed(2));
        transp = Number((parseFloat(staff.transport_allowance || 0) * employmentProrationFactor).toFixed(2));
        resp = Number((parseFloat(staff.responsibility_allowance || 0) * employmentProrationFactor).toFixed(2));
        lunch = Number((parseFloat(staff.lunch_allowance || 0) * employmentProrationFactor).toFixed(2));
        busCare = Number((parseFloat(staff.children_bus_care_allowance || 0) * employmentProrationFactor).toFixed(2));
        gratuity = customEarnings.gratuity;
        bonus = customEarnings.bonus;
        overtime = customEarnings.overtime;
        commission = customEarnings.commission;
        leavePay = customEarnings.leave_pay;
        fees = customEarnings.fees;
        otherTaxable = customEarnings.other_taxable_emoluments;
        allowances = housing + transp + resp + lunch + busCare;
        variableEarningsTotal = Number((bonus + overtime + commission + leavePay + fees + otherTaxable + gratuity).toFixed(2));
        gross = calculateChargeableGross({
          basic_salary: basic,
          housing_allowance: housing,
          transport_allowance: transp,
          responsibility_allowance: resp,
          lunch_allowance: lunch,
          children_bus_care_allowance: busCare,
          gratuity,
          bonus, overtime, commission, leave_pay: leavePay, fees,
          other_taxable_emoluments: otherTaxable,
        });
      }

      // Employee loans are not carried into a genuine independent-contractor
      // payment voucher. Existing staff loan deductions remain on employee payroll.
      let loanDeduction = 0;
      if (!['CONTRACTOR', 'STIPEND'].includes(contractType)) {
        const loansRes = await client.query(`
          SELECT installment_amount, outstanding_balance
          FROM staff_loans
          WHERE staff_id=$1 AND school_id=$2 AND status='active'
            AND (repayment_start_year IS NULL
                 OR repayment_start_year < $3
                 OR (repayment_start_year=$3 AND repayment_start_month<=$4))
          ORDER BY created_at ASC
        `, [staff.id, req.user.school_id, year, month]);
        for (const loan of loansRes.rows) {
          loanDeduction += Math.min(
            parseFloat(loan.installment_amount),
            parseFloat(loan.outstanding_balance)
          );
        }
      }

      const payeEnabled = staff.contract_paye_enabled !== false;
      // The employee-level override is independent of the dated contract row
      // selected for the first day of this payroll period. A contribution is
      // enabled only when BOTH the period's contract and the employee-level
      // statutory setting allow it. This prevents a later-dated contract
      // version from silently overriding an employee's recorded exemption
      // for an earlier payroll period.
      const employeeStatutoryOverride = overridesByStaff.get(staff.id);
      const napsaEnabled = staff.contract_napsa_enabled !== false
        && employeeStatutoryOverride?.napsa_enabled !== false;
      const nhimaEnabled = staff.contract_nhima_enabled !== false
        && employeeStatutoryOverride?.nhima_enabled !== false;
      const whtRate = Number(staff.contract_wht_rate || 0);
      const contractSnapshot = {
        contractId: staff.contract_id,
        contractType,
        salaryStructureCode,
        effectiveFrom: staff.contract_effective_from,
        effectiveTo: staff.contract_effective_to,
        feeBasis: staff.fee_basis || 'FLAT',
        unitLabel: contractUnitLabel,
        unitRate: contractUnitRate,
        payeEnabled,
        napsaEnabled,
        nhimaEnabled,
        whtRate,
        whtCategory: staff.contract_wht_category || 'NONE',
        taxResidency: staff.contract_tax_residency || 'RESIDENT',
        whtExemptionReference: staff.wht_exemption_reference || null,
        whtExemptionValidUntil: staff.wht_exemption_valid_until || null,
        independentContractorVerified: staff.independent_contractor_verified === true,
        classificationReason: staff.classification_reason || '',
      };
      const calc = computePayrollItem(gross, config, {
        basicSalary: basic,
        taxableAllowances: Number((gross - basic).toFixed(2)),
        loanDeduction,
        otherDeductions: customDeduction,
        contractType,
        contractFeeAmount: contractType === 'CONTRACTOR' ? contractorFeeForWht : gross,
        payeEnabled,
        napsaEnabled,
        nhimaEnabled,
        whtRate,
        employerGratuityAccrual: gratuityAccrual,
      });

      const itemRes = await client.query(`
        INSERT INTO payroll_items
          (payroll_run_id, staff_id, basic_salary, allowances,
           housing_allowance, transport_allowance, responsibility_allowance,
           bonus, overtime, commission, leave_pay, fees, other_taxable_emoluments,
           variable_earnings_total, gross_salary,
           napsa_employee, napsa_employer, nhima_employee, nhima_employer,
           paye_tax, net_salary, loan_deduction, other_deductions, insufficient_pay,
           employer_sdl, total_employee_deductions, total_employer_statutory, total_cost_to_company,
           contract_type, salary_structure_code, contract_fee_amount, contract_hours,
           contract_hourly_rate, contract_reimbursements, stipend_amount,
           paye_enabled, napsa_enabled, nhima_enabled, wht_rate, withholding_tax, wht_tax_point_date, contract_snapshot,
           lunch_allowance, children_bus_care_allowance, gratuity, gratuity_accrual,
           contract_units, contract_unit_rate, contract_unit_label,
           employment_paid_days, employment_period_days, employment_proration_factor, employment_proration_applied,
           employment_period_start_date, employment_period_end_date, employment_final_period)
        VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,
          $29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$40,$41,$42::jsonb,
          $43,$44,$45,$46,$47,$48,$49,$50,$51,$52,$53,$54,$55,$56
        )
        RETURNING *
      `, [
        run.id, staff.id, basic, allowances,
        housing, transp, resp,
        bonus, overtime, commission, leavePay, fees, otherTaxable, variableEarningsTotal,
        gross,
        calc.napsa_employee, calc.napsa_employer,
        calc.nhima_employee, calc.nhima_employer,
        calc.paye_tax, calc.net_salary,
        calc.loan_deduction, calc.other_deductions, calc.insufficient_pay,
        calc.employer_sdl, calc.total_employee_deductions,
        calc.total_employer_statutory, calc.total_cost_to_company,
        contractType, salaryStructureCode, contractorFeeForWht, contractHours,
        contractHourlyRate, contractReimbursements, stipendAmount,
        payeEnabled, napsaEnabled, nhimaEnabled, whtRate, calc.withholding_tax,
        variable.wht_tax_point_date || null,
        JSON.stringify(contractSnapshot),
        lunch, busCare, gratuity, gratuityAccrual,
        contractUnits, contractUnitRate, contractUnitLabel,
        employmentProration.paidDays, employmentProration.periodDays,
        employmentProration.factor, employmentProrationApplied,
        employmentProration.eligibleStartDate, employmentProration.eligibleEndDate, employmentFinalPeriod,
      ]);
      items.push(itemRes.rows[0]);
    }

    await client.query('COMMIT');
    const summary = {
      staff_count:        items.length,
      total_gross:        items.reduce((s,i)=>s+parseFloat(i.gross_salary),0).toFixed(2),
      total_variable_earnings: items.reduce((s,i)=>s+parseFloat(i.variable_earnings_total||0),0).toFixed(2),
      total_napsa:        items.reduce((s,i)=>s+parseFloat(i.napsa_employee||0),0).toFixed(2),
      total_nhima:        items.reduce((s,i)=>s+parseFloat(i.nhima_employee||0),0).toFixed(2),
      total_paye:         items.reduce((s,i)=>s+parseFloat(i.paye_tax),0).toFixed(2),
      total_loans:        items.reduce((s,i)=>s+parseFloat(i.loan_deduction||0),0).toFixed(2),
      total_other_deductions: items.reduce((s,i)=>s+parseFloat(i.other_deductions||0),0).toFixed(2),
      total_withholding_tax: items.reduce((s,i)=>s+parseFloat(i.withholding_tax||0),0).toFixed(2),
      total_gratuity_accrual: items.reduce((s,i)=>s+parseFloat(i.gratuity_accrual||0),0).toFixed(2),
      contractor_count: items.filter(i=>i.contract_type === 'CONTRACTOR').length,
      stipend_count: items.filter(i=>i.contract_type === 'STIPEND').length,
      total_employer_sdl: items.reduce((s,i)=>s+parseFloat(i.employer_sdl||0),0).toFixed(2),
      total_employer_statutory: items.reduce((s,i)=>s+parseFloat(i.total_employer_statutory||0),0).toFixed(2),
      total_cost_to_company: items.reduce((s,i)=>s+parseFloat(i.total_cost_to_company||0),0).toFixed(2),
      total_net:          items.reduce((s,i)=>s+parseFloat(i.net_salary),0).toFixed(2),
      insufficient_count: items.filter(i=>isTrueFlag(i.insufficient_pay)).length,
    };
    logAudit(req, {
      action: 'generate', entityType: 'payroll_run', entityId: run.id,
      entityLabel: `${month}/${year} — ${items.length} staff`,
      after: summary,
    });
    res.json({ run, items, summary });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ── Payslip PDF ───────────────────────────────────────────────────────────────

router.get('/items/:id/payslip.pdf', requirePermission('payroll.documents.download'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT pi.*, pr.month, pr.year, s.first_name, s.last_name, s.staff_number, s.position, s.department,
             s.bank_name, s.bank_account, s.bank_branch, s.bank_branch_code, s.bank_sort_code,
             s.payment_method, s.mobile_money_provider, s.mobile_money_provider_other, s.mobile_money_number,
             s.nrc_number, s.ssn_number, s.nhima_number, s.tpin, s.gratuity_opening_balance, s.employment_date,
             sc.name as school_name, sc.address as school_address,
             sc.phone as school_phone, sc.email as school_email, pr.status as run_status,
             pr.statutory_config_snapshot
      FROM payroll_items pi
      JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
      JOIN staff s ON s.id = pi.staff_id
      JOIN schools sc ON sc.id = pr.school_id
      WHERE pi.id = $1 AND pr.school_id = $2
    `, [req.params.id, req.user.school_id]);
    const p = result.rows[0];
    if (!p) return res.status(404).json({ error: 'Payslip not found' });

    const isDraftPayslip = p.run_status !== 'processed';
    const isPaymentVoucher = ['CONTRACTOR', 'STIPEND'].includes(String(p.contract_type || 'PERMANENT').toUpperCase());
    const isContractor = String(p.contract_type || '').toUpperCase() === 'CONTRACTOR';
    const documentLabel = isPaymentVoucher ? 'PAYMENT VOUCHER' : 'PAYSLIP';

    // Fetch loan repayments from ledger for processed runs
    let liveLoanRepayments = [];
    if (!isDraftPayslip) {
      const lrRes = await pool.query(`
        SELECT sl.purpose, sl.loan_type, sll.amount, sll.balance_before, sll.balance_after
        FROM staff_loan_ledger sll
        JOIN staff_loans sl ON sl.id = sll.loan_id
        WHERE sll.payroll_item_id=$1 AND sll.entry_type='repayment'
        ORDER BY sll.created_at ASC
      `, [p.id]);
      liveLoanRepayments = lrRes.rows;
    }

    // Year-to-date totals including NHIMA.
    // Explicit ::NUMERIC casts guard against columns that were accidentally
    // created as character varying before the correct migration was applied.
    const ytdRes = await pool.query(`
      SELECT COALESCE(SUM(pi.gross_salary::NUMERIC),0)     as gross,
             COALESCE(SUM(pi.napsa_employee::NUMERIC),0)   as napsa,
             COALESCE(SUM(pi.nhima_employee::NUMERIC),0)   as nhima,
             COALESCE(SUM(pi.paye_tax::NUMERIC),0)         as paye,
             COALESCE(SUM(pi.withholding_tax::NUMERIC),0) as withholding_tax,
             COALESCE(SUM(pi.contract_fee_amount::NUMERIC),0) as contract_fees,
             COALESCE(SUM(pi.contract_reimbursements::NUMERIC),0) as reimbursements,
             COALESCE(SUM(pi.stipend_amount::NUMERIC),0) as stipends,
             COALESCE(SUM(pi.net_salary::NUMERIC),0)       as net,
             MAX(pr.month) AS through_month
      FROM payroll_items pi JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
      WHERE pi.staff_id=$1 AND pr.year=$2 AND pr.month<=$3
        AND pr.status IN ('processed', 'paid')
    `, [p.staff_id, p.year, p.month]);
    const ytd = ytdRes.rows[0];

    const monthName = new Date(p.year, p.month - 1, 1).toLocaleString('en-US', { month: 'long' });
    const fmt = (n) => parseFloat(n || 0).toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const payslipNo = `${isPaymentVoucher ? 'PV' : 'PAY'}-${p.year}-${String(p.month).padStart(2,'0')}-${p.id.replace(/-/g,'').slice(-8).toUpperCase()}`;

    let psQrPng = null;
    let sn = {};
    if (!isDraftPayslip) {
      const { issuance: psIssuance, token: psToken } = await getOrCreateIssuance(pool, {
        schoolId: req.user.school_id,
        documentType: isPaymentVoucher ? 'payment_voucher' : 'payslip',
        sourceId: p.id,
        documentNumber: payslipNo,
        issuedBy: req.user.id,
        snapshot: {
          staff_number: p.staff_number, month: p.month, year: p.year,
          contract_type: p.contract_type,
          salary_structure_code: p.salary_structure_code,
          contract_fee_amount: p.contract_fee_amount,
          contract_reimbursements: p.contract_reimbursements,
          stipend_amount: p.stipend_amount,
          wht_rate: p.wht_rate,
          withholding_tax: p.withholding_tax,
          contract_snapshot: p.contract_snapshot,
          basic_salary: p.basic_salary,
          housing_allowance: p.housing_allowance,
          transport_allowance: p.transport_allowance,
          responsibility_allowance: p.responsibility_allowance,
          lunch_allowance: p.lunch_allowance,
          children_bus_care_allowance: p.children_bus_care_allowance,
          gratuity: p.gratuity,
          gratuity_accrual: p.gratuity_accrual,
          gratuity_opening_balance: p.gratuity_opening_balance,
          employment_paid_days: p.employment_paid_days,
          employment_period_days: p.employment_period_days,
          employment_proration_factor: p.employment_proration_factor,
          employment_proration_applied: p.employment_proration_applied,
          employment_proration_method: p.employment_proration_method,
          employment_period_start_date: p.employment_period_start_date,
          employment_period_end_date: p.employment_period_end_date,
          employment_final_period: p.employment_final_period,
          contract_units: p.contract_units,
          contract_unit_rate: p.contract_unit_rate,
          contract_unit_label: p.contract_unit_label,
          bonus: p.bonus,
          overtime: p.overtime,
          commission: p.commission,
          leave_pay: p.leave_pay,
          fees: p.fees,
          other_taxable_emoluments: p.other_taxable_emoluments,
          variable_earnings_total: p.variable_earnings_total,
          gross_salary: p.gross_salary,
          napsa_employee: p.napsa_employee,
          nhima_employee: p.nhima_employee,
          paye_tax: p.paye_tax,
          loan_deduction: p.loan_deduction,
          other_deductions: p.other_deductions,
          net_salary: p.net_salary,
          total_employee_deductions: p.total_employee_deductions,
          napsa_employer: p.napsa_employer,
          nhima_employer: p.nhima_employer,
          employer_sdl: p.employer_sdl,
          total_employer_statutory: p.total_employer_statutory,
          total_cost_to_company: p.total_cost_to_company,
          statutory_config_snapshot: p.statutory_config_snapshot,
          position: p.position,
          department: p.department,
          loan_repayments: liveLoanRepayments,
        },
      });
      sn = psIssuance.snapshot || {};
      const psVerifyUrl = `${(process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '')}/verify/${psToken}`;
      psQrPng = await QRCode.toBuffer(psVerifyUrl, { width: 120, margin: 1 });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${isPaymentVoucher ? 'payment-voucher' : 'payslip'}-${p.staff_number}-${monthName}-${p.year}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    registerFonts(doc);
    doc.pipe(res);

    const pageW    = doc.page.width;
    const marginX  = MARGIN;
    const contentW = pageW - marginX * 2;

    drawPageHeader(doc, {
      schoolName:    p.school_name,
      schoolAddress: p.school_address,
      schoolContact: [p.school_phone, p.school_email].filter(Boolean).join('  |  '),
      docTitle: isDraftPayslip ? documentLabel : isPaymentVoucher ? 'PAYMENT VOUCHER / REMITTANCE ADVICE' : 'PAYSLIP',
      docRef:   payslipNo,
      isDraft:  isDraftPayslip,
    });

    // ── Employee meta ─────────────────────────────────────────
    {
      const metaY    = doc.y;
      const metaR    = Math.round(pageW * 0.537);
      const metaLW   = metaR - marginX - 10;
      const metaRW   = pageW - marginX - metaR - 4;
      const rowPitch = 46;
      drawLabelValue(doc, isPaymentVoucher ? 'Payee / Supplier' : 'Employee Name', `${p.first_name} ${p.last_name}`, marginX, metaY, metaLW);
      drawLabelValue(doc, 'Payment Period', `${monthName} ${p.year}`, metaR, metaY, metaRW);
      drawLabelValue(doc, isPaymentVoucher ? 'Payee Reference' : 'Staff Number', p.staff_number || '—', marginX, metaY + rowPitch, metaLW);
      drawLabelValue(doc, isPaymentVoucher ? 'Contract Type' : 'Department', isPaymentVoucher ? p.contract_type : (sn.department ?? p.department ?? '—'), metaR, metaY + rowPitch, metaRW);
      drawLabelValue(doc, isPaymentVoucher ? 'Payment Description' : 'Position', isPaymentVoucher ? p.salary_structure_code : (sn.position ?? p.position ?? '—'), marginX, metaY + rowPitch*2, metaLW);
      drawLabelValue(doc, 'Payment Method', p.bank_name ? 'Bank Transfer' : '—',      metaR,   metaY + rowPitch*2, metaRW);
      if (Number(sn.employment_period_days ?? p.employment_period_days) > 0) {
        const paidDays = Number(sn.employment_paid_days ?? p.employment_paid_days ?? 0);
        const periodDays = Number(sn.employment_period_days ?? p.employment_period_days ?? 0);
        const isApplied = (sn.employment_proration_applied ?? p.employment_proration_applied) !== false;
        drawLabelValue(
          doc,
          'Eligible employment days',
          `${paidDays} of ${periodDays} calendar days${isApplied ? ' · prorated' : ' · contractor fee not prorated'}`,
          marginX,
          metaY + rowPitch*3,
          contentW
        );
        doc.y = metaY + rowPitch * 4 + 8;
      } else {
        doc.y = metaY + rowPitch * 3 + 8;
      }
    }

    drawKeyFigureBox(doc, {
      label:  isPaymentVoucher ? 'Net Payable' : 'Net Pay',
      amount: sn.net_salary ?? p.net_salary,
      note:   isDraftPayslip ? 'Not yet approved — subject to change' : undefined,
    });

    // ── Earnings | Deductions ─────────────────────────────────
    {
      const halfW   = (contentW - 16) / 2;
      const leftX   = marginX;
      const rightX  = marginX + halfW + 16;
      const colTopY = doc.y;

      const housing        = parseFloat(sn.housing_allowance        ?? p.housing_allowance        ?? 0);
      const transport      = parseFloat(sn.transport_allowance      ?? p.transport_allowance      ?? 0);
      const responsibility = parseFloat(sn.responsibility_allowance ?? p.responsibility_allowance ?? 0);
      const lunch = parseFloat(sn.lunch_allowance ?? p.lunch_allowance ?? 0);
      const busCare = parseFloat(sn.children_bus_care_allowance ?? p.children_bus_care_allowance ?? 0);
      const gratuity = parseFloat(sn.gratuity ?? p.gratuity ?? 0);
      const contractUnits = parseFloat(sn.contract_units ?? p.contract_units ?? 0);
      const contractUnitRate = parseFloat(sn.contract_unit_rate ?? p.contract_unit_rate ?? 0);
      const contractUnitLabel = sn.contract_unit_label ?? p.contract_unit_label ?? 'session';
      const basicSalary    = sn.basic_salary ?? p.basic_salary;
      const contractFee = parseFloat(sn.contract_fee_amount ?? p.contract_fee_amount ?? 0);
      const reimbursements = parseFloat(sn.contract_reimbursements ?? p.contract_reimbursements ?? 0);
      const stipendAmount = parseFloat(sn.stipend_amount ?? p.stipend_amount ?? 0);
      const earningsItems = isPaymentVoucher
        ? isContractor
          ? [
              ...(String(sn.contract_snapshot?.feeBasis || p.contract_snapshot?.feeBasis || '').toUpperCase() === 'UNIT'
                ? [{ label: `${contractUnits} ${contractUnitLabel} × ${fmt(contractUnitRate)}`, value: fmt(contractFee) }]
                : [{ label: 'Contract service fee', value: fmt(contractFee) }]),
              ...(reimbursements > 0 ? [{ label: 'Agreed reimbursements', value: fmt(reimbursements) }] : []),
            ]
          : [{ label: 'Stipend amount', value: fmt(stipendAmount) }]
        : [{ label: 'Basic salary', value: fmt(basicSalary) }];
      if (!isPaymentVoucher) {
        if (housing > 0) earningsItems.push({ label: 'Housing allowance', value: fmt(housing) });
        if (transport > 0) earningsItems.push({ label: 'Transport allowance', value: fmt(transport) });
        if (responsibility > 0) earningsItems.push({ label: 'Responsibility allow.', value: fmt(responsibility) });
        if (lunch > 0) earningsItems.push({ label: 'Lunch allowance', value: fmt(lunch) });
        if (busCare > 0) earningsItems.push({ label: 'Children on bus care', value: fmt(busCare) });
        if (gratuity > 0) earningsItems.push({ label: 'Gratuity paid', value: fmt(gratuity) });
        const variableEarningLines = [
          ['Bonus', sn.bonus ?? p.bonus],
          ['Overtime', sn.overtime ?? p.overtime],
          ['Commission', sn.commission ?? p.commission],
          ['Leave pay', sn.leave_pay ?? p.leave_pay],
          ['Fees', sn.fees ?? p.fees],
          ['Other taxable emoluments', sn.other_taxable_emoluments ?? p.other_taxable_emoluments],
        ];
        variableEarningLines.forEach(([label, amount]) => {
          if (parseFloat(amount || 0) > 0) earningsItems.push({ label, value: fmt(amount) });
        });
      }

      const napsaEmployee      = sn.napsa_employee    ?? p.napsa_employee;
      const payeTax            = sn.paye_tax          ?? p.paye_tax;
      const nhimaEmployee      = parseFloat(sn.nhima_employee   ?? p.nhima_employee   ?? 0);
      const whtAmount          = parseFloat(sn.withholding_tax ?? p.withholding_tax ?? 0);
      const whtRate            = parseFloat(sn.wht_rate ?? p.wht_rate ?? 0);
      const loanDeductionAmt   = parseFloat(sn.loan_deduction   ?? p.loan_deduction   ?? 0);
      const otherDeductionsAmt = parseFloat(sn.other_deductions ?? p.other_deductions ?? 0);
      const loanRepayments     = sn.loan_repayments ?? liveLoanRepayments;

      const totalDed = parseFloat(sn.total_employee_deductions ?? p.total_employee_deductions ?? (
        parseFloat(napsaEmployee||0) + nhimaEmployee + parseFloat(payeTax||0) +
        whtAmount + loanDeductionAmt + otherDeductionsAmt
      ));

      const deductionItems = isPaymentVoucher ? [] : [{ label: 'NAPSA - employee', value: fmt(napsaEmployee) }];
      if (!isPaymentVoucher && nhimaEmployee > 0) deductionItems.push({ label: 'NHIMA - employee', value: fmt(nhimaEmployee) });
      if (!isPaymentVoucher) deductionItems.push({ label: 'PAYE', value: fmt(payeTax) });
      if (whtAmount > 0) deductionItems.push({ label: `Withholding tax (${(whtRate * 100).toFixed(1)}%)`, value: fmt(whtAmount) });
      if (loanDeductionAmt > 0) {
        if (!isDraftPayslip && loanRepayments && loanRepayments.length > 0) {
          loanRepayments.forEach(lr => {
            const lbl = lr.purpose || (lr.loan_type === 'salary_advance' ? 'Salary advance' : 'Loan repayment');
            deductionItems.push({ label: lbl, value: fmt(lr.amount) });
          });
        } else {
          deductionItems.push({ label: 'Loan deductions', value: fmt(loanDeductionAmt) });
        }
      }
      if (otherDeductionsAmt > 0) deductionItems.push({ label: 'Other deductions', value: fmt(otherDeductionsAmt) });

      const maxItems  = Math.max(earningsItems.length, deductionItems.length);
      const totalRowY = colTopY + 18 + maxItems * 22;

      const drawCol = (x, w, heading, colItems, totalLabel, totalValue) => {
        let y = colTopY;
        doc.font(FONT_BOLD).fontSize(8.5).fillColor(BRAND.blue)
          .text(heading, x, y, { lineBreak: false });
        y += 18;
        colItems.forEach(item => {
          doc.font(FONT_REG).fontSize(9.5).fillColor(BRAND.slate)
            .text(item.label, x, y, { width: w*0.62, lineBreak: false, characterSpacing: 0 });
          doc.font(FONT_REG).fontSize(9.5).fillColor(BRAND.navy)
            .text(item.value, x+w*0.62, y, { width: w*0.38, align: 'right', lineBreak: false, characterSpacing: 0 });
          y += 22;
        });
        doc.moveTo(x, totalRowY).lineTo(x+w, totalRowY).lineWidth(0.4).strokeColor(BRAND.border).stroke();
        const tY = totalRowY + 6;
        doc.font(FONT_BOLD).fontSize(9.5).fillColor(BRAND.navy)
          .text(totalLabel, x, tY, { width: w*0.62, lineBreak: false, characterSpacing: 0 });
        doc.font(FONT_BOLD).fontSize(9.5).fillColor(BRAND.navy)
          .text(totalValue, x+w*0.62, tY, { width: w*0.38, align: 'right', lineBreak: false, characterSpacing: 0 });
        return tY + 22;
      };

      const savedY = doc.y;
      const afterL = drawCol(leftX,  halfW, 'EARNINGS',   earningsItems,  'Gross pay',        fmt(sn.gross_salary ?? p.gross_salary));
      doc.y = savedY;
      const afterR = drawCol(rightX, halfW, 'DEDUCTIONS', deductionItems, 'Total deductions', fmt(totalDed));
      doc.y = Math.max(afterL, afterR) + 12;
      if (isContractor && whtAmount > 0 && p.wht_tax_point_date) {
        const taxPointDate = asIsoDateOnly(p.wht_tax_point_date);
        const taxPoint = new Date(`${taxPointDate}T00:00:00.000Z`);
        const remittanceDue = Number.isNaN(taxPoint.getTime())
          ? ''
          : new Date(Date.UTC(taxPoint.getUTCFullYear(), taxPoint.getUTCMonth() + 1, 14)).toISOString().slice(0, 10);
        doc.font(FONT_REG).fontSize(8).fillColor(BRAND.muted)
          .text(`WHT tax point: ${taxPointDate}  ·  Remittance due by: ${remittanceDue || 'See WHT schedule'}`, marginX, doc.y, { width: contentW });
        doc.y += 16;
      }
    }

    // Employer statutory contributions and CTC are retained in the admin Payroll Register,
    // but intentionally omitted from employee-facing payslips (Option B).

    doc.moveTo(marginX, doc.y).lineTo(pageW - marginX, doc.y)
      .lineWidth(0.5).strokeColor(BRAND.border).stroke();
    doc.y += 14;

    // ── Loan summary block — processed runs only ──────────────
    {
      const loanRepayments   = sn.loan_repayments ?? liveLoanRepayments;
      const loanDeductionAmt = parseFloat(sn.loan_deduction ?? p.loan_deduction ?? 0);
      if (!isPaymentVoucher && !isDraftPayslip && loanDeductionAmt > 0 && loanRepayments && loanRepayments.length > 0) {
        doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.blue)
          .text('LOAN DEDUCTION SUMMARY', marginX, doc.y, { lineBreak: false });
        doc.y += 14;

        const lsLblX  = marginX;
        const lsBalBX = marginX + contentW * 0.38;
        const lsRepX  = marginX + contentW * 0.62;
        const lsBalAX = marginX + contentW * 0.78;
        const lsColW  = contentW * 0.22;

        doc.font(FONT_REG).fontSize(7).fillColor(BRAND.muted);
        doc.text('LOAN / PURPOSE',   lsLblX,  doc.y, { width: contentW * 0.37, lineBreak: false });
        doc.text('BALANCE BEFORE',  lsBalBX, doc.y, { width: lsColW, align: 'right', lineBreak: false });
        doc.text('REPAYMENT',       lsRepX,  doc.y, { width: contentW * 0.15, align: 'right', lineBreak: false });
        doc.text('CLOSING BALANCE', lsBalAX, doc.y, { width: contentW * 0.22, align: 'right', lineBreak: false });
        doc.y += 13;

        const fmt2 = (n) => `K ${parseFloat(n||0).toLocaleString('en-ZM',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
        loanRepayments.forEach(lr => {
          const lbl = lr.purpose || (lr.loan_type === 'salary_advance' ? 'Salary Advance' : 'Staff Loan');
          doc.font(FONT_REG).fontSize(9).fillColor(BRAND.navy);
          doc.text(lbl,                    lsLblX,  doc.y, { width: contentW * 0.37, lineBreak: false });
          doc.text(fmt2(lr.balance_before), lsBalBX, doc.y, { width: lsColW, align: 'right', lineBreak: false });
          doc.text(fmt2(lr.amount),         lsRepX,  doc.y, { width: contentW * 0.15, align: 'right', lineBreak: false });
          doc.text(fmt2(lr.balance_after),  lsBalAX, doc.y, { width: contentW * 0.22, align: 'right', lineBreak: false });
          doc.y += 16;
        });

        if (isTrueFlag(p.insufficient_pay)) {
          doc.font(FONT_REG).fontSize(8).fillColor(BRAND.amber)
            .text('Insufficient net pay to cover full loan installment — flagged for accounts review.',
                  marginX, doc.y, { width: contentW });
          doc.y += 14;
        }

        doc.moveTo(marginX, doc.y).lineTo(pageW - marginX, doc.y)
          .lineWidth(0.5).strokeColor(BRAND.border).stroke();
        doc.y += 14;
      }
    }

    // ── Payment details (masked on employee copy) ──────────────
    {
      const isMobileMoney = p.payment_method === 'MOBILE_MONEY';
      const destinationNumber = isMobileMoney ? p.mobile_money_number : p.bank_account;
      const destinationName = isMobileMoney
        ? ({
            AIRTEL_MONEY: 'Airtel Money',
            MTN_MOBILE_MONEY: 'MTN Mobile Money',
            ZAMTEL_KWACHA: 'Zamtel Kwacha',
            OTHER: p.mobile_money_provider_other || 'Other mobile money',
          }[p.mobile_money_provider] || 'Mobile Money')
        : (p.bank_name || 'Bank transfer');
      const maskedDestination = destinationNumber
        ? `****${String(destinationNumber).slice(-4)}`
        : '—';
      if (destinationNumber || (!isMobileMoney && p.bank_name)) {
        doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.blue)
          .text('PAYMENT DETAILS', marginX, doc.y, { lineBreak: false });
        doc.y += 14;
        const col2X = marginX + contentW / 2;
        doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.muted)
          .text('PAYMENT METHOD', marginX, doc.y, { lineBreak: false });
        doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.muted)
          .text(isMobileMoney ? 'WALLET' : 'ACCOUNT', col2X, doc.y, { lineBreak: false });
        doc.y += 12;
        doc.font(FONT_BOLD).fontSize(10.5).fillColor(BRAND.navy)
          .text(destinationName, marginX, doc.y, { lineBreak: false });
        doc.font(FONT_BOLD).fontSize(10.5).fillColor(BRAND.navy)
          .text(maskedDestination, col2X, doc.y, { lineBreak: false });
        doc.y += 22;
        doc.moveTo(marginX, doc.y).lineTo(pageW - marginX, doc.y)
          .lineWidth(0.5).strokeColor(BRAND.border).stroke();
        doc.y += 14;
      }
    }

    // Drafts must not inflate year-to-date figures. The query above includes
    // only processed/paid runs, so this caption reflects the latest approved period.
    {
      const ytdBlockHeight = 55;
      const footerReserve = 60;
      if (doc.y + ytdBlockHeight > doc.page.height - footerReserve) {
        doc.addPage();
        drawPageHeader(doc, {
          schoolName: p.school_name,
          schoolAddress: p.school_address,
          schoolContact: [p.school_phone, p.school_email].filter(Boolean).join('  |  '),
          docTitle: `${documentLabel} (CONTINUED)`,
          docRef: payslipNo,
          isDraft: isDraftPayslip,
        });
      }
      const ytdY = doc.y;
      const ytdThroughMonth = Number(ytd.through_month || 0);
      const ytdThroughLabel = ytdThroughMonth
        ? `THROUGH ${new Date(p.year, ytdThroughMonth - 1, 1).toLocaleString('en-US', { month: 'long' }).toUpperCase()} ${p.year}`
        : `NO APPROVED PAYROLL IN ${p.year}`;
      const ytdHeading = isPaymentVoucher
        ? 'PAYMENTS TO DATE'
        : isDraftPayslip
          ? 'APPROVED YEAR TO DATE'
          : 'YEAR TO DATE';
      const ytdColumns = isPaymentVoucher
        ? [
            ['CONTRACT FEES', ytd.contract_fees],
            ['REIMBURSEMENTS', ytd.reimbursements],
            ['WHT WITHHELD', ytd.withholding_tax],
            ['STIPENDS', ytd.stipends],
            ['NET PAID', ytd.net],
          ]
        : [
            ['GROSS PAY', ytd.gross], ['NAPSA', ytd.napsa], ['NHIMA', ytd.nhima],
            ['PAYE', ytd.paye], ['NET PAY', ytd.net],
          ];
      const ytdColW = contentW / ytdColumns.length;
      const ytdLblY = ytdY + 16;
      const ytdValY = ytdY + 29;
      doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.blue)
        .text(`${ytdHeading}  /  ${ytdThroughLabel}`,
          marginX, ytdY, { lineBreak: false });
      ytdColumns.forEach(([label], index) => {
        const x = marginX + ytdColW * index;
        doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.muted)
          .text(label, x, ytdLblY, { width: ytdColW - 8, lineBreak: false });
      });
      ytdColumns.forEach(([, value], index) => {
        const x = marginX + ytdColW * index;
        doc.font(FONT_BOLD).fontSize(10).fillColor(BRAND.navy)
          .text(`K ${parseFloat(value || 0).toLocaleString('en-ZM',{minimumFractionDigits:2,maximumFractionDigits:2})}`,
            x, ytdValY, { width: ytdColW - 8, lineBreak: false });
      });
      doc.y = ytdValY + 26;
    }

    if (!isDraftPayslip && psQrPng) drawVerificationBlock(doc, psQrPng);

    drawFooter(doc, {
      schoolName: p.school_name,
      docLabel:   isDraftPayslip ? `DRAFT ${documentLabel}` : isPaymentVoucher ? 'PAYMENT VOUCHER / REMITTANCE ADVICE' : 'CONFIDENTIAL PAYSLIP',
      tagLine:    `System-generated ${isPaymentVoucher ? 'payment voucher' : 'payslip'} · Generated ${fmtDate(new Date())}`,
    });

    doc.end();
  } catch (err) {
    if (err.code === 'ISSUANCE_NOT_ACTIVE') {
      return res.status(410).json({ error: `This document has been ${err.issuanceStatus} and cannot be downloaded.` });
    }
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── Approve run — atomically commits loan repayments ─────────────────────────

router.put('/:id/approve', requirePermission('payroll.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const periodRes = await client.query(
      'SELECT month, year FROM payroll_runs WHERE id=$1 AND school_id=$2',
      [req.params.id, req.user.school_id]
    );
    if (!periodRes.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Payroll run not found.' });
    }
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',
      [`payroll-period:${req.user.school_id}:${Number(periodRes.rows[0].year)}:${Number(periodRes.rows[0].month)}`]
    );

    const runRes = await client.query(`
      UPDATE payroll_runs SET status='processed', processed_by=$1, processed_at=NOW()
      WHERE id=$2 AND school_id=$3 AND status='draft'
      RETURNING *
    `, [req.user.id, req.params.id, req.user.school_id]);

    if (!runRes.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Run not found, not a draft, or wrong school' });
    }
    const run = runRes.rows[0];

    const itemCountRes = await client.query(
      'SELECT COUNT(*)::int AS item_count FROM payroll_items WHERE payroll_run_id=$1',
      [run.id]
    );
    if (itemCountRes.rows[0].item_count === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This draft has no calculated payroll items. Recalculate payroll before approval.' });
    }

    const itemsRes = await client.query(`
      SELECT id, staff_id, loan_deduction
      FROM payroll_items WHERE payroll_run_id=$1 AND COALESCE(loan_deduction::NUMERIC,0) > 0
    `, [run.id]);

    for (const item of itemsRes.rows) {
      let remaining = parseFloat(item.loan_deduction);

      const loansRes = await client.query(`
        SELECT id, installment_amount, outstanding_balance
        FROM staff_loans
        WHERE staff_id=$1 AND school_id=$2 AND status='active'
        ORDER BY created_at ASC
      `, [item.staff_id, req.user.school_id]);

      for (const loan of loansRes.rows) {
        if (remaining <= 0.005) break;

        const allocation = parseFloat(Math.min(
          parseFloat(loan.installment_amount),
          parseFloat(loan.outstanding_balance),
          remaining
        ).toFixed(2));

        if (allocation <= 0.005) continue;

        const balBefore = parseFloat(loan.outstanding_balance);
        const balAfter  = parseFloat((balBefore - allocation).toFixed(2));

        // ON CONFLICT DO NOTHING — idempotent: retries cannot double-deduct
        const ledgerRes = await client.query(`
          INSERT INTO staff_loan_ledger
            (loan_id, school_id, payroll_run_id, payroll_item_id,
             entry_type, amount, balance_before, balance_after, created_by)
          VALUES ($1,$2,$3,$4,'repayment',$5,$6,$7,$8)
          ON CONFLICT (payroll_item_id, loan_id) DO NOTHING
          RETURNING id
        `, [loan.id, req.user.school_id, run.id, item.id,
            allocation, balBefore, balAfter, req.user.id]);

        if (ledgerRes.rowCount > 0) {
          await client.query(`
            UPDATE staff_loans SET
              outstanding_balance = outstanding_balance - $1,
              total_repaid = total_repaid + $1,
              status = CASE WHEN outstanding_balance - $1 <= 0.005 THEN 'completed' ELSE status END,
              updated_at = NOW()
            WHERE id=$2
          `, [allocation, loan.id]);
        }

        remaining = parseFloat((remaining - allocation).toFixed(2));
      }
    }

    const paymentBatchRes = await client.query(`
      INSERT INTO payroll_payment_batches
        (school_id, payroll_run_id, status, currency, item_count, total_net_pay, approved_by, approved_at)
      SELECT $1, $2, 'APPROVED', 'ZMW', COUNT(*)::int,
             COALESCE(SUM(CASE WHEN net_salary::NUMERIC > 0 THEN net_salary::NUMERIC ELSE 0 END), 0),
             $3, NOW()
      FROM payroll_items
      WHERE payroll_run_id=$2
      ON CONFLICT (payroll_run_id) DO UPDATE SET
        status='APPROVED',
        item_count=EXCLUDED.item_count,
        total_net_pay=EXCLUDED.total_net_pay,
        approved_by=EXCLUDED.approved_by,
        approved_at=NOW(),
        paid_at=NULL
      RETURNING *
    `, [req.user.school_id, run.id, req.user.id]);
    const paymentBatch = paymentBatchRes.rows[0];

    // Freeze the recipient and net-pay information as at payroll approval.
    await client.query('DELETE FROM payroll_payment_batch_items WHERE batch_id=$1', [paymentBatch.id]);
    await client.query(`
      INSERT INTO payroll_payment_batch_items
        (batch_id, payroll_item_id, staff_id, payee_name, bank_name, bank_account, net_pay, status,
         bank_branch, bank_branch_code, bank_sort_code, payment_method,
         mobile_money_provider, mobile_money_provider_other, mobile_money_number)
      SELECT $1, pi.id, pi.staff_id,
             CONCAT_WS(' ', s.first_name, s.last_name),
             s.bank_name, s.bank_account, pi.net_salary, 'APPROVED',
             s.bank_branch, s.bank_branch_code, s.bank_sort_code, COALESCE(s.payment_method, 'BANK'),
             s.mobile_money_provider, s.mobile_money_provider_other, s.mobile_money_number
      FROM payroll_items pi
      JOIN staff s ON s.id=pi.staff_id
      WHERE pi.payroll_run_id=$2
    `, [paymentBatch.id, run.id]);

    await client.query('COMMIT');
    logAudit(req, {
      action: 'approve', entityType: 'payroll_run', entityId: run.id,
      entityLabel: `${run.month}/${run.year}`,
      after: run,
    });
    res.json({ ...run, payment_batch: paymentBatch });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ── Reverse approved run ──────────────────────────────────────────────────────

router.post('/:id/reverse', requirePermission('payroll.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const runRes = await client.query(`
      SELECT * FROM payroll_runs
      WHERE id=$1 AND school_id=$2 AND status='processed' FOR UPDATE
    `, [req.params.id, req.user.school_id]);
    const run = runRes.rows[0];
    if (!run) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Processed payroll run not found' });
    }

    const ledgerRes = await client.query(`
      SELECT sll.*, sl.outstanding_balance as current_balance
      FROM staff_loan_ledger sll
      JOIN staff_loans sl ON sl.id = sll.loan_id
      WHERE sll.payroll_run_id=$1 AND sll.entry_type='repayment'
      ORDER BY sll.created_at DESC
    `, [run.id]);

    for (const entry of ledgerRes.rows) {
      const currentBal  = parseFloat(entry.current_balance);
      const amount      = parseFloat(entry.amount);
      const reversalBal = parseFloat((currentBal + amount).toFixed(2));

      await client.query(`
        INSERT INTO staff_loan_ledger
          (loan_id, school_id, payroll_run_id, entry_type, amount,
           balance_before, balance_after, notes, created_by)
        VALUES ($1,$2,$3,'reversal',$4,$5,$6,$7,$8)
      `, [entry.loan_id, req.user.school_id, run.id,
          amount, currentBal, reversalBal,
          `Reversal of payroll ${run.month}/${run.year}`, req.user.id]);

      await client.query(`
        UPDATE staff_loans SET
          outstanding_balance = outstanding_balance + $1,
          total_repaid        = GREATEST(0, total_repaid - $1),
          status = CASE WHEN status='completed' THEN 'active' ELSE status END,
          updated_at = NOW()
        WHERE id=$2
      `, [amount, entry.loan_id]);
    }

    await client.query(`
      UPDATE payroll_runs
      SET status='draft', processed_by=NULL, processed_at=NULL
      WHERE id=$1
    `, [run.id]);

    await client.query(`
      UPDATE payroll_payment_batches
      SET status='REVERSED'
      WHERE payroll_run_id=$1 AND school_id=$2 AND status='APPROVED'
    `, [run.id, req.user.school_id]);

    await client.query('COMMIT');
    logAudit(req, {
      action: 'reverse', entityType: 'payroll_run', entityId: run.id,
      entityLabel: `${run.month}/${run.year} — ${ledgerRes.rows.length} loan entries reversed`,
    });
    res.json({ ok: true, reversed_entries: ledgerRes.rows.length, run_id: run.id });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ── Payroll Register PDF (landscape A4) ───────────────────────────────────────

// Register columns: key from item row, header label, width fraction, alignment
const REG_COLS = [
  { key: 'staff_number',            hdr: 'EMP NO',      w: 0.05,  align: 'left' },
  { key: 'contract_type',           hdr: 'TYPE',        w: 0.045, align: 'left' },
  { key: 'staff_name',              hdr: 'NAME',        w: 0.15,  align: 'left', bold: true },
  { key: 'basic_salary',            hdr: 'BASIC',       w: 0.06,  align: 'right' },
  { key: 'allowances',              hdr: 'ALLOW.',      w: 0.065, align: 'right' },
  { key: 'variable_earnings_total', hdr: 'VARIABLE',    w: 0.05,  align: 'right' },
  { key: 'gross_salary',            hdr: 'GROSS',       w: 0.065, align: 'right', bold: true },
  { key: 'napsa_employee',          hdr: 'NAPSA',       w: 0.048, align: 'right' },
  { key: 'nhima_employee',          hdr: 'NHIMA',       w: 0.045, align: 'right' },
  { key: 'paye_tax',                hdr: 'PAYE',        w: 0.05,  align: 'right' },
  { key: 'withholding_tax',        hdr: 'WHT',         w: 0.045, align: 'right' },
  { key: 'loan_deduction',          hdr: 'LOANS',       w: 0.048, align: 'right' },
  { key: 'other_deductions',       hdr: 'OTHER',       w: 0.048, align: 'right' },
  { key: '_total_ded',             hdr: 'TOTAL DED.',  w: 0.11,  align: 'right', bold: true },
  { key: 'net_salary',              hdr: 'NET PAY',     w: 0.121, align: 'right', bold: true },
];

const fmtAmt = (n) => {
  const v = parseFloat(n) || 0;
  return v === 0 ? '—' : v.toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

router.get('/:id/register.pdf', requirePermission('payroll.documents.download'), async (req, res) => {
  try {
    const runRes = await pool.query(`
      SELECT pr.*, sc.name as school_name, sc.address as school_address
      FROM payroll_runs pr JOIN schools sc ON sc.id=pr.school_id
      WHERE pr.id=$1 AND pr.school_id=$2
    `, [req.params.id, req.user.school_id]);
    const run = runRes.rows[0];
    if (!run) return res.status(404).json({ error: 'Payroll run not found' });

    const itemsRes = await pool.query(`
      SELECT pi.*, s.first_name || ' ' || s.last_name as staff_name,
             s.staff_number, s.position, s.department
      FROM payroll_items pi
      JOIN staff s ON s.id = pi.staff_id
      WHERE pi.payroll_run_id=$1
      ORDER BY s.last_name, s.first_name
    `, [run.id]);
    const items = itemsRes.rows;

    const isDraft   = run.status !== 'processed';
    const monthName = MONTH_NAMES[(run.month || 1) - 1];
    const title     = `PAYROLL REGISTER — ${monthName.toUpperCase()} ${run.year}`;
    const runRef    = `REG-${run.year}-${String(run.month).padStart(2,'0')}-${run.id.replace(/-/g,'').slice(-6).toUpperCase()}`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="payroll-register-${run.month}-${run.year}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, bufferPages: true });
    registerFonts(doc);
    doc.pipe(res);

    const MX = MARGIN;

    // Compact landscape page header (~45pt tall)
    const drawRegHeader = () => {
      const pw = doc.page.width;
      const cw = pw - MX * 2;
      doc.rect(0, 0, pw, 4).fill(BRAND.blue);
      try { doc.image(LOGO_PATH, MX, 10, { width: 85 }); } catch (_) {}
      doc.font(FONT_BOLD).fontSize(11).fillColor(BRAND.navy)
        .text(isDraft ? `DRAFT — ${title}` : title, MX, 10, { width: cw, align: 'right', lineBreak: false });
      doc.font(FONT_REG).fontSize(7).fillColor(BRAND.slate)
        .text(`Ref: ${runRef}  ·  ${isDraft ? 'DRAFT — NOT FOR PAYMENT' : 'APPROVED'}  ·  Generated ${fmtDate(new Date())}`,
              MX, 26, { width: cw, align: 'right', lineBreak: false });
      doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.navy)
        .text(run.school_name || '', MX + 95, 13, { lineBreak: false });
      if (run.school_address) {
        doc.font(FONT_REG).fontSize(6.5).fillColor(BRAND.slate)
          .text(run.school_address, MX + 95, 25, { lineBreak: false });
      }
      doc.moveTo(MX, 42).lineTo(pw - MX, 42).lineWidth(0.5).strokeColor(BRAND.border).stroke();
    };

    const drawColHdr = (atY) => {
      const pw  = doc.page.width;
      const cw  = pw - MX * 2;
      const HDR = 22;
      doc.rect(MX, atY, cw, HDR).fill(BRAND.bg);
      doc.moveTo(MX, atY).lineTo(pw-MX, atY).lineWidth(0.35).strokeColor(BRAND.border).stroke();
      doc.moveTo(MX, atY+HDR).lineTo(pw-MX, atY+HDR).lineWidth(0.35).strokeColor(BRAND.border).stroke();
      let x = MX;
      REG_COLS.forEach((col, index) => {
        const colPx = index === REG_COLS.length - 1
          ? (pw - MX) - x
          : Math.floor(cw * col.w);
        doc.font(FONT_BOLD).fontSize(6).fillColor(BRAND.slate)
          .text(col.hdr, x + 3, atY + 8, { width: colPx - 6, align: col.align, lineBreak: false });
        x += colPx;
      });
      return atY + HDR;
    };

    drawRegHeader();
    let y = drawColHdr(50);
    const ROW_H = 17;

    items.forEach((item, idx) => {
      if (y + ROW_H > doc.page.height - 55) {
        doc.addPage({ size: 'A4', layout: 'landscape', margin: 0 });
        drawRegHeader();
        y = drawColHdr(50);
      }

      const pw = doc.page.width;
      const cw = pw - MX * 2;
      const totalDed = ['napsa_employee','nhima_employee','paye_tax','withholding_tax','loan_deduction','other_deductions']
        .reduce((s,k) => s + parseFloat(item[k]||0), 0);
      const rowData  = { ...item, _total_ded: totalDed };

      doc.rect(MX, y, cw, ROW_H).fill(idx % 2 === 1 ? BRAND.bg : '#FFFFFF');
      doc.moveTo(MX, y+ROW_H).lineTo(pw-MX, y+ROW_H).lineWidth(0.2).strokeColor(BRAND.border).stroke();

      let x = MX;
      REG_COLS.forEach((col, colIndex) => {
        const colPx = colIndex === REG_COLS.length - 1
          ? (pw - MX) - x
          : Math.floor(cw * col.w);
        const raw = rowData[col.key];
        const val = (col.key === 'staff_number' || col.key === 'staff_name')
          ? String(raw ?? '')
          : fmtAmt(raw);
        const font = col.bold ? FONT_BOLD : FONT_REG;
        let fontSize = col.key === 'staff_name' ? 7.1 : 6.6;
        doc.font(font).fontSize(fontSize);
        while (doc.widthOfString(val) > colPx - 6 && fontSize > 5.4) {
          fontSize = Math.max(5.4, fontSize - 0.2);
          doc.font(font).fontSize(fontSize);
        }
        doc.fillColor(BRAND.navy)
          .text(val, x + 3, y + 5, { width: colPx - 6, align: col.align, lineBreak: false });
        x += colPx;
      });
      y += ROW_H;
    });

    // Totals row
    if (y + 24 > doc.page.height - 55) {
      doc.addPage({ size: 'A4', layout: 'landscape', margin: 0 });
      drawRegHeader();
      y = drawColHdr(50);
    }
    {
      const pw = doc.page.width;
      const cw = pw - MX * 2;
      const totals = {
        basic_salary:     items.reduce((s,i)=>s+parseFloat(i.basic_salary||0),0),
        allowances:       items.reduce((s,i)=>s+parseFloat(i.allowances||0),0),
        variable_earnings_total: items.reduce((s,i)=>s+parseFloat(i.variable_earnings_total||0),0),
        gross_salary:     items.reduce((s,i)=>s+parseFloat(i.gross_salary||0),0),
        napsa_employee:   items.reduce((s,i)=>s+parseFloat(i.napsa_employee||0),0),
        nhima_employee:   items.reduce((s,i)=>s+parseFloat(i.nhima_employee||0),0),
        paye_tax:         items.reduce((s,i)=>s+parseFloat(i.paye_tax||0),0),
        withholding_tax:  items.reduce((s,i)=>s+parseFloat(i.withholding_tax||0),0),
        loan_deduction:   items.reduce((s,i)=>s+parseFloat(i.loan_deduction||0),0),
        other_deductions: items.reduce((s,i)=>s+parseFloat(i.other_deductions||0),0),
        net_salary:       items.reduce((s,i)=>s+parseFloat(i.net_salary||0),0),
      };
      totals._total_ded = totals.napsa_employee + totals.nhima_employee + totals.paye_tax
                        + totals.withholding_tax + totals.loan_deduction + totals.other_deductions;

      doc.rect(MX, y, cw, 22).fill(BRAND.blue);
      let tx = MX;
      REG_COLS.forEach((col, colIndex) => {
        const colPx = colIndex === REG_COLS.length - 1
          ? (pw - MX) - tx
          : Math.floor(cw * col.w);
        const val = col.key === 'staff_number' ? `${items.length} payees`
                  : col.key === 'staff_name'   ? 'TOTALS'
                  : fmtAmt(totals[col.key]);
        let fontSize = 6.6;
        doc.font(FONT_BOLD).fontSize(fontSize);
        while (doc.widthOfString(String(val)) > colPx - 6 && fontSize > 5.2) {
          fontSize = Math.max(5.2, fontSize - 0.2);
          doc.font(FONT_BOLD).fontSize(fontSize);
        }
        doc.fillColor('#FFFFFF')
          .text(String(val), tx + 3, y + 7, { width: colPx - 6, align: col.align, lineBreak: false });
        tx += colPx;
      });
      y += 34;
      if (y + 32 > doc.page.height - 88) {
        doc.addPage({ size: 'A4', layout: 'landscape', margin: 0 });
        drawRegHeader();
        y = 58;
      }

      // Employer contributions note
      doc.font(FONT_BOLD).fontSize(7.5).fillColor(BRAND.navy)
        .text('EMPLOYER CONTRIBUTIONS (not deducted from employees):', MX, y, { lineBreak: false });
      y += 13;
      const emplNAPSA = items.reduce((s,i)=>s+parseFloat(i.napsa_employer||0),0);
      const emplNHIMA = items.reduce((s,i)=>s+parseFloat(i.nhima_employer||0),0);
      const emplSDL = items.reduce((s,i)=>s+parseFloat(i.employer_sdl||0),0);
      const emplStatutory = items.reduce((s,i)=>s+parseFloat(i.total_employer_statutory||0),0);
      const emplCTC = items.reduce((s,i)=>s+parseFloat(i.total_cost_to_company||0),0);
      doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.slate)
        .text(`NAPSA Employer: K ${fmtAmt(emplNAPSA)}   ·   NHIMA Employer: K ${fmtAmt(emplNHIMA)}   ·   SDL: K ${fmtAmt(emplSDL)}   ·   Employer Statutory: K ${fmtAmt(emplStatutory)}   ·   CTC: K ${fmtAmt(emplCTC)}`,
              MX, y, { lineBreak: false });
      y += 14;
    }

    // Signature block
    {
      const ph  = doc.page.height;
      const pw  = doc.page.width;
      const cw  = pw - MX * 2;
      const sigY = Math.max(y + 8, ph - 78);
      const sigW = (cw - 40) / 3;
      ['PREPARED BY', 'REVIEWED BY', 'APPROVED BY'].forEach((lbl, i) => {
        const sx = MX + i * (sigW + 20);
        doc.font(FONT_BOLD).fontSize(7).fillColor(BRAND.slate)
          .text(lbl, sx, sigY, { width: sigW, lineBreak: false });
        doc.moveTo(sx, sigY+22).lineTo(sx+sigW-4, sigY+22)
          .lineWidth(0.4).strokeColor(BRAND.border).stroke();
        doc.font(FONT_REG).fontSize(7).fillColor(BRAND.muted)
          .text('Name: ___________________________', sx, sigY+27, { lineBreak: false });
        doc.font(FONT_REG).fontSize(7).fillColor(BRAND.muted)
          .text('Date: ___________________________', sx, sigY+39, { lineBreak: false });
      });

      doc.font(FONT_REG).fontSize(6.5).fillColor(BRAND.muted)
        .text(`${run.school_name || ''}  ·  Monthly Payroll Register  ·  ${monthName} ${run.year}  ·  CONFIDENTIAL`,
              MX, ph - 20, { width: cw, align: 'center', lineBreak: false });
    }

    // Draft status remains visible in the document title and reference line.

    doc.flushPages();
    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── Payroll Register CSV ──────────────────────────────────────────────────────

router.get('/:id/register.csv', requirePermission('payroll.view'), async (req, res) => {
  try {
    const runRes = await pool.query(
      'SELECT * FROM payroll_runs WHERE id=$1 AND school_id=$2',
      [req.params.id, req.user.school_id]
    );
    const run = runRes.rows[0];
    if (!run) return res.status(404).json({ error: 'Payroll run not found' });

    const itemsRes = await pool.query(`
      SELECT pi.*, s.first_name, s.last_name, s.staff_number, s.position, s.department,
             s.gratuity_opening_balance
      FROM payroll_items pi
      JOIN staff s ON s.id = pi.staff_id
      WHERE pi.payroll_run_id=$1
      ORDER BY s.last_name, s.first_name
    `, [run.id]);

    const monthName = MONTH_NAMES[(run.month || 1) - 1];
    const headers = [
      'Staff No','Contract Type','Surname','First Name','Position','Department',
      'Basic Pay','Housing','Transport','Responsibility','Lunch','Bus Care','Gratuity Opening Balance','Gratuity Paid','Gratuity Accrued','Contract Units','Contract Unit Rate','Contract Unit','Bonus','Overtime','Commission','Leave Pay','Fees','Other Taxable Emoluments','Variable Earnings Total','Gross Pay',
      'NAPSA (Employee)','NAPSA (Employer)',
      'NHIMA (Employee)','NHIMA (Employer)','SDL (Employer)',
      'PAYE','Withholding Tax','Loan Deductions','Other Deductions','Total Deductions','Net Pay',
      'Employer Statutory Total','Employer Cost (CTC)','Insufficient Pay',
    ];

    const esc    = (v) => `"${String(v == null ? '' : v).replace(/"/g,'""')}"`;
    const fmtNum = (n) => (parseFloat(n)||0).toFixed(2);

    const dataRows = itemsRes.rows.map(item => {
      const totalDed = [item.napsa_employee, item.nhima_employee, item.paye_tax, item.withholding_tax,
                        item.loan_deduction, item.other_deductions]
        .reduce((s,v) => s + (parseFloat(v)||0), 0);
      return [
        item.staff_number, item.contract_type, item.last_name, item.first_name, item.position, item.department,
        fmtNum(item.basic_salary), fmtNum(item.housing_allowance), fmtNum(item.transport_allowance),
        fmtNum(item.responsibility_allowance), fmtNum(item.lunch_allowance), fmtNum(item.children_bus_care_allowance),
        fmtNum(item.gratuity_opening_balance), fmtNum(item.gratuity), fmtNum(item.gratuity_accrual),
        fmtNum(item.contract_units), fmtNum(item.contract_unit_rate), item.contract_unit_label,
        fmtNum(item.bonus), fmtNum(item.overtime), fmtNum(item.commission),
        fmtNum(item.leave_pay), fmtNum(item.fees), fmtNum(item.other_taxable_emoluments),
        fmtNum(item.variable_earnings_total), fmtNum(item.gross_salary),
        fmtNum(item.napsa_employee), fmtNum(item.napsa_employer),
        fmtNum(item.nhima_employee), fmtNum(item.nhima_employer), fmtNum(item.employer_sdl),
        fmtNum(item.paye_tax), fmtNum(item.withholding_tax),
        fmtNum(item.loan_deduction), fmtNum(item.other_deductions), fmtNum(item.total_employee_deductions ?? totalDed),
        fmtNum(item.net_salary),
        fmtNum(item.total_employer_statutory), fmtNum(item.total_cost_to_company),
        item.insufficient_pay ? 'Yes' : 'No',
      ].map(esc).join(',');
    });

    const csv = [headers.map(esc).join(','), ...dataRows].join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition',
      `attachment; filename="payroll-register-${monthName}-${run.year}.csv"`);
    res.send('﻿' + csv); // UTF-8 BOM for Excel compatibility
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Mark an imported EFT batch as paid after the bank confirms the transfer.
router.put('/:id/payment-batch/paid', requirePermission('payroll.manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`
      UPDATE payroll_payment_batches pb
      SET status='PAID', paid_at=NOW()
      FROM payroll_runs pr
      WHERE pb.payroll_run_id=pr.id
        AND pb.payroll_run_id=$1
        AND pb.school_id=$2
        AND pb.status='APPROVED'
        AND pr.status='processed'
      RETURNING pb.*
    `, [req.params.id, req.user.school_id]);
    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Only an approved, processed payment batch can be marked as paid.' });
    }
    await client.query(
      "UPDATE payroll_payment_batch_items SET status='PAID' WHERE batch_id=$1 AND status='APPROVED'",
      [result.rows[0].id]
    );
    await client.query('COMMIT');
    logAudit(req, {
      action: 'mark_paid',
      entityType: 'payroll_payment_batch',
      entityId: result.rows[0].id,
      entityLabel: `Payroll batch ${result.rows[0].payroll_run_id}`,
      after: result.rows[0],
    });
    res.json(result.rows[0]);
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('[payroll batch paid]', err.message);
    res.status(500).json({ error: 'Unable to update payment batch status.' });
  } finally {
    client.release();
  }
});

// ── Approved payment batch and statutory return exports ───────────────────────

// EFT includes all approved payees (employees, verified contractors and
// stipend payees) with positive net pay. It is sourced from the frozen batch
// snapshot, not the mutable staff master record.
router.get('/:id/eft.csv', requirePermission('payroll.manage'), async (req, res) => {
  try {
    const batchRes = await pool.query(`
      SELECT b.*, pr.month, pr.year
      FROM payroll_payment_batches b
      JOIN payroll_runs pr ON pr.id=b.payroll_run_id
      WHERE b.payroll_run_id=$1 AND b.school_id=$2
        AND pr.status='processed' AND b.status='APPROVED'
      LIMIT 1
    `, [req.params.id, req.user.school_id]);
    const batch = batchRes.rows[0];
    if (!batch) return res.status(409).json({ error: 'An approved payment batch is not available for this payroll run.' });

    const recipients = await pool.query(`
      SELECT bi.payee_name, bi.bank_name, bi.bank_account, bi.bank_branch,
             bi.bank_branch_code, bi.bank_sort_code, bi.net_pay,
             s.staff_number, pi.contract_type,
             CONCAT('PAY-', $2::TEXT, '-', LPAD($3::TEXT, 2, '0'), '-', s.staff_number) AS payment_reference
      FROM payroll_payment_batch_items bi
      JOIN payroll_items pi ON pi.id=bi.payroll_item_id
      JOIN staff s ON s.id=bi.staff_id
      WHERE bi.batch_id=$1 AND bi.status='APPROVED' AND bi.net_pay > 0
        AND COALESCE(bi.payment_method, 'BANK')='BANK'
      ORDER BY bi.payee_name
    `, [batch.id, batch.year, batch.month]);

    if (!recipients.rows.length) {
      return res.status(409).json({ error: 'This payroll batch has no approved bank-transfer payees.' });
    }
    const missingBank = recipients.rows.filter(row => !row.bank_name || !row.bank_account);
    if (missingBank.length) {
      return res.status(409).json({
        error: 'Some approved payees have incomplete bank details. Complete the bank name and account number before generating the EFT file.',
        missing_bank_details: missingBank.map(row => ({ staff_number: row.staff_number, payee_name: row.payee_name })),
      });
    }

    const headers = ['Payee Name','Bank Name','Branch','Branch Code','Sort Code','Account Number','Amount','Currency','Payment Reference','Contract Type'];
    const esc = value => `"${String(value == null ? '' : value).replace(/"/g, '""')}"`;
    const rows = recipients.rows.map(row => [
      row.payee_name, row.bank_name, row.bank_branch, row.bank_branch_code, row.bank_sort_code, row.bank_account,
      Number(row.net_pay).toFixed(2), batch.currency, row.payment_reference, row.contract_type,
    ].map(esc).join(','));
    const csv = [headers.map(esc).join(','), ...rows].join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="commercial-bank-eft-${batch.year}-${String(batch.month).padStart(2,'0')}.csv"`);
    res.send(kind === 'napsa' ? csv : '\uFEFF' + csv);
  } catch (err) {
    console.error('[payroll EFT export]', err.message);
    res.status(500).json({ error: 'Unable to generate the approved bank EFT file.' });
  }
});

// Mobile money payout CSV, separate from the bank EFT file and Monthly Payroll Register.
router.get('/:id/mobile-money.csv', requirePermission('payroll.manage'), async (req, res) => {
  try {
    const batchRes = await pool.query(`
      SELECT b.*, pr.month, pr.year
      FROM payroll_payment_batches b
      JOIN payroll_runs pr ON pr.id=b.payroll_run_id
      WHERE b.payroll_run_id=$1 AND b.school_id=$2
        AND pr.status='processed' AND b.status='APPROVED'
      LIMIT 1
    `, [req.params.id, req.user.school_id]);
    const batch = batchRes.rows[0];
    if (!batch) return res.status(409).json({ error: 'An approved payment batch is not available for this payroll run.' });

    const recipients = await pool.query(`
      SELECT bi.payee_name, bi.mobile_money_provider, bi.mobile_money_provider_other,
             bi.mobile_money_number, bi.net_pay, s.staff_number, pi.contract_type,
             CONCAT('PAY-', $2::TEXT, '-', LPAD($3::TEXT, 2, '0'), '-', s.staff_number) AS payment_reference
      FROM payroll_payment_batch_items bi
      JOIN payroll_items pi ON pi.id=bi.payroll_item_id
      JOIN staff s ON s.id=bi.staff_id
      WHERE bi.batch_id=$1 AND bi.status='APPROVED' AND bi.net_pay > 0
        AND bi.payment_method='MOBILE_MONEY'
      ORDER BY bi.payee_name
    `, [batch.id, batch.year, batch.month]);

    if (!recipients.rows.length) {
      return res.status(409).json({ error: 'This payroll batch has no approved mobile-money payees.' });
    }
    const incomplete = recipients.rows.filter(row => !row.mobile_money_provider || !row.mobile_money_number
      || (row.mobile_money_provider === 'OTHER' && !row.mobile_money_provider_other));
    if (incomplete.length) {
      return res.status(409).json({
        error: 'Some mobile-money payees have incomplete provider or wallet details. Update their staff payout details and approve a new payroll batch.',
        missing_mobile_money_details: incomplete.map(row => ({ staff_number: row.staff_number, payee_name: row.payee_name })),
      });
    }

    const providerLabels = {
      AIRTEL_MONEY: 'Airtel Money',
      MTN_MOBILE_MONEY: 'MTN Mobile Money',
      ZAMTEL_KWACHA: 'Zamtel Kwacha',
      OTHER: 'Other',
    };
    const headers = ['Payee Name','Staff No','Provider','Provider Name','Wallet Number','Amount','Currency','Payment Reference','Contract Type'];
    const esc = value => `"${String(value == null ? '' : value).replace(/"/g, '""')}"`;
    const rows = recipients.rows.map(row => [
      row.payee_name, row.staff_number, providerLabels[row.mobile_money_provider] || row.mobile_money_provider,
      row.mobile_money_provider_other, row.mobile_money_number,
      Number(row.net_pay).toFixed(2), batch.currency,
      row.payment_reference, row.contract_type,
    ].map(esc).join(','));
    const csv = [headers.map(esc).join(','), ...rows].join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mobile-money-payout-${batch.year}-${String(batch.month).padStart(2,'0')}.csv"`);
    res.send('\uFEFF' + csv);
  } catch (err) {
    console.error('[payroll mobile money export]', err.message);
    res.status(500).json({ error: 'Unable to generate the approved mobile-money payout file.' });
  }
});

// Printable finance-only payout schedule. Full bank details are exposed here,
// separately from the Monthly Payroll Register, and come from the frozen approved batch.
router.get('/:id/disbursement.pdf', requirePermission('payroll.manage'), async (req, res) => {
  try {
    const batchRes = await pool.query(`
      SELECT b.*, pr.month, pr.year,
             sc.name AS school_name, sc.address AS school_address
      FROM payroll_payment_batches b
      JOIN payroll_runs pr ON pr.id=b.payroll_run_id
      JOIN schools sc ON sc.id=pr.school_id
      WHERE b.payroll_run_id=$1 AND b.school_id=$2
        AND pr.status='processed' AND b.status IN ('APPROVED','PAID')
      LIMIT 1
    `, [req.params.id, req.user.school_id]);
    const batch = batchRes.rows[0];
    if (!batch) {
      return res.status(409).json({ error: 'A processed payroll run with an approved or paid payment batch is required to generate the disbursement schedule.' });
    }

    const recipientsRes = await pool.query(`
      SELECT bi.payee_name, bi.payment_method, bi.bank_name, bi.bank_account,
             bi.bank_branch, bi.bank_branch_code, bi.bank_sort_code,
             bi.mobile_money_provider, bi.mobile_money_provider_other, bi.mobile_money_number,
             bi.net_pay, bi.status, s.staff_number
      FROM payroll_payment_batch_items bi
      JOIN payroll_items pi ON pi.id=bi.payroll_item_id
      JOIN staff s ON s.id=bi.staff_id
      WHERE bi.batch_id=$1 AND bi.status IN ('APPROVED','PAID') AND bi.net_pay > 0
      ORDER BY bi.payee_name
    `, [batch.id]);
    const recipients = recipientsRes.rows;
    if (!recipients.length) {
      return res.status(409).json({ error: 'The approved payment batch has no positive-net-pay recipients.' });
    }

    const monthName = MONTH_NAMES[(batch.month || 1) - 1];
    const monthCode = String(batch.month).padStart(2, '0');
    const fmtMoney = value => Number(value || 0).toLocaleString('en-ZM', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const totalNet = recipients.reduce((sum, row) => sum + Number(row.net_pay || 0), 0);
    const providerLabels = {
      AIRTEL_MONEY: 'Airtel Money',
      MTN_MOBILE_MONEY: 'MTN Mobile Money',
      ZAMTEL_KWACHA: 'Zamtel Kwacha',
      OTHER: 'Other',
    };
    const isMobilePayee = row => row.payment_method === 'MOBILE_MONEY';
    const missingDestination = recipients.filter(row => isMobilePayee(row)
      ? (!row.mobile_money_provider || !row.mobile_money_number
        || (row.mobile_money_provider === 'OTHER' && !row.mobile_money_provider_other))
      : (!row.bank_name || !row.bank_account));
    const runRef = `PAY-${batch.year}-${monthCode}`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition',
      `inline; filename="payroll-disbursement-${monthName.toLowerCase()}-${batch.year}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, bufferPages: true });
    registerFonts(doc);
    doc.pipe(res);

    const MX = MARGIN;
    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const contentW = pageW - MX * 2;
    const columns = [
      { key: 'row_no', label: '#', w: 0.03, align: 'left' },
      { key: 'staff_number', label: 'STAFF NO.', w: 0.07, align: 'left' },
      { key: 'payee_name', label: 'PAYEE NAME', w: 0.15, align: 'left' },
      { key: 'payment_method', label: 'METHOD', w: 0.10, align: 'left' },
      { key: 'institution', label: 'BANK / PROVIDER', w: 0.14, align: 'left' },
      { key: 'branch', label: 'BRANCH', w: 0.10, align: 'left' },
      { key: 'routing', label: 'ROUTING', w: 0.10, align: 'left' },
      { key: 'account_wallet', label: 'ACCOUNT / WALLET', w: 0.13, align: 'left' },
      { key: 'net_pay', label: 'NET PAY (K)', w: 0.09, align: 'right' },
      { key: 'payment_reference', label: 'PAYMENT REF.', w: 0.09, align: 'left' },
    ];

    const drawHeader = () => {
      doc.rect(0, 0, pageW, 4).fill(BRAND.blue);
      try { doc.image(LOGO_PATH, MX, 9, { width: 82 }); } catch (_) {}
      doc.font(FONT_BOLD).fontSize(11).fillColor(BRAND.navy)
        .text('PAYMENT DISBURSEMENT SCHEDULE', MX + 92, 10, {
          width: contentW - 92, align: 'right', lineBreak: false,
        });
      doc.font(FONT_BOLD).fontSize(8).fillColor(BRAND.navy)
        .text(batch.school_name || '', MX + 92, 25, {
          width: contentW - 92, align: 'right', lineBreak: false,
        });
      doc.font(FONT_REG).fontSize(7).fillColor(BRAND.slate)
        .text(`${monthName} ${batch.year}  ·  ${batch.currency || 'ZMW'}  ·  ${batch.status}  ·  FINANCE COPY`,
          MX + 92, 38, { width: contentW - 92, align: 'right', lineBreak: false });
      doc.moveTo(MX, 51).lineTo(pageW - MX, 51)
        .lineWidth(0.45).strokeColor(BRAND.border).stroke();
    };

    const drawColumnHeader = atY => {
      const headerH = 22;
      doc.rect(MX, atY, contentW, headerH).fill(BRAND.bg);
      doc.moveTo(MX, atY + headerH).lineTo(pageW - MX, atY + headerH)
        .lineWidth(0.35).strokeColor(BRAND.border).stroke();
      let x = MX;
      columns.forEach((col, index) => {
        const w = index === columns.length - 1
          ? pageW - MX - x
          : Math.floor(contentW * col.w);
        doc.font(FONT_BOLD).fontSize(6.1).fillColor(BRAND.slate)
          .text(col.label, x + 3, atY + 8, {
            width: w - 6, align: col.align, lineBreak: false,
          });
        x += w;
      });
      return atY + headerH;
    };

    drawHeader();
    let y = drawColumnHeader(57);
    const rowH = 19;

    recipients.forEach((row, index) => {
      if (y + rowH > pageH - 54) {
        doc.addPage({ size: 'A4', layout: 'landscape', margin: 0 });
        drawHeader();
        y = drawColumnHeader(57);
      }
      doc.rect(MX, y, contentW, rowH)
        .fill(index % 2 ? BRAND.bg : '#FFFFFF');
      doc.moveTo(MX, y + rowH).lineTo(pageW - MX, y + rowH)
        .lineWidth(0.2).strokeColor(BRAND.border).stroke();

      const mobilePayee = isMobilePayee(row);
      const providerLabel = mobilePayee
        ? (row.mobile_money_provider === 'OTHER'
          ? (row.mobile_money_provider_other || 'Other')
          : (providerLabels[row.mobile_money_provider] || row.mobile_money_provider || 'MISSING'))
        : null;
      const values = {
        row_no: String(index + 1),
        staff_number: row.staff_number || '—',
        payee_name: row.payee_name || '—',
        payment_method: mobilePayee ? 'Mobile Money' : 'Bank',
        institution: mobilePayee ? (providerLabel || 'MISSING') : (row.bank_name || 'MISSING'),
        branch: mobilePayee ? '—' : (row.bank_branch || '—'),
        routing: mobilePayee ? '—' : ([row.bank_branch_code, row.bank_sort_code].filter(Boolean).join(' / ') || '—'),
        account_wallet: mobilePayee ? (row.mobile_money_number || 'MISSING') : (row.bank_account || 'MISSING'),
        net_pay: fmtMoney(row.net_pay),
        payment_reference: `${runRef}-${row.staff_number || String(index + 1).padStart(3, '0')}`,
      };
      let x = MX;
      columns.forEach((col, colIndex) => {
        const w = colIndex === columns.length - 1
          ? pageW - MX - x
          : Math.floor(contentW * col.w);
        const value = values[col.key];
        const isMissing = value === 'MISSING';
        const font = col.key === 'payee_name' ? FONT_BOLD : FONT_REG;
        let fontSize = col.key === 'payee_name' ? 6.8 : 6.3;
        doc.font(font).fontSize(fontSize);
        while (doc.widthOfString(String(value)) > w - 6 && fontSize > 5.1) {
          fontSize = Math.max(5.1, fontSize - 0.2);
          doc.font(font).fontSize(fontSize);
        }
        doc.fillColor(isMissing ? BRAND.amber : BRAND.navy)
          .text(String(value), x + 3, y + 6, {
            width: w - 6, align: col.align, lineBreak: false,
          });
        x += w;
      });
      y += rowH;
    });

    const summaryHeight = 94;
    if (y + summaryHeight > pageH - 17) {
      doc.addPage({ size: 'A4', layout: 'landscape', margin: 0 });
      drawHeader();
      y = 66;
    }
    doc.moveTo(MX, y + 8).lineTo(pageW - MX, y + 8)
      .lineWidth(0.45).strokeColor(BRAND.border).stroke();
    doc.font(FONT_BOLD).fontSize(8.5).fillColor(BRAND.navy)
      .text(`TOTAL RECIPIENTS: ${recipients.length}     TOTAL NET PAY: K ${fmtMoney(totalNet)}`,
        MX, y + 18, { lineBreak: false });
    if (missingDestination.length) {
      doc.font(FONT_BOLD).fontSize(7.5).fillColor(BRAND.amber)
        .text(`ACTION REQUIRED: ${missingDestination.length} payee(s) have incomplete bank or mobile-money destination details. Confirm before transfer.`,
          MX, y + 34, { width: contentW, lineBreak: false });
    } else {
      doc.font(FONT_REG).fontSize(7.5).fillColor(BRAND.slate)
        .text('Bank and mobile-money details shown here are the frozen payout destinations captured when payroll was approved.',
          MX, y + 34, { width: contentW, lineBreak: false });
    }

    const sigY = y + 55;
    const sigW = (contentW - 40) / 3;
    ['PREPARED BY', 'CHECKED BY', 'PAYMENT CONFIRMED BY'].forEach((label, index) => {
      const x = MX + index * (sigW + 20);
      doc.font(FONT_BOLD).fontSize(6.8).fillColor(BRAND.slate)
        .text(label, x, sigY, { width: sigW, lineBreak: false });
      doc.moveTo(x, sigY + 18).lineTo(x + sigW - 4, sigY + 18)
        .lineWidth(0.4).strokeColor(BRAND.border).stroke();
      doc.font(FONT_REG).fontSize(6.6).fillColor(BRAND.muted)
        .text('Name: ___________________________', x, sigY + 23, { width: sigW, lineBreak: false });
      doc.font(FONT_REG).fontSize(6.6).fillColor(BRAND.muted)
        .text('Date: ___________________________', x, sigY + 35, { width: sigW, lineBreak: false });
    });

    const range = doc.bufferedPageRange();
    for (let pageIndex = 0; pageIndex < range.count; pageIndex += 1) {
      doc.switchToPage(range.start + pageIndex);
      doc.font(FONT_REG).fontSize(6).fillColor(BRAND.muted)
        .text(`CONFIDENTIAL · FINANCE ONLY · ${monthName} ${batch.year} · Page ${pageIndex + 1} of ${range.count}`,
          MX, pageH - 18, { width: contentW, align: 'center', lineBreak: false });
    }

    doc.flushPages();
    doc.end();
  } catch (err) {
    console.error('[payroll disbursement PDF]', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Unable to generate the disbursement schedule.' });
    else res.end();
  }
});

// Employee statutory return exports. These intentionally use the saved
// contract eligibility flags, not job titles or the broad mixed EFT batch.
router.get('/:id/returns/:kind.csv', requirePermission('payroll.view'), async (req, res) => {
  const kind = String(req.params.kind || '').toLowerCase();
  const definitions = {
    paye: {
      filename: 'zra-paye-return',
      predicate: 'pi.paye_enabled=TRUE',
      headers: ['TPIN','NRC','Staff No','Surname','First Name','Contract Type','Gross Emoluments','PAYE'],
      values: row => [row.tpin,row.nrc_number,row.staff_number,row.last_name,row.first_name,row.contract_type,row.gross_salary,row.paye_tax],
    },
    napsa: {
      filename: 'napsa-return',
      predicate: 'pi.napsa_enabled=TRUE',
      headers: ['NAPSA / SSN Number','NRC','Staff No','Surname','First Name','Contract Type','Gross Emoluments','NAPSA Employee','NAPSA Employer'],
      values: row => [row.ssn_number,row.nrc_number,row.staff_number,row.last_name,row.first_name,row.contract_type,row.gross_salary,row.napsa_employee,row.napsa_employer],
    },
    nhima: {
      filename: 'nhima-return',
      predicate: 'pi.nhima_enabled=TRUE',
      headers: ['NHIMA Number','NRC','Staff No','Surname','First Name','Contract Type','Gross Emoluments','NHIMA Employee','NHIMA Employer'],
      values: row => [row.nhima_number,row.nrc_number,row.staff_number,row.last_name,row.first_name,row.contract_type,row.gross_salary,row.nhima_employee,row.nhima_employer],
    },
    wht: {
      filename: 'zra-wht-schedule',
      predicate: "pi.contract_type='CONTRACTOR' AND pi.wht_rate > 0 AND pi.withholding_tax > 0",
      headers: ['Payee','Staff No','Contract Type','WHT Category','Tax Residency','Contract Fee','WHT Rate','WHT Deducted','Reimbursements','WHT Tax Point Date','Remittance Due Date','Payment Period'],
      values: row => [
        row.payee_name,row.staff_number,row.contract_type,
        row.contract_snapshot?.whtCategory || '',row.contract_snapshot?.taxResidency || '',
        row.contract_fee_amount,row.wht_rate,row.withholding_tax,row.contract_reimbursements,
        asIsoDateOnly(row.wht_tax_point_date),row.remittance_due,`${row.month}/${row.year}`,
      ],
    },
  };
  const definition = definitions[kind];
  if (!definition) return res.status(404).json({ error: 'Unknown statutory return type. Use paye, napsa, nhima or wht.' });

// NAPSA export counts for the approved payroll run.
router.get('/:id/returns/napsa/summary', requirePermission('payroll.view'), async (req, res) => {
  try {
    const runRes = await pool.query("SELECT id FROM payroll_runs WHERE id=$1 AND school_id=$2 AND status='processed'", [req.params.id, req.user.school_id]);
    if (!runRes.rows[0]) return res.status(409).json({ error: 'NAPSA export is available only after the payroll run is approved.' });
    const counts = await pool.query(`
      SELECT COUNT(*)::INTEGER AS eligible_count,
             COUNT(*) FILTER (WHERE NULLIF(BTRIM(s.ssn_number), '') IS NOT NULL)::INTEGER AS registered_count,
             COUNT(*) FILTER (WHERE NULLIF(BTRIM(s.ssn_number), '') IS NULL)::INTEGER AS missing_number_count
      FROM payroll_items pi JOIN staff s ON s.id=pi.staff_id
      WHERE pi.payroll_run_id=$1 AND pi.napsa_enabled=TRUE
    `, [req.params.id]);
    res.json(counts.rows[0] || { eligible_count: 0, registered_count: 0, missing_number_count: 0 });
  } catch (err) {
    console.error('[payroll NAPSA export summary]', err.message);
    res.status(500).json({ error: 'Unable to load NAPSA export counts.' });
  }
});
  try {
    const runRes = await pool.query(
      "SELECT * FROM payroll_runs WHERE id=$1 AND school_id=$2 AND status='processed'",
      [req.params.id, req.user.school_id]
    );
    const run = runRes.rows[0];
    if (!run) return res.status(409).json({ error: 'Statutory returns are available only after the payroll run is approved.' });

    const result = await pool.query(`
      SELECT pi.*, s.first_name, s.last_name, s.staff_number,
             s.nrc_number, s.ssn_number, s.nhima_number, s.tpin,
             s.date_of_birth,
             CONCAT_WS(' ',s.first_name,s.last_name) AS payee_name,
             $2::INTEGER AS month, $3::INTEGER AS year
      FROM payroll_items pi
      JOIN staff s ON s.id=pi.staff_id
      WHERE pi.payroll_run_id=$1 AND ${kind === 'napsa' ? (String(req.query.mode || 'registered').toLowerCase() === 'all' ? 'pi.napsa_enabled=TRUE' : "pi.napsa_enabled=TRUE AND NULLIF(BTRIM(s.ssn_number), '') IS NOT NULL") : definition.predicate}
      ORDER BY s.last_name,s.first_name
    `, [run.id, run.month, run.year]);

    const esc = value => `"${String(value == null ? '' : value).replace(/"/g, '""')}"`;
    const fmt = value => typeof value === 'number' || (value != null && value !== '' && !Number.isNaN(Number(value)))
      ? Number(value).toFixed(2)
      : (value ?? '');
    const rows = result.rows.map(row => {
      if (kind === 'napsa') {
        // NAPSA upload template: 12 fields, no header row.
        const dob = row.date_of_birth
          ? new Date(row.date_of_birth).toISOString().slice(0, 10).split('-').map(Number)
          : null;
        const napsaDate = dob ? `${dob[2]}/${dob[1]}/${dob[0]}` : '';
        const plainNumber = value => {
          const number = Number(value || 0);
          return Number.isFinite(number) ? String(Number(number.toFixed(2))) : '';
        };
        const csvCell = value => {
          const text = String(value == null ? '' : value);
          return /[",\\r\\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        };
        return [
          '6600942', row.year, row.month, row.ssn_number, row.nrc_number,
          row.last_name, row.first_name, '', napsaDate, plainNumber(row.gross_salary),
          plainNumber(row.napsa_employee), plainNumber(row.napsa_employer),
        ].map(csvCell).join(',');
      }
      let remittanceDue = '';
      if (kind === 'wht' && row.wht_tax_point_date) {
        const taxPoint = new Date(`${asIsoDateOnly(row.wht_tax_point_date)}T00:00:00.000Z`);
        if (!Number.isNaN(taxPoint.getTime())) {
          remittanceDue = new Date(Date.UTC(taxPoint.getUTCFullYear(), taxPoint.getUTCMonth() + 1, 14))
            .toISOString().slice(0,10);
        }
      }
      const enriched = { ...row, remittance_due: remittanceDue };
      return definition.values(enriched).map(value => esc(fmt(value))).join(',');
    });
    const csv = (kind === 'napsa' ? rows : [definition.headers.map(esc).join(','), ...rows]).join('\\r\\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const napsaMode = String(req.query.mode || 'registered').toLowerCase();
    const exportSuffix = kind === 'napsa' && napsaMode === 'all' ? '-internal-review' : '';
    res.setHeader('Content-Disposition', `attachment; filename="${definition.filename}${exportSuffix}-${run.year}-${String(run.month).padStart(2,'0')}.csv`);
    res.send(kind === 'napsa' ? csv : '\uFEFF' + csv);
  } catch (err) {
    console.error(`[payroll ${kind} statutory return]`, err.message);
    res.status(500).json({ error: 'Unable to generate the statutory return.' });
  }
});

// ── Revoke payslip issuance ───────────────────────────────────────────────────

router.post('/items/:id/revoke', requirePermission('payroll.manage'), async (req, res) => {
  try {
    const itemCheck = await pool.query(`
      SELECT pi.id FROM payroll_items pi
      JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
      WHERE pi.id=$1 AND pr.school_id=$2
    `, [req.params.id, req.user.school_id]);
    if (!itemCheck.rows[0]) return res.status(404).json({ error: 'Payroll item not found' });

    const result = await pool.query(
      `UPDATE document_issuances SET status='revoked'
       WHERE document_type='payslip' AND source_id=$1 AND status='active'
       RETURNING id`,
      [req.params.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'No active issuance found for this payslip' });

    logAudit(req, { action: 'revoke', entityType: 'payslip_issuance', entityId: req.params.id });
    res.json({ ok: true, revoked: result.rowCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── Employee statutory deduction overrides ────────────────────────────────────

// GET  /api/payroll/staff/:staffId/overrides
// Returns the current NAPSA/NHIMA settings and audit history for one employee.
// PAYE is always enabled. NAPSA exceptions require separate statutory approval.
router.get('/staff/:staffId/overrides', requirePermission('payroll.view'), async (req, res) => {
  try {
    const { staffId } = req.params;

    const staffCheck = await pool.query(
      'SELECT id FROM staff WHERE id=$1 AND school_id=$2',
      [staffId, req.user.school_id]
    );
    if (!staffCheck.rows.length) return res.status(404).json({ error: 'Staff not found' });

    const contractRes = await pool.query(
      'SELECT napsa_enabled, nhima_enabled, paye_enabled, updated_at FROM staff_contracts WHERE staff_id=$1 AND school_id=$2 AND is_current=true LIMIT 1',
      [staffId, req.user.school_id]
    );
    const overrideRes = await pool.query(
      'SELECT napsa_enabled, nhima_enabled, updated_at FROM staff_statutory_overrides WHERE staff_id=$1',
      [staffId]
    );
    const stored = contractRes.rows[0] || overrideRes.rows[0] || {
      napsa_enabled: true,
      nhima_enabled: true,
      paye_enabled: true,
      updated_at: null,
    };

    const auditRes = await pool.query(`
      SELECT a.deduction_type, a.previous_value, a.new_value, a.reason, a.changed_at,
             u.email AS changed_by_name
      FROM staff_statutory_override_audit a
      LEFT JOIN users u ON u.id = a.changed_by
      WHERE a.staff_id = $1
      ORDER BY a.changed_at DESC
      LIMIT 50
    `, [staffId]);

    res.json({
      overrides: {
        napsa_enabled: stored.napsa_enabled,
        nhima_enabled: stored.nhima_enabled,
        paye_enabled: stored.paye_enabled !== false,
        napsa_exemption_locked: false,
        updated_at: stored.updated_at,
      },
      audit: auditRes.rows,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT  /api/payroll/staff/:staffId/overrides
// Only NAPSA/NHIMA employee deductions are configurable. PAYE cannot be toggled.
router.put('/staff/:staffId/overrides', requirePermission('payroll.manage'), async (req, res) => {
  const body = req.body || {};
  const { staffId } = req.params;
  const { napsa_enabled, nhima_enabled, reason } = body;

  if (Object.prototype.hasOwnProperty.call(body, 'paye_enabled')) {
    return res.status(400).json({
      error: 'PAYE cannot be toggled. It is a legal obligation that always applies.',
    });
  }
  if (napsa_enabled === undefined && nhima_enabled === undefined) {
    return res.status(400).json({
      error: 'Provide at least one of: napsa_enabled, nhima_enabled',
    });
  }
  for (const [key, value] of [
    ['napsa_enabled', napsa_enabled],
    ['nhima_enabled', nhima_enabled],
  ]) {
    if (value !== undefined && typeof value !== 'boolean') {
      return res.status(400).json({ error: `${key} must be a boolean` });
    }
  }

  let client;
  let transactionStarted = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const staffCheck = await client.query(
      'SELECT id FROM staff WHERE id=$1 AND school_id=$2',
      [staffId, req.user.school_id]
    );
    if (!staffCheck.rows.length) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(404).json({ error: 'Staff not found' });
    }

    const currentContractRes = await client.query(
      'SELECT id, contract_type FROM staff_contracts WHERE staff_id=$1 AND school_id=$2 AND is_current=true FOR UPDATE',
      [staffId, req.user.school_id]
    );
    if (['CONTRACTOR', 'STIPEND'].includes(currentContractRes.rows[0]?.contract_type)) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(409).json({
        error: 'Contractor statutory classification is managed in the Staff Contract panel. Create a reviewed employee contract before enabling PAYE, NAPSA or NHIMA.',
        code: 'CONTRACT_CLASSIFICATION_CHANGE_REQUIRED',
      });
    }

    // Ensure a default row exists, then lock it before comparing/updating so
    // concurrent edits cannot write misleading or out-of-order audit entries.
    await client.query(
      'INSERT INTO staff_statutory_overrides (staff_id) VALUES ($1) ON CONFLICT (staff_id) DO NOTHING',
      [staffId]
    );
    const existingRes = await client.query(
      'SELECT napsa_enabled, nhima_enabled FROM staff_statutory_overrides WHERE staff_id=$1 FOR UPDATE',
      [staffId]
    );
    const existing = existingRes.rows[0] || {
      napsa_enabled: true,
      nhima_enabled: true,
    };

    const changes = [];
    if (napsa_enabled !== undefined && napsa_enabled !== existing.napsa_enabled) {
      changes.push({
        deduction: 'napsa',
        previous: existing.napsa_enabled,
        next: napsa_enabled,
      });
    }
    if (nhima_enabled !== undefined && nhima_enabled !== existing.nhima_enabled) {
      changes.push({
        deduction: 'nhima',
        previous: existing.nhima_enabled,
        next: nhima_enabled,
      });
    }

    if (changes.length === 0) {
      await client.query('COMMIT');
      transactionStarted = false;
      return res.json({
        message: 'No changes required — values already match.',
        overrides: {
          napsa_enabled: existing.napsa_enabled,
          nhima_enabled: existing.nhima_enabled,
          paye_enabled: true,
          napsa_exemption_locked: false,
        },
      });
    }

    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (!trimmedReason) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return res.status(400).json({
        error: 'reason is required when changing statutory deduction settings',
      });
    }

    await client.query(`
      INSERT INTO staff_statutory_overrides
        (staff_id, napsa_enabled, nhima_enabled, updated_by, updated_at)
      VALUES ($1, $2, $3, $4, now())
      ON CONFLICT (staff_id) DO UPDATE
        SET napsa_enabled = EXCLUDED.napsa_enabled,
            nhima_enabled = EXCLUDED.nhima_enabled,
            updated_by = EXCLUDED.updated_by,
            updated_at = now()
    `, [
      staffId,
      napsa_enabled ?? existing.napsa_enabled,
      nhima_enabled ?? existing.nhima_enabled,
      req.user.id,
    ]);

    await client.query(`
      UPDATE staff_contracts
      SET napsa_enabled=$1, nhima_enabled=$2, updated_at=NOW()
      WHERE staff_id=$3 AND school_id=$4 AND is_current=true
    `, [
      napsa_enabled ?? existing.napsa_enabled,
      nhima_enabled ?? existing.nhima_enabled,
      staffId,
      req.user.school_id,
    ]);

    for (const change of changes) {
      await client.query(`
        INSERT INTO staff_statutory_override_audit
          (staff_id, deduction_type, previous_value, new_value, changed_by, reason)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [
        staffId,
        change.deduction,
        change.previous,
        change.next,
        req.user.id,
        trimmedReason,
      ]);
    }

    const updatedRes = await client.query(
      'SELECT napsa_enabled, nhima_enabled, updated_at FROM staff_statutory_overrides WHERE staff_id=$1',
      [staffId]
    );
    await client.query('COMMIT');
    transactionStarted = false;

    try {
      await logAudit(req, {
        action: 'update',
        entityType: 'staff_statutory_overrides',
        entityId: staffId,
        changes: changes.map((change) =>
          `${change.deduction}: ${change.previous} → ${change.next}`
        ).join(', '),
      });
    } catch (auditErr) {
      console.error('[payroll] Secondary audit log failed:', auditErr.message);
    }

    res.json({
      message: 'Statutory deduction overrides updated.',
      overrides: {
        napsa_enabled: updatedRes.rows[0].napsa_enabled,
        nhima_enabled: updatedRes.rows[0].nhima_enabled,
        paye_enabled: true,
        napsa_exemption_locked: false,
        updated_at: updatedRes.rows[0].updated_at,
      },
    });
  } catch (err) {
    if (transactionStarted && client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErr) {
        console.error('[payroll] Rollback failed:', rollbackErr.message);
      }
    }
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
