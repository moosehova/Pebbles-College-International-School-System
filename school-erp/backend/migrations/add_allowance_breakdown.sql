-- Adds per-type allowance columns to staff and payroll_items.
-- Run once against the production database before deploying the matching backend release.

ALTER TABLE staff
  ADD COLUMN IF NOT EXISTS housing_allowance       DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS transport_allowance     DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS responsibility_allowance DECIMAL(10,2) DEFAULT 0;

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS housing_allowance       DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS transport_allowance     DECIMAL(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS responsibility_allowance DECIMAL(10,2) DEFAULT 0;
