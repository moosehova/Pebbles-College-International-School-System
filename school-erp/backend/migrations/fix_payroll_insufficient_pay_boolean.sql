-- Correct a legacy text column that made the string "false" truthy in JavaScript.
-- Preserve explicit true/false values, normalize nulls to false, and enforce a real boolean.
ALTER TABLE payroll_items
  ALTER COLUMN insufficient_pay DROP DEFAULT;

ALTER TABLE payroll_items
  ALTER COLUMN insufficient_pay TYPE BOOLEAN
  USING CASE
    WHEN insufficient_pay IS NULL THEN FALSE
    WHEN lower(btrim(insufficient_pay::text)) IN ('true', 't', '1', 'yes', 'y') THEN TRUE
    WHEN lower(btrim(insufficient_pay::text)) IN ('false', 'f', '0', 'no', 'n', '') THEN FALSE
    ELSE (insufficient_pay::text)::BOOLEAN
  END;

ALTER TABLE payroll_items
  ALTER COLUMN insufficient_pay SET DEFAULT FALSE;

UPDATE payroll_items
SET insufficient_pay = FALSE
WHERE insufficient_pay IS NULL;

ALTER TABLE payroll_items
  ALTER COLUMN insufficient_pay SET NOT NULL;
