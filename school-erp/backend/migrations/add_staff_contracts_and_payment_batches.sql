-- Contract classifications, salary structures, contractor payments and
-- the approved mixed employee/contractor bank disbursement batch.

CREATE TABLE IF NOT EXISTS salary_structures (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  code VARCHAR(40) NOT NULL,
  name VARCHAR(120) NOT NULL,
  pay_basis VARCHAR(24) NOT NULL CHECK (pay_basis IN ('MONTHLY_SALARY','CONTRACT_FEE','STIPEND')),
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, code)
);

INSERT INTO salary_structures (school_id, code, name, pay_basis, description)
SELECT s.id, v.code, v.name, v.pay_basis, v.description
FROM schools s
CROSS JOIN (VALUES
  ('STANDARD_EMPLOYEE', 'Standard Employee', 'MONTHLY_SALARY', 'Basic salary plus taxable employee allowances and statutory deductions'),
  ('CONTRACTOR_FLAT_FEE', 'Contractor / Flat Fee', 'CONTRACT_FEE', 'Contract fee or approved hours multiplied by the agreed hourly rate, plus separately recorded reimbursements'),
  ('STIPEND', 'Stipend Payment', 'STIPEND', 'Period-based stipend with statutory treatment determined by the reviewed contract flags')
) AS v(code, name, pay_basis, description)
ON CONFLICT (school_id, code) DO NOTHING;

