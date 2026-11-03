-- Payroll: NHIMA statutory deduction + loan deductions per payroll item
ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS nhima_employee   DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS nhima_employer   DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loan_deduction   DECIMAL(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS other_deductions DECIMAL(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS insufficient_pay BOOLEAN       DEFAULT FALSE;

-- NHIMA rate in statutory config (default 1% = 0.01)
ALTER TABLE payroll_statutory_config
  ADD COLUMN IF NOT EXISTS nhima_rate DECIMAL(6,4) DEFAULT 0.01;

-- Staff Loans & Salary Advances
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

-- Immutable ledger — every balance change is a new row
-- ON DELETE SET NULL so deleting draft payroll_items (on regeneration) does not
-- destroy historical ledger entries; payroll_run_id still links them to the run.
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
  -- Idempotency guard: one payroll repayment entry per (item, loan) pair.
  -- NULL payroll_item_id (after item deletion) is excluded from this constraint
  -- since PostgreSQL UNIQUE indexes treat NULLs as distinct.
  CONSTRAINT uq_payroll_item_loan UNIQUE (payroll_item_id, loan_id)
);
