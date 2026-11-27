-- =====================================================
-- Phase 2.5A schema
-- Section D: message isolation (admission_id column)
-- Section E: document requests + storage orphan log
-- Additive only — no existing data or constraints removed
-- =====================================================

-- Section D: nullable admission_id on messages table.
-- General portal messages (admission_id IS NULL) are isolated from
-- admission-scoped messages (admission_id IS NOT NULL).
ALTER TABLE messages ADD COLUMN IF NOT EXISTS admission_id UUID REFERENCES admissions(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_messages_admission
  ON messages(admission_id) WHERE admission_id IS NOT NULL;

-- Section E: Document requests — staff requests a specific document from a parent.
-- The partial unique index enforces at most one open request per admission + doc_type.
CREATE TABLE IF NOT EXISTS admission_document_requests (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        UUID        NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  admission_id     UUID        NOT NULL REFERENCES admissions(id) ON DELETE CASCADE,
  doc_type         VARCHAR(50) NOT NULL,
  status           VARCHAR(20) NOT NULL DEFAULT 'open'
                                CHECK (status IN ('open', 'fulfilled', 'cancelled')),
  requested_by     UUID        NOT NULL REFERENCES users(id),
  requested_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  fulfilled_at     TIMESTAMPTZ,
  fulfilled_doc_id UUID        REFERENCES admission_documents(id),
  cancelled_at     TIMESTAMPTZ,
  cancelled_by     UUID        REFERENCES users(id),
  note             TEXT
);

-- Partial unique: only one open request per admission + doc_type at a time.
CREATE UNIQUE INDEX IF NOT EXISTS idx_adr_one_open_per_type
  ON admission_document_requests(admission_id, doc_type)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS idx_adr_admission ON admission_document_requests(admission_id);
CREATE INDEX IF NOT EXISTS idx_adr_school    ON admission_document_requests(school_id);

-- Section E: Storage orphan log — durable record of files saved to external
-- storage whose corresponding DB INSERT was rolled back. Two-pass manual review:
-- an operator marks rows reviewed=true once the file is confirmed deleted.
CREATE TABLE IF NOT EXISTS admission_storage_orphans (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         UUID        REFERENCES schools(id) ON DELETE CASCADE,
  admission_id      UUID        REFERENCES admissions(id) ON DELETE SET NULL,
  storage_path      TEXT        NOT NULL,
  original_filename TEXT,
  mime_type         TEXT,
  file_size         INTEGER,
  error_detail      TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed          BOOLEAN     NOT NULL DEFAULT false,
  reviewed_at       TIMESTAMPTZ,
  reviewed_by       UUID        REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_orphans_unreviewed
  ON admission_storage_orphans(reviewed) WHERE reviewed = false;
