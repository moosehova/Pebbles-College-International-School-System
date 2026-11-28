-- =====================================================
-- Phase 2.5A Corrections
-- 1. Composite tenant integrity: enforce school_id/admission_id consistency
--    via composite unique constraints and composite foreign keys.
-- 2. Canonical document type allowlist: CHECK constraints on doc_type columns.
-- Additive only — no existing data is rewritten or discarded.
-- =====================================================

-- ─── 1a. PREFLIGHT: detect cross-school integrity violations ─────────────────
-- Raises immediately if any mismatched rows exist so a DBA can review them
-- before the composite FK constraints are applied. Does NOT modify any data.

DO $$
DECLARE
  v_count INTEGER;
BEGIN
  -- admission_document_requests school_id must match the admission's school_id
  SELECT COUNT(*) INTO v_count
  FROM admission_document_requests adr
  JOIN admissions a ON a.id = adr.admission_id
  WHERE adr.school_id != a.school_id;

  IF v_count > 0 THEN
    RAISE EXCEPTION
      'Phase 2.5A corrections BLOCKED: % admission_document_requests row(s) '
      'have a school_id that does not match admissions.school_id. '
      'Fix or remove these rows before re-running this migration.',
      v_count;
  END IF;

  -- admission_documents school_id must match the admission's school_id
  SELECT COUNT(*) INTO v_count
  FROM admission_documents ad
  JOIN admissions a ON a.id = ad.admission_id
  WHERE ad.school_id != a.school_id;

  IF v_count > 0 THEN
    RAISE EXCEPTION
      'Phase 2.5A corrections BLOCKED: % admission_documents row(s) '
      'have a school_id that does not match admissions.school_id. '
      'Fix or remove these rows before re-running this migration.',
      v_count;
  END IF;

  -- fulfilled_doc_id must reference a document on the same admission and school
  SELECT COUNT(*) INTO v_count
  FROM admission_document_requests adr
  JOIN admission_documents ad ON ad.id = adr.fulfilled_doc_id
  WHERE adr.fulfilled_doc_id IS NOT NULL
    AND (ad.admission_id != adr.admission_id OR ad.school_id != adr.school_id);

  IF v_count > 0 THEN
    RAISE EXCEPTION
      'Phase 2.5A corrections BLOCKED: % admission_document_requests row(s) '
      'have a fulfilled_doc_id that references a document from a different '
      'admission or school. Fix or remove these rows before re-running.',
      v_count;
  END IF;
END$$;

-- ─── 1b. UNIQUE CONSTRAINTS needed as composite FK targets ───────────────────

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'admissions_school_id_id_key'
  ) THEN
    ALTER TABLE admissions
      ADD CONSTRAINT admissions_school_id_id_key UNIQUE (school_id, id);
  END IF;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'adoc_school_id_id_key'
  ) THEN
    ALTER TABLE admission_documents
      ADD CONSTRAINT adoc_school_id_id_key UNIQUE (school_id, id);
  END IF;
END$$;

-- Three-column unique needed so fulfilled_doc_id FK can include school+admission
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'adoc_school_admission_id_key'
  ) THEN
    ALTER TABLE admission_documents
      ADD CONSTRAINT adoc_school_admission_id_key UNIQUE (school_id, admission_id, id);
  END IF;
END$$;

-- ─── 1c. COMPOSITE FOREIGN KEYS ──────────────────────────────────────────────

-- admission_document_requests: (school_id, admission_id) must refer to the
-- same school's admission record — prevents cross-school request injection.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_adr_school_admission'
  ) THEN
    ALTER TABLE admission_document_requests
      ADD CONSTRAINT fk_adr_school_admission
      FOREIGN KEY (school_id, admission_id)
      REFERENCES admissions(school_id, id);
  END IF;
END$$;

-- admission_documents: (school_id, admission_id) must refer to the same
-- school's admission record.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_adoc_school_admission'
  ) THEN
    ALTER TABLE admission_documents
      ADD CONSTRAINT fk_adoc_school_admission
      FOREIGN KEY (school_id, admission_id)
      REFERENCES admissions(school_id, id);
  END IF;
END$$;

-- fulfilled_doc_id must reference a document belonging to the same admission
-- and school — prevents a request being fulfilled with an unrelated document.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_adr_fulfilled_doc_same_admission'
  ) THEN
    ALTER TABLE admission_document_requests
      ADD CONSTRAINT fk_adr_fulfilled_doc_same_admission
      FOREIGN KEY (school_id, admission_id, fulfilled_doc_id)
      REFERENCES admission_documents(school_id, admission_id, id);
  END IF;
END$$;

-- ─── 2. CANONICAL DOCUMENT TYPE ALLOWLIST ────────────────────────────────────

-- admission_document_requests: always a new table from Phase 2.5A — no legacy rows.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'adr_doc_type_check'
  ) THEN
    ALTER TABLE admission_document_requests
      ADD CONSTRAINT adr_doc_type_check
      CHECK (doc_type IN (
        'birth_certificate','passport','national_id','school_report',
        'immunization_record','guardian_id','utility_bill',
        'recommendation_letter','other'
      ));
  END IF;
END$$;

-- admission_documents: existed before Phase 2.5A — check for legacy violations
-- before applying. Fails transactionally if unsupported values are present so
-- the migration stays pending and retries on next startup; a DBA must fix the
-- offending rows first, then re-run.
DO $$
DECLARE
  v_count  INTEGER;
  v_values TEXT;
BEGIN
  SELECT COUNT(*), STRING_AGG(DISTINCT doc_type, ', ' ORDER BY doc_type)
  INTO   v_count, v_values
  FROM   admission_documents
  WHERE  doc_type NOT IN (
    'birth_certificate','passport','national_id','school_report',
    'immunization_record','guardian_id','utility_bill',
    'recommendation_letter','other'
  );

  IF v_count > 0 THEN
    RAISE EXCEPTION
      'Phase 2.5A corrections BLOCKED: % admission_documents row(s) have '
      'unsupported doc_type values: [%]. Fix or remove these rows and '
      're-run this migration.',
      v_count, v_values;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'adoc_doc_type_check'
    ) THEN
      ALTER TABLE admission_documents
        ADD CONSTRAINT adoc_doc_type_check
        CHECK (doc_type IN (
          'birth_certificate','passport','national_id','school_report',
          'immunization_record','guardian_id','utility_bill',
          'recommendation_letter','other'
        ));
    END IF;
  END IF;
END$$;
