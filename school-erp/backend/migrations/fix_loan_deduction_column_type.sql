-- ============================================================
-- Migration: fix_loan_deduction_column_type
-- Idempotent — safe to run multiple times.
--
-- payroll_items.loan_deduction was added as character varying
-- by an earlier migration. This converts it to DECIMAL(12,2)
-- so numeric comparisons and aggregations work correctly.
-- ============================================================

DO $$
DECLARE
  col_type TEXT;
BEGIN
  SELECT data_type INTO col_type FROM information_schema.columns
    WHERE table_name='payroll_items' AND column_name='loan_deduction';
  IF col_type IN ('character varying','text','character') THEN
    IF EXISTS (
      SELECT 1 FROM payroll_items
      WHERE loan_deduction IS NOT NULL
        AND TRIM(loan_deduction) != ''
        AND loan_deduction !~ '^-?[0-9]+(\.[0-9]+)?$'
    ) THEN
      RAISE EXCEPTION 'payroll_items.loan_deduction contains non-numeric data; fix data before migrating';
    END IF;
    ALTER TABLE payroll_items ALTER COLUMN loan_deduction TYPE DECIMAL(12,2)
      USING CASE
        WHEN loan_deduction IS NULL OR TRIM(loan_deduction) = '' THEN 0
        ELSE TRIM(loan_deduction)::DECIMAL
      END;
    RAISE NOTICE 'Converted payroll_items.loan_deduction to DECIMAL(12,2)';
  END IF;
END$$;
