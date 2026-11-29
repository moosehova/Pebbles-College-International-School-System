-- Period-specific non-statutory deductions, with an auditable change history.
-- These amounts reduce employee net pay after statutory deductions and loans.
CREATE TABLE IF NOT EXISTS payroll_custom_deductions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
  year SMALLINT NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  amount DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_payroll_custom_deductions_period UNIQUE (school_id, staff_id, month, year)
);

CREATE INDEX IF NOT EXISTS idx_payroll_custom_deductions_period
  ON payroll_custom_deductions (school_id, year, month);

CREATE TABLE IF NOT EXISTS payroll_custom_deductions_audit (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
  year SMALLINT NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  previous_amount DECIMAL(12,2),
  new_amount DECIMAL(12,2) NOT NULL CHECK (new_amount >= 0),
  reason TEXT NOT NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payroll_custom_deductions_audit_period
  ON payroll_custom_deductions_audit (school_id, staff_id, year, month, changed_at DESC);

COMMENT ON TABLE payroll_custom_deductions IS
  'Monthly non-statutory employee deductions, separately tracked from statutory contributions and staff loans.';
