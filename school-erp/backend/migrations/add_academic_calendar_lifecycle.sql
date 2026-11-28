-- Academic calendar lifecycle and structured three-term school years.
-- Future years cannot remain active merely because they were created most recently.
ALTER TABLE academic_years
  ADD COLUMN IF NOT EXISTS status VARCHAR(16),
  ADD COLUMN IF NOT EXISTS calendar_confirmed BOOLEAN NOT NULL DEFAULT FALSE;

WITH ranked_years AS (
  SELECT id, school_id, start_date, end_date,
    ROW_NUMBER() OVER (
      PARTITION BY school_id
      ORDER BY
        CASE WHEN CURRENT_DATE BETWEEN start_date AND end_date THEN 0 ELSE 1 END,
        CASE WHEN is_current = TRUE AND start_date <= CURRENT_DATE THEN 0 ELSE 1 END,
        start_date DESC,
        created_at DESC
    ) AS school_rank
  FROM academic_years
)
UPDATE academic_years ay
SET status = CASE
  WHEN ay.end_date < CURRENT_DATE THEN 'completed'
  WHEN ay.start_date > CURRENT_DATE THEN 'planned'
  WHEN ranked_years.school_rank = 1 AND CURRENT_DATE BETWEEN ay.start_date AND ay.end_date THEN 'active'
  ELSE 'planned'
END
FROM ranked_years
WHERE ranked_years.id = ay.id;

UPDATE academic_years SET status='planned' WHERE status IS NULL;
ALTER TABLE academic_years
  ALTER COLUMN status SET DEFAULT 'planned',
  ALTER COLUMN status SET NOT NULL;
ALTER TABLE academic_years
  DROP CONSTRAINT IF EXISTS academic_years_status_check;
ALTER TABLE academic_years
  ADD CONSTRAINT academic_years_status_check
  CHECK (status IN ('planned', 'active', 'completed'));

UPDATE academic_years SET is_current=(status='active');

ALTER TABLE terms ADD COLUMN IF NOT EXISTS term_number SMALLINT;

WITH numbered_terms AS (
  SELECT id, ROW_NUMBER() OVER (
    PARTITION BY academic_year_id ORDER BY start_date, name, id
  ) AS sequence_number
  FROM terms
)
UPDATE terms t
SET term_number = CASE
  WHEN substring(t.name FROM '([1-3])') IS NOT NULL
    THEN substring(t.name FROM '([1-3])')::SMALLINT
  WHEN numbered_terms.sequence_number <= 3
    THEN numbered_terms.sequence_number::SMALLINT
  ELSE NULL
END
FROM numbered_terms
WHERE numbered_terms.id=t.id AND t.term_number IS NULL;

ALTER TABLE terms
  DROP CONSTRAINT IF EXISTS terms_term_number_check;
ALTER TABLE terms
  ADD CONSTRAINT terms_term_number_check
  CHECK (term_number IS NULL OR term_number BETWEEN 1 AND 3);

CREATE UNIQUE INDEX IF NOT EXISTS uq_academic_years_one_active_per_school
  ON academic_years(school_id) WHERE is_current=TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_terms_year_term_number
  ON terms(academic_year_id, term_number) WHERE term_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_terms_year_dates
  ON terms(academic_year_id, start_date, end_date);

-- A legacy full-year term can overlap later terms. When more than one term
-- contains today's date, only the latest-starting applicable term is current.
WITH current_term_candidates AS (
  SELECT t.id,
    ROW_NUMBER() OVER (
      PARTITION BY t.academic_year_id
      ORDER BY t.start_date DESC, t.end_date ASC, t.term_number DESC, t.id
    ) AS current_rank
  FROM terms t
  JOIN academic_years ay ON ay.id=t.academic_year_id
  WHERE ay.status='active'
    AND CURRENT_DATE BETWEEN t.start_date AND t.end_date
)
UPDATE terms t
SET is_current=(c.current_rank=1)
FROM current_term_candidates c
WHERE c.id=t.id;

-- Enforce one current term at most per academic year.
UPDATE terms t
SET is_current=FALSE
WHERE t.is_current=TRUE
  AND NOT EXISTS (
    SELECT 1
    FROM terms newer
    WHERE newer.academic_year_id=t.academic_year_id
      AND newer.is_current=TRUE
      AND (newer.start_date>t.start_date
        OR (newer.start_date=t.start_date AND newer.term_number>t.term_number))
  );

CREATE UNIQUE INDEX IF NOT EXISTS uq_terms_one_current_per_year
  ON terms(academic_year_id) WHERE is_current=TRUE;
