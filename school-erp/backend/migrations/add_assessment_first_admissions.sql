-- Assessment-first admissions workflow.
-- Existing applications remain pending and receive an assessment state of not_scheduled.
ALTER TABLE admissions
  ADD COLUMN IF NOT EXISTS assessment_status VARCHAR(20) NOT NULL DEFAULT 'not_scheduled',
  ADD COLUMN IF NOT EXISTS assessment_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS assessment_notes TEXT,
  ADD COLUMN IF NOT EXISTS assessment_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS assessment_updated_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS document_token_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS document_token_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS documents_submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS documents_reviewed_at TIMESTAMPTZ;

ALTER TABLE admissions
  DROP CONSTRAINT IF EXISTS admissions_assessment_status_check;

ALTER TABLE admissions
  ADD CONSTRAINT admissions_assessment_status_check
  CHECK (assessment_status IN ('not_scheduled', 'scheduled', 'passed', 'failed'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_admissions_document_token_hash
  ON admissions(document_token_hash)
  WHERE document_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS admission_documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  admission_id UUID NOT NULL REFERENCES admissions(id) ON DELETE CASCADE,
  document_type VARCHAR(50) NOT NULL,
  storage_key TEXT NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  size_bytes INTEGER NOT NULL,
  review_status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending', 'accepted', 'rejected')),
  review_notes TEXT,
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admission_documents_admission
  ON admission_documents(school_id, admission_id, uploaded_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_admission_documents_type
  ON admission_documents(admission_id, document_type);
