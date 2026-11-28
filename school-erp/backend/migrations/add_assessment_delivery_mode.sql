-- Let parents choose an in-person or online admissions assessment.
-- Online joining details are entered by authorised school staff after booking.
ALTER TABLE admission_assessments
  ADD COLUMN IF NOT EXISTS delivery_mode VARCHAR(20) NOT NULL DEFAULT 'in_person',
  ADD COLUMN IF NOT EXISTS meeting_url TEXT,
  ADD COLUMN IF NOT EXISTS meeting_instructions TEXT;

ALTER TABLE admission_assessments
  DROP CONSTRAINT IF EXISTS admission_assessments_delivery_mode_check;

ALTER TABLE admission_assessments
  ADD CONSTRAINT admission_assessments_delivery_mode_check
  CHECK (delivery_mode IN ('in_person', 'online'));

ALTER TABLE admission_assessments
  DROP CONSTRAINT IF EXISTS admission_assessments_online_meeting_url_check;

ALTER TABLE admission_assessments
  ADD CONSTRAINT admission_assessments_online_meeting_url_check
  CHECK (
    (delivery_mode = 'in_person' AND meeting_url IS NULL)
    OR delivery_mode = 'online'
  );

CREATE INDEX IF NOT EXISTS idx_admission_assessments_delivery_mode
  ON admission_assessments(school_id, delivery_mode, scheduled_date);
