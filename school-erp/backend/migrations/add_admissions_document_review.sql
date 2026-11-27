-- Add a separate school-review state to each parent-uploaded admissions document.
-- Uploading a file fulfils the parent's upload action, but it is not school approval.
ALTER TABLE admission_documents
  ADD COLUMN IF NOT EXISTS review_status VARCHAR(20) NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS review_note TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'admission_documents_review_status_check'
  ) THEN
    ALTER TABLE admission_documents
      ADD CONSTRAINT admission_documents_review_status_check
      CHECK (review_status IN ('pending', 'approved', 'rejected'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_adoc_review_status
  ON admission_documents(school_id, admission_id, review_status);
