-- ============================================================
-- Migration: fix_payroll_types_and_loans
-- Idempotent — safe to run multiple times.
--
-- 1. Ensures payroll_items monetary columns are NUMERIC, not
--    character varying (which breaks SUM aggregation).
-- 2. Adds NHIMA columns to payroll_items if absent.
-- 3. Creates staff_loans and staff_loan_ledger tables.
-- 4. Adds nhima_rate to payroll_statutory_config if absent.
-- ============================================================

-- ── 1. Fix column types on payroll_items ───────────────────

DO $$
DECLARE
  col_type TEXT;
BEGIN
  -- gross_salary
  SELECT data_type INTO col_type FROM information_schema.columns
    WHERE table_name='payroll_items' AND column_name='gross_salary';
  IF col_type IN ('character varying','text','character') THEN
    -- Validate: reject rows where the value is not castable
    IF EXISTS (SELECT 1 FROM payroll_items WHERE TRIM(gross_salary::TEXT)!='' AND gross_salary::TEXT !~ '^-?[0-9]+(\.[0-9]+)?$') THEN
      RAISE EXCEPTION 'payroll_items.gross_salary contains non-numeric data; fix data before migrating';
    END IF;
    ALTER TABLE payroll_items ALTER COLUMN gross_salary TYPE DECIMAL(10,2) USING NULLIF(TRIM(gross_salary::TEXT),'')::DECIMAL;
    RAISE NOTICE 'Converted payroll_items.gross_salary to DECIMAL';
  END IF;

  -- net_salary
  SELECT data_type INTO col_type FROM information_schema.columns
    WHERE table_name='payroll_items' AND column_name='net_salary';
  IF col_type IN ('character varying','text','character') THEN
    IF EXISTS (SELECT 1 FROM payroll_items WHERE TRIM(net_salary::TEXT)!='' AND net_salary::TEXT !~ '^-?[0-9]+(\.[0-9]+)?$') THEN
      RAISE EXCEPTION 'payroll_items.net_salary contains non-numeric data; fix data before migrating';
    END IF;
    ALTER TABLE payroll_items ALTER COLUMN net_salary TYPE DECIMAL(10,2) USING NULLIF(TRIM(net_salary::TEXT),'')::DECIMAL;
    RAISE NOTICE 'Converted payroll_items.net_salary to DECIMAL';
  END IF;

  -- napsa_employee
  SELECT data_type INTO col_type FROM information_schema.columns
    WHERE table_name='payroll_items' AND column_name='napsa_employee';
  IF col_type IN ('character varying','text','character') THEN
    IF EXISTS (SELECT 1 FROM payroll_items WHERE TRIM(napsa_employee::TEXT)!='' AND napsa_employee::TEXT !~ '^-?[0-9]+(\.[0-9]+)?$') THEN
      RAISE EXCEPTION 'payroll_items.napsa_employee contains non-numeric data; fix data before migrating';
    END IF;
    ALTER TABLE payroll_items ALTER COLUMN napsa_employee TYPE DECIMAL(10,2) USING NULLIF(TRIM(napsa_employee::TEXT),'')::DECIMAL;
    RAISE NOTICE 'Converted payroll_items.napsa_employee to DECIMAL';
  END IF;

  -- paye_tax
  SELECT data_type INTO col_type FROM information_schema.columns
    WHERE table_name='payroll_items' AND column_name='paye_tax';
  IF col_type IN ('character varying','text','character') THEN
    IF EXISTS (SELECT 1 FROM payroll_items WHERE TRIM(paye_tax::TEXT)!='' AND paye_tax::TEXT !~ '^-?[0-9]+(\.[0-9]+)?$') THEN
      RAISE EXCEPTION 'payroll_items.paye_tax contains non-numeric data; fix data before migrating';
    END IF;
    ALTER TABLE payroll_items ALTER COLUMN paye_tax TYPE DECIMAL(10,2) USING NULLIF(TRIM(paye_tax::TEXT),'')::DECIMAL;
    RAISE NOTICE 'Converted payroll_items.paye_tax to DECIMAL';
  END IF;

  -- nhima_employee (may exist as varchar from a failed prior attempt)
  SELECT data_type INTO col_type FROM information_schema.columns
    WHERE table_name='payroll_items' AND column_name='nhima_employee';
  IF col_type IN ('character varying','text','character') THEN
    ALTER TABLE payroll_items ALTER COLUMN nhima_employee TYPE DECIMAL(10,2)
      USING CASE WHEN TRIM(nhima_employee::TEXT)='' OR nhima_employee IS NULL THEN 0
                 ELSE TRIM(nhima_employee::TEXT)::DECIMAL END;
    RAISE NOTICE 'Converted payroll_items.nhima_employee to DECIMAL';
  END IF;

  -- nhima_employer
  SELECT data_type INTO col_type FROM information_schema.columns
    WHERE table_name='payroll_items' AND column_name='nhima_employer';
  IF col_type IN ('character varying','text','character') THEN
    ALTER TABLE payroll_items ALTER COLUMN nhima_employer TYPE DECIMAL(10,2)
      USING CASE WHEN TRIM(nhima_employer::TEXT)='' OR nhima_employer IS NULL THEN 0
                 ELSE TRIM(nhima_employer::TEXT)::DECIMAL END;
    RAISE NOTICE 'Converted payroll_items.nhima_employer to DECIMAL';
  END IF;
