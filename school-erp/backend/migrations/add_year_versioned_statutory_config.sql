-- Year-versioned statutory payroll settings and immutable payroll-run snapshots.
-- 2026 and provisional 2027 schedules are seeded per school; admins can update
-- future-year settings through the Payroll Rates panel without a code deployment.

ALTER TABLE payroll_statutory_config
  ADD COLUMN IF NOT EXISTS napsa_earnings_ceiling DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS nhima_basis VARCHAR(10) NOT NULL DEFAULT 'BASIC',
  ADD COLUMN IF NOT EXISTS sdl_rate DECIMAL(5,4) NOT NULL DEFAULT 0.0050,
  ADD COLUMN IF NOT EXISTS effective_from DATE,
  ADD COLUMN IF NOT EXISTS is_provisional BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'payroll_statutory_config_nhima_basis_check'
  ) THEN
    ALTER TABLE payroll_statutory_config
      ADD CONSTRAINT payroll_statutory_config_nhima_basis_check
      CHECK (nhima_basis IN ('BASIC', 'GROSS'));
  END IF;
END $$;

ALTER TABLE payroll_runs
  ADD COLUMN IF NOT EXISTS statutory_config_snapshot JSONB;

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS nhima_employee DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS nhima_employer DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS employer_sdl DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_employee_deductions DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_employer_statutory DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_cost_to_company DECIMAL(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS payroll_statutory_config_audit (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  tax_year INTEGER NOT NULL,
  previous_config JSONB,
  new_config JSONB NOT NULL,
  reason TEXT,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payroll_statutory_config_audit_year
  ON payroll_statutory_config_audit (school_id, tax_year, changed_at DESC);

UPDATE payroll_statutory_config
SET effective_from = COALESCE(effective_from, make_date(year, 1, 1)),
    nhima_basis = COALESCE(nhima_basis, 'BASIC'),
    sdl_rate = COALESCE(sdl_rate, 0.0050),
    napsa_earnings_ceiling = COALESCE(
      napsa_earnings_ceiling,
      CASE WHEN COALESCE(napsa_rate, 0) > 0
        THEN napsa_ceiling / napsa_rate ELSE 37236.00 END
    );

ALTER TABLE payroll_statutory_config
  ALTER COLUMN napsa_earnings_ceiling SET DEFAULT 37236.00,
  ALTER COLUMN napsa_earnings_ceiling SET NOT NULL;

-- Seed the 2026 statutory configuration without replacing any values already
-- customised by a school administrator.
INSERT INTO payroll_statutory_config
  (school_id, year, napsa_rate, napsa_ceiling, napsa_earnings_ceiling,
   nhima_rate, nhima_basis, sdl_rate, paye_bands, effective_from, is_provisional, notes)
SELECT s.id, 2026, 0.05, 1861.80, 37236.00, 0.01, 'BASIC', 0.0050,
       '[{"upTo":5100,"rate":0},{"upTo":7100,"rate":0.20},{"upTo":9200,"rate":0.30},{"upTo":null,"rate":0.37}]'::jsonb,
       DATE '2026-01-01', FALSE, '2026 statutory settings'
FROM schools s
ON CONFLICT (school_id, year) DO NOTHING;

-- 2027 thresholds use the fifth 39.5% band above K37,000. The K37,236 NAPSA
-- earnings ceiling and GROSS NHIMA basis are explicitly marked provisional.
INSERT INTO payroll_statutory_config
  (school_id, year, napsa_rate, napsa_ceiling, napsa_earnings_ceiling,
   nhima_rate, nhima_basis, sdl_rate, paye_bands, effective_from, is_provisional, notes)
SELECT s.id, 2027, 0.05, 1861.80, 37236.00, 0.01, 'GROSS', 0.0050,
       '[{"upTo":5100,"rate":0},{"upTo":7100,"rate":0.20},{"upTo":9200,"rate":0.30},{"upTo":37000,"rate":0.37},{"upTo":null,"rate":0.395}]'::jsonb,
       DATE '2027-01-01', TRUE,
       'Provisional 2027 settings. NAPSA earnings ceiling K37,236 is a placeholder pending the 2027 NAPSA notice; NHIMA GROSS basis is pending final guidance.'
FROM schools s
ON CONFLICT (school_id, year) DO NOTHING;

UPDATE payroll_statutory_config
SET effective_from = COALESCE(effective_from, make_date(year, 1, 1))
WHERE year >= 2027;

COMMENT ON COLUMN payroll_statutory_config.napsa_earnings_ceiling IS
  'Monthly gross earnings ceiling before applying the employee/employer NAPSA rate.';
COMMENT ON COLUMN payroll_statutory_config.nhima_basis IS
  'NHIMA contribution base: BASIC or GROSS.';
COMMENT ON COLUMN payroll_runs.statutory_config_snapshot IS
  'Frozen statutory configuration used to calculate this payroll run.';
