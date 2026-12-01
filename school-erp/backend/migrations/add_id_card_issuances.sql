CREATE TABLE IF NOT EXISTS id_card_issuances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('student','staff')),
  entity_id UUID NOT NULL,
  card_number TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  issued_by UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS id_card_issuances_lookup_idx ON id_card_issuances(school_id,entity_type,entity_id,issued_at DESC);
CREATE INDEX IF NOT EXISTS id_card_issuances_token_idx ON id_card_issuances(token);
CREATE UNIQUE INDEX IF NOT EXISTS id_card_one_active_per_person_idx
 ON id_card_issuances(school_id,entity_type,entity_id) WHERE status='active';

-- Automatically invalidate active cards when the underlying person becomes inactive.
CREATE OR REPLACE FUNCTION revoke_inactive_person_id_cards() RETURNS TRIGGER AS $$
DECLARE should_revoke BOOLEAN := FALSE;
BEGIN
  IF TG_TABLE_NAME = 'students' THEN
    should_revoke := NEW.is_active = FALSE;
  ELSIF TG_TABLE_NAME = 'staff' THEN
    should_revoke := NEW.is_active = FALSE OR UPPER(COALESCE(NEW.employment_status,'')) = 'SEPARATED';
  END IF;
  IF should_revoke THEN
    UPDATE id_card_issuances
      SET status='revoked', revoked_at=COALESCE(revoked_at,NOW())
      WHERE entity_type=TG_ARGV[0] AND entity_id=NEW.id AND status='active';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS students_revoke_id_cards_on_archive ON students;
CREATE TRIGGER students_revoke_id_cards_on_archive
AFTER UPDATE OF is_active ON students
FOR EACH ROW EXECUTE FUNCTION revoke_inactive_person_id_cards('student');

DROP TRIGGER IF EXISTS staff_revoke_id_cards_on_separation ON staff;
CREATE TRIGGER staff_revoke_id_cards_on_separation
AFTER UPDATE OF is_active, employment_status ON staff
FOR EACH ROW EXECUTE FUNCTION revoke_inactive_person_id_cards('staff');
