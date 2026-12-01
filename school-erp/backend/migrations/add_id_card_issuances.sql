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
