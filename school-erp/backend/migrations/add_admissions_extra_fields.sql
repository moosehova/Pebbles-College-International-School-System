-- Adds fields referenced by admissions-parent.js that were missing from the
-- initial add_admissions_v1_schema.sql migration.
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS alternate_contact VARCHAR(100);
