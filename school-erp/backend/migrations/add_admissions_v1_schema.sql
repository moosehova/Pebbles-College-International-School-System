-- =====================================================
-- ADMISSIONS V1 SCHEMA
-- Phase 2: Parent-authenticated admissions platform
-- Additive only — no existing data or constraints removed
-- =====================================================

-- ── USERS: ensure name columns exist ───────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name VARCHAR(100);
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name  VARCHAR(100);

-- ── PARENTS: alternate contact ──────────────────────────
ALTER TABLE parents ADD COLUMN IF NOT EXISTS alternate_contact VARCHAR(100);

-- ── ADMISSIONS: extend with parent ownership and new fields ──
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS parent_user_id      UUID REFERENCES users(id);
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS application_reference VARCHAR(30);
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS nationality          VARCHAR(100);
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS previous_grade       VARCHAR(50);
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS previous_school_reason TEXT;
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS academic_year_target VARCHAR(20);
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS campus               VARCHAR(100);
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS preferred_start_date DATE;
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS declaration_accepted  BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS declaration_accepted_at TIMESTAMP;
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS stage                VARCHAR(30) NOT NULL DEFAULT 'pending';
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS submitted_at         TIMESTAMP;
ALTER TABLE admissions ADD COLUMN IF NOT EXISTS relationship_to_child VARCHAR(30);

-- Partial unique index: application_reference must be unique when non-null
-- (legacy rows with NULL reference are unaffected)
CREATE UNIQUE INDEX IF NOT EXISTS idx_admissions_reference
  ON admissions(application_reference)
  WHERE application_reference IS NOT NULL;

-- Stage check constraint (drop first to allow re-runs of migration)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'admissions_stage_check'
  ) THEN
    ALTER TABLE admissions ADD CONSTRAINT admissions_stage_check CHECK (
      stage IN (
        'draft','submitted','under_review','documents_required',
        'assessment_scheduled','assessment_completed','decision_pending',
        'approved','rejected','waitlisted','enrolment_pending','enrolled',
        'pending'
      )
    );
  END IF;
END$$;

-- Backfill stage for legacy rows: map existing status values
UPDATE admissions
SET stage = CASE
  WHEN status = 'approved'   THEN 'approved'
  WHEN status = 'rejected'   THEN 'rejected'
  WHEN status = 'waitlisted' THEN 'waitlisted'
  ELSE 'submitted'
END
WHERE (stage IS NULL OR stage = 'pending') AND applied_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_admissions_parent_user ON admissions(parent_user_id);
CREATE INDEX IF NOT EXISTS idx_admissions_stage ON admissions(school_id, stage);

-- ── SEQUENCES ───────────────────────────────────────────

-- Application reference sequence: start after the highest numeric suffix in
-- existing references (format: PCI-YYYY-NNNNNN). Using MAX of the actual suffix
-- prevents collisions when rows were deleted or the counter never started at 1.
CREATE SEQUENCE IF NOT EXISTS admission_ref_seq START 1;
SELECT setval(
  'admission_ref_seq',
  GREATEST(
    COALESCE(
      (SELECT MAX(CAST(SPLIT_PART(application_reference, '-', 3) AS INTEGER))
       FROM admissions
       WHERE application_reference ~ '^PCI-[0-9]+-[0-9]+$'),
      0
    ) + 1,
    1
  ),
  false
);

-- Student number sequence: use MAX of actual numeric suffix (format: STU-YYYY-NNNN)
-- rather than COUNT(*) so gaps from deletions cannot cause duplicate numbers.
CREATE SEQUENCE IF NOT EXISTS student_number_seq START 1;
SELECT setval(
  'student_number_seq',
  GREATEST(
    COALESCE(
      (SELECT MAX(CAST(SPLIT_PART(student_number, '-', 3) AS INTEGER))
       FROM students
       WHERE student_number ~ '^STU-[0-9]+-[0-9]+$'),
      0
    ) + 1,
    1
  ),
  false
);

-- ── EMAIL VERIFICATION TOKENS ───────────────────────────
CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   VARCHAR(64) NOT NULL,
  expires_at   TIMESTAMP NOT NULL,
  used_at      TIMESTAMP,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_evt_user ON email_verification_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_evt_hash ON email_verification_tokens(token_hash);

-- ── ADMISSION DOCUMENTS (private storage) ───────────────
CREATE TABLE IF NOT EXISTS admission_documents (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id        UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  admission_id     UUID NOT NULL REFERENCES admissions(id) ON DELETE CASCADE,
  parent_user_id   UUID NOT NULL REFERENCES users(id),
  doc_type         VARCHAR(50) NOT NULL DEFAULT 'other',
  original_filename TEXT NOT NULL,
  storage_path     TEXT NOT NULL,
  file_size        INTEGER,
  mime_type        VARCHAR(100),
  uploaded_at      TIMESTAMP NOT NULL DEFAULT NOW(),
  requested_by     UUID REFERENCES users(id),
  requested_at     TIMESTAMP,
  fulfilled_at     TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_adoc_admission ON admission_documents(admission_id);
CREATE INDEX IF NOT EXISTS idx_adoc_parent    ON admission_documents(parent_user_id);

-- ── ADMISSION ASSESSMENTS ───────────────────────────────
CREATE TABLE IF NOT EXISTS admission_assessments (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id          UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  admission_id       UUID NOT NULL REFERENCES admissions(id) ON DELETE CASCADE,
  scheduled_date     DATE NOT NULL,
  scheduled_time     TIME,
  location           VARCHAR(200),
  assigned_staff_id  UUID REFERENCES staff(id),
  attendance         VARCHAR(20),
  outcome            VARCHAR(20),
  notes              TEXT,
  created_by         UUID REFERENCES users(id),
  updated_by         UUID REFERENCES users(id),
  created_at         TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_aassess_admission ON admission_assessments(admission_id);

-- ── ADMISSION ACTIVITY LOG ──────────────────────────────
CREATE TABLE IF NOT EXISTS admission_activity (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id    UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  admission_id UUID NOT NULL REFERENCES admissions(id) ON DELETE CASCADE,
  action       VARCHAR(100) NOT NULL,
  actor_id     UUID REFERENCES users(id),
  actor_role   VARCHAR(30),
  note         TEXT,
  metadata     JSONB,
  created_at   TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_aactivity_admission ON admission_activity(admission_id);
CREATE INDEX IF NOT EXISTS idx_aactivity_created   ON admission_activity(admission_id, created_at DESC);

-- ── NOTIFICATIONS ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id            UUID REFERENCES schools(id) ON DELETE CASCADE,
  recipient_user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  type                 VARCHAR(50) NOT NULL,
  subject              TEXT,
  body                 TEXT,
  sent_at              TIMESTAMP,
  delivery_status      VARCHAR(20) NOT NULL DEFAULT 'pending',
  related_entity_type  VARCHAR(30),
  related_entity_id    UUID,
  created_at           TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notif_recipient
  ON notifications(recipient_user_id, created_at DESC);
