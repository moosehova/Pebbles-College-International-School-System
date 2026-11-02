-- Adds the roles table that stores custom role definitions per school.
-- auth.js LEFT JOINs this table so a school can extend the built-in role set
-- with custom display names and portal mappings. An empty table is valid:
-- COALESCE(r.base_portal, u.role) falls back to the user's built-in role slug.
--
-- Run once against the database before deploying any release that includes
-- src/routes/roles.js or the COALESCE join in src/middleware/auth.js.

CREATE TABLE IF NOT EXISTS roles (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   UUID        NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  slug        TEXT        NOT NULL,
  label       TEXT        NOT NULL,
  base_portal TEXT        NOT NULL,
  is_system   BOOLEAN     NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (school_id, slug)
);

CREATE INDEX IF NOT EXISTS roles_school_id_idx ON roles(school_id);
