-- Synchronise student_number_seq with any existing student records.
--
-- Background
-- ──────────
-- student_number_seq is used by the admission-approval route to generate
-- student numbers atomically.  The direct staff-entry route (POST /api/students)
-- previously used a MAX(student_number)+1 query instead, so the sequence and
-- the actual highest student number could diverge.  This migration advances
-- the sequence to safely above every existing student_number so that all
-- subsequent student creation — through either path — uses nextval() exclusively.
--
-- Format: STU-YYYY-NNNN  (e.g. STU-2026-0042)
-- The sequence is global — it is never reset per year.  When the year changes,
-- nextval() keeps incrementing so STU-2025-0149 is followed by STU-2026-0150,
-- guaranteeing uniqueness across all years.  Existing numbers are preserved.
--
-- Year-change safety
-- ──────────────────
-- regexp_match(student_number, '-(\d+)$') extracts the trailing NNNN part for
-- every row regardless of which year prefix it carries.  MAX across all years
-- gives the global high-water mark.  New numbers will always be above that
-- mark, so there can be no collision with records from any previous year.
--
-- Safety
-- ──────
-- setval(name, val) with two arguments sets is_called=true, so the NEXT call to
-- nextval() will return val+1.  The DO block is a no-op when the sequence is
-- already ahead of all existing numbers.  No student records are modified.
-- Running this migration more than once is safe (IF NOT EXISTS on schema_migrations
-- prevents replay; and the DO block itself is idempotent).

DO $$
DECLARE
  max_num  BIGINT;
  curr_val BIGINT;
BEGIN
  -- Highest trailing NNNN across ALL student records regardless of year prefix.
  -- regexp_match returns NULL for rows that don't match STU-YYYY-NNNN; those are
  -- safely ignored via COALESCE.
  SELECT COALESCE(MAX((regexp_match(student_number, '-(\d+)$'))[1]::bigint), 0)
    INTO max_num FROM students;

  -- Last value the sequence issued (last_value is always set, even before first use)
  SELECT last_value INTO curr_val FROM student_number_seq;

  -- Only advance if the sequence is behind the existing data
  IF max_num >= curr_val THEN
    PERFORM setval('student_number_seq', max_num);
    RAISE NOTICE 'student_number_seq advanced from % to %', curr_val, max_num;
  ELSE
    RAISE NOTICE 'student_number_seq already ahead (curr=%, max_existing=%); no change', curr_val, max_num;
  END IF;
END $$;
