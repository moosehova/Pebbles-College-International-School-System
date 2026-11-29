-- Complete payroll detail for the October 2026 salary register.
-- Adds statutory identifiers, complete bank routing details, named allowances,
-- gratuity payment/accrual lines, and quantity-based contractor fees.

ALTER TABLE staff
  ADD COLUMN IF NOT EXISTS ssn_number VARCHAR(50),
  ADD COLUMN IF NOT EXISTS nhima_number VARCHAR(50),
  ADD COLUMN IF NOT EXISTS tpin VARCHAR(30),
  ADD COLUMN IF NOT EXISTS bank_branch VARCHAR(100),
  ADD COLUMN IF NOT EXISTS bank_branch_code VARCHAR(30),
  ADD COLUMN IF NOT EXISTS bank_sort_code VARCHAR(30),
  ADD COLUMN IF NOT EXISTS lunch_allowance DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS children_bus_care_allowance DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gratuity_opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE staff_contracts
  ADD COLUMN IF NOT EXISTS unit_label VARCHAR(32) NOT NULL DEFAULT 'unit',
  ADD COLUMN IF NOT EXISTS unit_rate DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE staff_contracts
  DROP CONSTRAINT IF EXISTS staff_contracts_fee_basis_check;
ALTER TABLE staff_contracts
  ADD CONSTRAINT staff_contracts_fee_basis_check
    CHECK (fee_basis IN ('FLAT','HOURLY','UNIT')),
  ADD CONSTRAINT staff_contracts_unit_rate_check
    CHECK (unit_rate >= 0),
  ADD CONSTRAINT staff_contracts_unit_label_check
    CHECK (length(trim(unit_label)) BETWEEN 1 AND 32);

ALTER TABLE payroll_variable_earnings
  ADD COLUMN IF NOT EXISTS gratuity DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (gratuity >= 0),
  ADD COLUMN IF NOT EXISTS gratuity_accrual DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (gratuity_accrual >= 0),
  ADD COLUMN IF NOT EXISTS contract_units DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (contract_units >= 0),
  ADD COLUMN IF NOT EXISTS contract_unit_rate DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (contract_unit_rate >= 0);

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS lunch_allowance DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS children_bus_care_allowance DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gratuity DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gratuity_accrual DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contract_units DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contract_unit_rate DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS contract_unit_label VARCHAR(32) NOT NULL DEFAULT 'unit';

ALTER TABLE payroll_payment_batch_items
  ADD COLUMN IF NOT EXISTS bank_branch VARCHAR(100),
  ADD COLUMN IF NOT EXISTS bank_branch_code VARCHAR(30),
  ADD COLUMN IF NOT EXISTS bank_sort_code VARCHAR(30);

CREATE INDEX IF NOT EXISTS idx_payroll_items_gratuity_period
  ON payroll_items (staff_id, payroll_run_id)
  WHERE gratuity_accrual > 0;

COMMENT ON COLUMN staff.gratuity_opening_balance IS
  'Gratuity balance brought forward before payroll history recorded in this system.';
COMMENT ON COLUMN payroll_items.gratuity IS
  'Gratuity paid in this payroll period and included in gross emoluments.';
COMMENT ON COLUMN payroll_items.gratuity_accrual IS
  'Employer gratuity accrual for this period, excluded from employee gross/net pay and included in cost-to-company.';
COMMENT ON COLUMN staff_contracts.fee_basis IS
  'FLAT for fixed fee, HOURLY for time-based services, UNIT for sessions or other counted units.';
