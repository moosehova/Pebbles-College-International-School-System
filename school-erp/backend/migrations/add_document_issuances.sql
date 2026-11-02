-- Creates the document_issuances table used to issue and verify school documents
-- (payslips, receipts, invoices) via a QR code.
--
-- Each document download creates one idempotent issuance record with a random
-- 64-hex token. The public /verify/:token endpoint uses the token to return a
-- verification status without exposing salary or identity data.
--
-- source_id references the originating record (payroll_items, fee_payments,
-- fee_invoices). It is not a formal FK because it spans multiple tables.
-- version + UNIQUE(school_id, document_type, source_id, version) supports future
-- re-issuance (supersede-and-reissue) without breaking existing QR links.
--
-- Run once against the database before deploying any release that includes
-- src/utils/documentIssuance.js or src/routes/public.js (/verify).

CREATE TABLE IF NOT EXISTS document_issuances (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       UUID        NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  document_type   TEXT        NOT NULL,
  source_id       UUID        NOT NULL,
  document_number TEXT        NOT NULL,
  version         INTEGER     NOT NULL DEFAULT 1,
  issued_by       UUID        REFERENCES users(id) ON DELETE SET NULL,
  token           TEXT        NOT NULL UNIQUE,
  snapshot        JSONB       NOT NULL DEFAULT '{}',
  status          TEXT        NOT NULL DEFAULT 'active'
                              CHECK (status IN ('active', 'revoked', 'superseded')),
  issued_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (school_id, document_type, source_id, version)
);

CREATE INDEX IF NOT EXISTS document_issuances_token_idx  ON document_issuances(token);
CREATE INDEX IF NOT EXISTS document_issuances_source_idx ON document_issuances(source_id);
CREATE INDEX IF NOT EXISTS document_issuances_school_idx ON document_issuances(school_id);
