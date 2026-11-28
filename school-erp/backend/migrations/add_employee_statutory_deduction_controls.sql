-- Migration: Employee-level statutory deduction controls
--
-- SCOPE (initial release): NAPSA and NHIMA employee contributions only.
-- PAYE is never toggleable — it is an unconditional legal obligation.
-- Employer-side NAPSA and NHIMA contributions are always calculated at the
-- full statutory rate regardless of any employee exemption toggle.
-- Other statutory deductions (e.g. Workers' Compensation Fund) are not in scope
-- for this release.
--
-- ZRA NOTE: When an employee's NAPSA is toggled off, the system uses the full
-- gross as the PAYE taxable base (no NAPSA relief applied) on the basis that
-- the deduction is only deductible if actually paid.  The correct ZRA treatment
-- for a formal NAPSA exemption has not yet been confirmed in writing.  Do not
-- process this scenario in production until authoritative ZRA guidance is obtained.
--
-- All existing staff default to ON (backward-compatible).
-- Run: node migrations/run.js add_employee_statutory_deduction_controls.sql

BEGIN;

-- Table: one row per employee, tracks whether each statutory deduction applies
CREATE TABLE IF NOT EXISTS staff_statutory_overrides (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id         UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  napsa_enabled    BOOLEAN NOT NULL DEFAULT true,
  nhima_enabled    BOOLEAN NOT NULL DEFAULT true,
  updated_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT staff_statutory_overrides_staff_id_unique UNIQUE (staff_id)
);

-- Table: full audit trail of every change
CREATE TABLE IF NOT EXISTS staff_statutory_override_audit (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id         UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  deduction_type   TEXT NOT NULL CHECK (deduction_type IN ('napsa', 'nhima')),
  previous_value   BOOLEAN NOT NULL,
  new_value        BOOLEAN NOT NULL,
  changed_by       UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason           TEXT NOT NULL,
  changed_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ssoa_staff_id ON staff_statutory_override_audit (staff_id, changed_at DESC);

-- Backfill: insert ON defaults for every existing staff member (idempotent)
INSERT INTO staff_statutory_overrides (staff_id, napsa_enabled, nhima_enabled)
SELECT id, true, true
FROM staff
ON CONFLICT (staff_id) DO NOTHING;

COMMIT;