CREATE TABLE IF NOT EXISTS staff_contracts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  salary_structure_id UUID NOT NULL REFERENCES salary_structures(id),
  contract_type VARCHAR(20) NOT NULL CHECK (contract_type IN ('PERMANENT','FIXED_TERM','CONTRACTOR','STIPEND')),
  contract_reference VARCHAR(100),
  effective_from DATE NOT NULL,
  effective_to DATE,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  fee_basis VARCHAR(12) NOT NULL DEFAULT 'FLAT' CHECK (fee_basis IN ('FLAT','HOURLY')),
  contract_fee_amount DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (contract_fee_amount >= 0),
  hourly_rate DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (hourly_rate >= 0),
  paye_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  napsa_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  nhima_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  wht_rate DECIMAL(5,4) NOT NULL DEFAULT 0 CHECK (wht_rate IN (0, 0.15, 0.20)),
  wht_category VARCHAR(40) NOT NULL DEFAULT 'NONE'
    CHECK (wht_category IN ('NONE','MANAGEMENT_CONSULTANCY','COMMISSION','NON_RESIDENT_CONTRACTOR')),
  tax_residency VARCHAR(16) NOT NULL DEFAULT 'RESIDENT'
    CHECK (tax_residency IN ('RESIDENT','NON_RESIDENT')),
  wht_scope_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  wht_exemption_reference VARCHAR(120),
  wht_exemption_valid_until DATE,
  independent_contractor_verified BOOLEAN NOT NULL DEFAULT FALSE,
  classification_reason TEXT NOT NULL,
  classification_reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  classification_reviewed_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (contract_type <> 'CONTRACTOR' OR (
    independent_contractor_verified = TRUE AND paye_enabled = FALSE
    AND napsa_enabled = FALSE AND nhima_enabled = FALSE
  )),
  CHECK (wht_rate = 0 OR (
    contract_type = 'CONTRACTOR' AND paye_enabled = FALSE
    AND wht_category <> 'NONE' AND wht_scope_confirmed = TRUE
  )),
  CHECK (wht_category <> 'NON_RESIDENT_CONTRACTOR' OR tax_residency = 'NON_RESIDENT'),
  CHECK (wht_rate <> 0 OR wht_category = 'NONE' OR wht_exemption_reference IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_contract_current
  ON staff_contracts (school_id, staff_id) WHERE is_current = TRUE;
CREATE INDEX IF NOT EXISTS idx_staff_contracts_period
  ON staff_contracts (school_id, staff_id, effective_from, effective_to);

CREATE TABLE IF NOT EXISTS staff_contract_audit (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  staff_contract_id UUID REFERENCES staff_contracts(id) ON DELETE SET NULL,
  previous_contract JSONB,
  new_contract JSONB NOT NULL,
  reason TEXT NOT NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_staff_contract_audit_staff
  ON staff_contract_audit (school_id, staff_id, changed_at DESC);

-- Preserve every existing employee as a statutory employee. Existing "contract"
-- and part-time employment labels are classified as fixed-term employees; they
-- are not silently excluded from PAYE, NAPSA or NHIMA.
INSERT INTO staff_contracts (
  school_id, staff_id, salary_structure_id, contract_type, effective_from,
  fee_basis, paye_enabled, napsa_enabled, nhima_enabled,
  wht_rate, wht_category, tax_residency,
  classification_reason, classification_reviewed_at
)
SELECT s.school_id, s.id, ss.id,
       CASE WHEN LOWER(COALESCE(s.employment_type, 'permanent')) = 'permanent'
            THEN 'PERMANENT' ELSE 'FIXED_TERM' END,
       COALESCE(s.employment_date, CURRENT_DATE),
       'FLAT', TRUE, TRUE, TRUE, 0, 'NONE', 'RESIDENT',
       'Migrated from the existing staff record as an employee. Review the written relationship before changing classification.',
       NOW()
FROM staff s
JOIN salary_structures ss
  ON ss.school_id = s.school_id AND ss.code = 'STANDARD_EMPLOYEE'
WHERE NOT EXISTS (
  SELECT 1 FROM staff_contracts sc
  WHERE sc.school_id = s.school_id AND sc.staff_id = s.id AND sc.is_current = TRUE
);

-- Preserve any existing employee statutory choices made in the legacy controls
-- before the current-contract record became the source of truth.
UPDATE staff_contracts sc
SET napsa_enabled = o.napsa_enabled,
    nhima_enabled = o.nhima_enabled,
    updated_at = NOW()
FROM staff_statutory_overrides o
WHERE o.staff_id = sc.staff_id
  AND sc.is_current = TRUE
  AND sc.contract_type IN ('PERMANENT','FIXED_TERM','STIPEND');

-- New staff profiles default to employee treatment unless a reviewed contract
-- is explicitly entered through the staff contract screen.
CREATE OR REPLACE FUNCTION create_default_staff_contract()
RETURNS TRIGGER AS $$
DECLARE
  structure_id UUID;
  mapped_type VARCHAR(20);
BEGIN
  INSERT INTO salary_structures (school_id, code, name, pay_basis, description)
  VALUES (NEW.school_id, 'STANDARD_EMPLOYEE', 'Standard Employee', 'MONTHLY_SALARY',
          'Basic salary plus taxable employee allowances and statutory deductions')
  ON CONFLICT (school_id, code) DO NOTHING;

  SELECT id INTO structure_id
  FROM salary_structures
  WHERE school_id = NEW.school_id AND code = 'STANDARD_EMPLOYEE'
  LIMIT 1;

  mapped_type := CASE
    WHEN LOWER(COALESCE(NEW.employment_type, 'permanent')) = 'permanent' THEN 'PERMANENT'
    ELSE 'FIXED_TERM'
  END;

  INSERT INTO staff_contracts (
    school_id, staff_id, salary_structure_id, contract_type, effective_from,
    fee_basis, paye_enabled, napsa_enabled, nhima_enabled,
    classification_reason, classification_reviewed_at
  )
  VALUES (
    NEW.school_id, NEW.id, structure_id, mapped_type,
    COALESCE(NEW.employment_date, CURRENT_DATE), 'FLAT', TRUE, TRUE, TRUE,
    'Default employee contract created with staff profile. Reclassify only after reviewing the actual working relationship.',
    NOW()
  )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_staff_default_contract ON staff;
CREATE TRIGGER trg_staff_default_contract
AFTER INSERT ON staff
FOR EACH ROW EXECUTE FUNCTION create_default_staff_contract();

ALTER TABLE payroll_variable_earnings
  ADD COLUMN IF NOT EXISTS contract_fee_amount DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (contract_fee_amount >= 0),
  ADD COLUMN IF NOT EXISTS contract_hours DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (contract_hours >= 0),
  ADD COLUMN IF NOT EXISTS contract_hourly_rate DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (contract_hourly_rate >= 0),
  ADD COLUMN IF NOT EXISTS contract_reimbursements DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (contract_reimbursements >= 0),
  ADD COLUMN IF NOT EXISTS stipend_amount DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (stipend_amount >= 0);

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS contract_type VARCHAR(20) NOT NULL DEFAULT 'PERMANENT',
  ADD COLUMN IF NOT EXISTS salary_structure_code VARCHAR(40) NOT NULL DEFAULT 'STANDARD_EMPLOYEE',
  ADD COLUMN IF NOT EXISTS contract_fee_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contract_hours DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contract_hourly_rate DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contract_reimbursements DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stipend_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS paye_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS napsa_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS nhima_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS wht_rate DECIMAL(5,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS withholding_tax DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contract_snapshot JSONB;

CREATE TABLE IF NOT EXISTS payroll_payment_batches (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  payroll_run_id UUID NOT NULL UNIQUE REFERENCES payroll_runs(id) ON DELETE CASCADE,
  status VARCHAR(16) NOT NULL DEFAULT 'APPROVED'
    CHECK (status IN ('APPROVED','PAID','REVERSED')),
  currency CHAR(3) NOT NULL DEFAULT 'ZMW',
  item_count INTEGER NOT NULL DEFAULT 0,
  total_net_pay DECIMAL(14,2) NOT NULL DEFAULT 0,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payroll_payment_batch_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  batch_id UUID NOT NULL REFERENCES payroll_payment_batches(id) ON DELETE CASCADE,
  payroll_item_id UUID NOT NULL REFERENCES payroll_items(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
  payee_name VARCHAR(200) NOT NULL,
  bank_name VARCHAR(100),
  bank_account VARCHAR(80),
  net_pay DECIMAL(12,2) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'APPROVED'
    CHECK (status IN ('APPROVED','PAID','FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, payroll_item_id)
);
CREATE INDEX IF NOT EXISTS idx_payroll_payment_batch_items_status
  ON payroll_payment_batch_items (batch_id, status, net_pay);

COMMENT ON TABLE staff_contracts IS
  'Dated contract classifications and statutory flags. A short-term employee contract remains an employee contract; contractor classification requires an explicit independent-relationship review.';
COMMENT ON TABLE payroll_payment_batches IS
  'Approved mixed employee and contractor disbursement batch. Bank EFT exports are filtered to approved positive net-pay rows.';
COMMENT ON TABLE payroll_payment_batch_items IS
  'Frozen bank-payee and net-pay snapshot captured when the payroll run is approved.';
