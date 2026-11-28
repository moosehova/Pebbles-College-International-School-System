-- Admissions enquiry, assessment and registration fee workflow.
-- Additive migration. Existing admissions and payment records are not modified.
ALTER TABLE admissions
  ADD COLUMN IF NOT EXISTS assessment_invited_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS registration_offered_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS registration_completed_at TIMESTAMP;

-- Expand the workflow vocabulary while preserving all existing stage values.
ALTER TABLE admissions DROP CONSTRAINT IF EXISTS admissions_stage_check;
ALTER TABLE admissions ADD CONSTRAINT admissions_stage_check CHECK (
  stage IN (
    'draft','enquiry','submitted','under_review','documents_required',
    'assessment_invited','assessment_scheduled','assessment_completed',
    'decision_pending','approved','rejected','waitlisted',
    'registration_pending','enrolment_pending','enrolled','pending'
  )
);

CREATE TABLE IF NOT EXISTS admission_fee_payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  admission_id UUID NOT NULL REFERENCES admissions(id) ON DELETE CASCADE,
  fee_type VARCHAR(30) NOT NULL CHECK (fee_type IN ('assessment','registration')),
  amount_due NUMERIC(12,2) NOT NULL CHECK (amount_due > 0),
  amount_paid NUMERIC(12,2) NOT NULL CHECK (amount_paid >= 0),
  currency VARCHAR(3) NOT NULL DEFAULT 'ZMW',
  payment_method VARCHAR(30) CHECK (payment_method IN ('cash','airtel_money','mtn_momo','zamtel_kwacha','bank_transfer','other')),
  transaction_reference VARCHAR(120),
  paid_at TIMESTAMP,
  receipt_number VARCHAR(80),
  receipt_storage_path TEXT,
  verification_status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending','verified','rejected')),
  verified_by UUID REFERENCES users(id),
  verified_at TIMESTAMP,
  rejection_reason TEXT,
  recorded_by UUID REFERENCES users(id),
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  CHECK (amount_paid <= amount_due)
);

CREATE INDEX IF NOT EXISTS idx_admission_fee_payment_admission
  ON admission_fee_payments(school_id, admission_id, fee_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admission_fee_payment_status
  ON admission_fee_payments(school_id, verification_status, created_at DESC);

-- Prevent multiple verified payment rows for the same fee on one admission.
CREATE UNIQUE INDEX IF NOT EXISTS idx_admission_fee_one_verified
  ON admission_fee_payments(admission_id, fee_type)
  WHERE verification_status = 'verified';

CREATE INDEX IF NOT EXISTS idx_admissions_assessment_invited
  ON admissions(school_id, assessment_invited_at)
  WHERE assessment_invited_at IS NOT NULL;