END$$;

-- ── 2. Add NHIMA / loan columns if absent ──────────────────

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS nhima_employee   DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS nhima_employer   DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loan_deduction   DECIMAL(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS other_deductions DECIMAL(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS insufficient_pay BOOLEAN       DEFAULT FALSE;

-- ── 3. NHIMA rate in statutory config ──────────────────────

ALTER TABLE payroll_statutory_config
  ADD COLUMN IF NOT EXISTS nhima_rate DECIMAL(6,4) DEFAULT 0.01;

-- ── 4. Staff Loans & Salary Advances ───────────────────────

CREATE TABLE IF NOT EXISTS staff_loans (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id             UUID NOT NULL REFERENCES schools(id),
  staff_id              UUID NOT NULL REFERENCES staff(id),
  loan_type             TEXT NOT NULL DEFAULT 'loan',
  purpose               TEXT,
  principal_amount      DECIMAL(12,2) NOT NULL,
  disbursed_amount      DECIMAL(12,2),
  disbursement_date     DATE,
  repayment_start_year  INT,
  repayment_start_month INT,
  installment_amount    DECIMAL(12,2) NOT NULL,
  total_repaid          DECIMAL(12,2) NOT NULL DEFAULT 0,
  outstanding_balance   DECIMAL(12,2) NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending_disbursement',
  authorized_by         UUID REFERENCES users(id),
  authorization_ref     TEXT,
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by            UUID REFERENCES users(id),
  CONSTRAINT chk_loan_type   CHECK (loan_type IN ('loan','salary_advance')),
  CONSTRAINT chk_loan_status CHECK (status IN ('pending_disbursement','active','completed','suspended','cancelled'))
);

-- ── 5. Loan ledger ─────────────────────────────────────────

CREATE TABLE IF NOT EXISTS staff_loan_ledger (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id         UUID NOT NULL REFERENCES staff_loans(id),
  school_id       UUID NOT NULL,
  payroll_run_id  UUID REFERENCES payroll_runs(id),
  payroll_item_id UUID REFERENCES payroll_items(id) ON DELETE SET NULL,
  entry_type      TEXT NOT NULL,
  amount          DECIMAL(12,2) NOT NULL,
  balance_before  DECIMAL(12,2) NOT NULL,
  balance_after   DECIMAL(12,2) NOT NULL,
  notes           TEXT,
  reference       TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by      UUID REFERENCES users(id),
  CONSTRAINT chk_entry_type CHECK (entry_type IN ('disbursement','repayment','reversal','adjustment')),
  CONSTRAINT uq_payroll_item_loan UNIQUE (payroll_item_id, loan_id)
);
