-- Add mutually-exclusive bank and mobile-money payout destinations to staff.
-- Existing staff are preserved as bank payees; no payout account is inferred from
-- their contact phone number.

ALTER TABLE staff
  ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20) NOT NULL DEFAULT 'BANK',
  ADD COLUMN IF NOT EXISTS mobile_money_provider VARCHAR(40),
  ADD COLUMN IF NOT EXISTS mobile_money_provider_other VARCHAR(80),
  ADD COLUMN IF NOT EXISTS mobile_money_number VARCHAR(30);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'staff_payment_method_check'
      AND conrelid = 'staff'::regclass
  ) THEN
    ALTER TABLE staff
      ADD CONSTRAINT staff_payment_method_check
      CHECK (payment_method IN ('BANK', 'MOBILE_MONEY'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'staff_mobile_money_provider_check'
      AND conrelid = 'staff'::regclass
  ) THEN
    ALTER TABLE staff
      ADD CONSTRAINT staff_mobile_money_provider_check
      CHECK (
        mobile_money_provider IS NULL
        OR mobile_money_provider IN (
          'AIRTEL_MONEY',
          'MTN_MOBILE_MONEY',
          'ZAMTEL_KWACHA',
          'OTHER'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'staff_payout_destination_check'
      AND conrelid = 'staff'::regclass
  ) THEN
    ALTER TABLE staff
      ADD CONSTRAINT staff_payout_destination_check
      CHECK (
        (
          payment_method = 'BANK'
          AND mobile_money_provider IS NULL
          AND mobile_money_provider_other IS NULL
          AND mobile_money_number IS NULL
        )
        OR
        (
          payment_method = 'MOBILE_MONEY'
          AND bank_name IS NULL
          AND bank_account IS NULL
          AND bank_branch IS NULL
          AND bank_branch_code IS NULL
          AND bank_sort_code IS NULL
          AND mobile_money_provider IS NOT NULL
          AND mobile_money_number IS NOT NULL
          AND (mobile_money_provider <> 'OTHER' OR NULLIF(BTRIM(mobile_money_provider_other), '') IS NOT NULL)
        )
      );
  END IF;
END $$;

-- Snapshot the selected payout route at payroll approval. Existing batch rows
-- default to BANK to preserve their original behavior.
ALTER TABLE payroll_payment_batch_items
  ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20) NOT NULL DEFAULT 'BANK',
  ADD COLUMN IF NOT EXISTS mobile_money_provider VARCHAR(40),
  ADD COLUMN IF NOT EXISTS mobile_money_provider_other VARCHAR(80),
  ADD COLUMN IF NOT EXISTS mobile_money_number VARCHAR(30);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'payroll_batch_item_payment_method_check'
      AND conrelid = 'payroll_payment_batch_items'::regclass
  ) THEN
    ALTER TABLE payroll_payment_batch_items
      ADD CONSTRAINT payroll_batch_item_payment_method_check
      CHECK (payment_method IN ('BANK', 'MOBILE_MONEY'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'payroll_batch_item_payout_destination_check'
      AND conrelid = 'payroll_payment_batch_items'::regclass
  ) THEN
    ALTER TABLE payroll_payment_batch_items
      ADD CONSTRAINT payroll_batch_item_payout_destination_check
      CHECK (
        (
          payment_method = 'BANK'
          AND mobile_money_provider IS NULL
          AND mobile_money_provider_other IS NULL
          AND mobile_money_number IS NULL
        )
        OR
        (
          payment_method = 'MOBILE_MONEY'
          AND bank_name IS NULL
          AND bank_account IS NULL
          AND bank_branch IS NULL
          AND bank_branch_code IS NULL
          AND bank_sort_code IS NULL
          AND mobile_money_provider IS NOT NULL
          AND mobile_money_number IS NOT NULL
          AND (mobile_money_provider <> 'OTHER' OR NULLIF(BTRIM(mobile_money_provider_other), '') IS NOT NULL)
        )
      );
  END IF;
END $$;
