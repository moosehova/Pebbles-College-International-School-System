-- Period-specific taxable variable emoluments for payroll.
-- These amounts are entered per employee and per payroll period, never copied
-- into the employee's permanent salary profile.
--
-- PAYE is calculated on gross salary + fixed allowances + all variable taxable
-- emoluments. Employee NAPSA/NHIMA are calculated independently after PAYE.

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS bonus DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS overtime DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS leave_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fees DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS other_taxable_emoluments DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS variable_earnings_total DECIMAL(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS payroll_variable_earnings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
  year SMALLINT NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  bonus DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  overtime DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (overtime >= 0),
  commission DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (commission >= 0),
  leave_pay DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (leave_pay >= 0),
  fees DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (fees >= 0),
  other_taxable_emoluments DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (other_taxable_emoluments >= 0),
  notes VARCHAR(500),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_payroll_variable_earnings_period UNIQUE (school_id, staff_id, month, year)
);

CREATE INDEX IF NOT EXISTS idx_payroll_variable_earnings_period
  ON payroll_variable_earnings (school_id, year, month);

CREATE TABLE IF NOT EXISTS payroll_variable_earnings_audit (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  month SMALLINT NOT NULL,
  year SMALLINT NOT NULL,
  previous_values JSONB,
  new_values JSONB NOT NULL,
  reason TEXT NOT NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payroll_variable_earnings_audit_period
  ON payroll_variable_earnings_audit (school_id, year, month, staff_id, changed_at DESC);
