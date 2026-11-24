-- ─── Phase 2.5B: Admissions Storage Reconciliation ──────────────────────────
--
-- Two new tables:
--   admission_reconciliation_runs    — one row per reconciliation scan
--   admission_reconciliation_findings — individual findings from a scan
--
-- Design notes:
--   * findings.storage_path is stored internally for DBA investigation but is
--     NEVER returned by any API endpoint (application code strips it explicitly).
--   * Partial unique indexes prevent duplicate pending findings for the same
--     underlying issue, enabling safe ON CONFLICT DO NOTHING on re-runs.
--   * Cascades from schools / runs ensure cleanup when parents are deleted.

-- ── Reconciliation runs ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS admission_reconciliation_runs (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    UUID        NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  run_by       UUID        NOT NULL REFERENCES users(id),
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  status       VARCHAR(20) NOT NULL DEFAULT 'running'
               CHECK (status IN ('running', 'completed', 'failed')),
  error_detail TEXT,
  summary      JSONB
);

CREATE INDEX IF NOT EXISTS idx_recon_runs_school
  ON admission_reconciliation_runs(school_id, started_at DESC);

-- ── Reconciliation findings ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS admission_reconciliation_findings (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      UUID        NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  run_id         UUID        NOT NULL REFERENCES admission_reconciliation_runs(id) ON DELETE CASCADE,
  finding_type   VARCHAR(30) NOT NULL
                 CHECK (finding_type IN (
                   'missing_file', 'unreferenced_file',
                   'orphan_record', 'storage_failure'
                 )),
  document_id    UUID        REFERENCES admission_documents(id) ON DELETE SET NULL,
  admission_id   UUID        REFERENCES admissions(id) ON DELETE SET NULL,
  orphan_id      UUID        REFERENCES admission_storage_orphans(id) ON DELETE SET NULL,
  storage_path   TEXT,       -- INTERNAL ONLY — never returned by any API endpoint
  detail         TEXT        NOT NULL,
  review_status  VARCHAR(20) NOT NULL DEFAULT 'pending'
                 CHECK (review_status IN ('pending', 'resolved', 'dismissed')),
  reviewed_by    UUID        REFERENCES users(id),
  reviewed_at    TIMESTAMPTZ,
  review_note    TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_recon_findings_school_type
  ON admission_reconciliation_findings(school_id, finding_type);
CREATE INDEX IF NOT EXISTS idx_recon_findings_school_status
  ON admission_reconciliation_findings(school_id, review_status);
CREATE INDEX IF NOT EXISTS idx_recon_findings_run
  ON admission_reconciliation_findings(run_id);

-- Partial unique indexes for deduplication — prevent re-creating a pending
-- finding for the same underlying issue on a repeated reconciliation run.

CREATE UNIQUE INDEX IF NOT EXISTS idx_recon_findings_missing_no_dup
  ON admission_reconciliation_findings(document_id)
  WHERE finding_type = 'missing_file'
    AND review_status = 'pending'
    AND document_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_recon_findings_orphan_no_dup
  ON admission_reconciliation_findings(orphan_id)
  WHERE finding_type = 'orphan_record'
    AND review_status = 'pending'
    AND orphan_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_recon_findings_unref_no_dup
  ON admission_reconciliation_findings(school_id, storage_path)
  WHERE finding_type = 'unreferenced_file'
    AND review_status = 'pending'
    AND storage_path IS NOT NULL;
