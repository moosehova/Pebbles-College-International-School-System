-- Capture the earliest WHT tax point date for each contractor payment.
-- The remittance deadline is the 14th of the following month, calculated
-- from this date rather than inferred from the payroll period.
ALTER TABLE payroll_variable_earnings
  ADD COLUMN IF NOT EXISTS wht_tax_point_date DATE;

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS wht_tax_point_date DATE;

COMMENT ON COLUMN payroll_variable_earnings.wht_tax_point_date IS
  'Earliest WHT tax point date: payment, accrual or date the payment becomes due.';
COMMENT ON COLUMN payroll_items.wht_tax_point_date IS
  'WHT tax point date frozen into the approved payroll item.';
