-- Employee lifecycle and period-aware payroll proration.
ALTER TABLE staff
  ADD COLUMN IF NOT EXISTS contract_end_date DATE,
  ADD COLUMN IF NOT EXISTS employment_status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS notice_date DATE,
  ADD COLUMN IF NOT EXISTS last_working_date DATE,
  ADD COLUMN IF NOT EXISTS separation_date DATE,
  ADD COLUMN IF NOT EXISTS separation_reason VARCHAR(40),
  ADD COLUMN IF NOT EXISTS rehire_eligible BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE staff
SET employment_status = CASE
  WHEN is_active = FALSE THEN 'SEPARATED'
  WHEN employment_date IS NOT NULL AND employment_date > CURRENT_DATE THEN 'PENDING'
  ELSE 'ACTIVE'
END
WHERE employment_status IS NULL OR employment_status = 'ACTIVE';

ALTER TABLE staff
  DROP CONSTRAINT IF EXISTS staff_employment_status_check;
ALTER TABLE staff
  ADD CONSTRAINT staff_employment_status_check
  CHECK (employment_status IN ('PENDING','ACTIVE','NOTICE','SEPARATED'));

ALTER TABLE staff
  DROP CONSTRAINT IF EXISTS staff_employment_dates_check;
ALTER TABLE staff
  ADD CONSTRAINT staff_employment_dates_check
  CHECK (
    (employment_date IS NULL OR last_working_date IS NULL OR last_working_date >= employment_date)
    AND (employment_date IS NULL OR contract_end_date IS NULL OR contract_end_date >= employment_date)
  );

CREATE INDEX IF NOT EXISTS idx_staff_employment_eligibility
  ON staff (school_id, employment_date, last_working_date, is_active);

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS employment_paid_days INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS employment_period_days INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS employment_proration_factor NUMERIC(9,6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS employment_proration_method VARCHAR(30) NOT NULL DEFAULT 'CALENDAR_DAYS',
  ADD COLUMN IF NOT EXISTS employment_proration_applied BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS employment_period_start_date DATE,
  ADD COLUMN IF NOT EXISTS employment_period_end_date DATE,
  ADD COLUMN IF NOT EXISTS employment_final_period BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE payroll_items
SET employment_paid_days = 0,
    employment_period_days = 0,
    employment_proration_factor = 1,
    employment_proration_method = 'LEGACY_FULL_PERIOD'
WHERE employment_period_days = 0;
