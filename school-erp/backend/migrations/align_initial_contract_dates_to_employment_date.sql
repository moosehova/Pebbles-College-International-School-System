-- Repair first-and-only staff contract records whose hire dates were not
-- populated when the contract backfill ran. The migration-day effective date
-- must not cause long-serving employees to be prorated as recent starters.
--
-- The repair is deliberately narrow:
--   * current contract only;
--   * employee has a recorded original employment_date;
--   * there is exactly one contract version for that employee;
--   * effective_from still equals the contract row's insertion date;
--   * no approved payroll period exists between hire date and wrong date.
--
-- Every correction is written to the staff contract audit trail before update.
WITH candidates AS (
  SELECT
    sc.id,
    sc.school_id,
    sc.staff_id,
    sc.created_by,
    to_jsonb(sc) AS previous_contract,
    to_jsonb(sc) || jsonb_build_object('effective_from', s.employment_date) AS corrected_contract
  FROM staff_contracts sc
  JOIN staff s ON s.id=sc.staff_id AND s.school_id=sc.school_id
  WHERE sc.is_current=true
    AND s.employment_date IS NOT NULL
    AND sc.effective_from=sc.created_at::date
    AND sc.effective_from<>s.employment_date
    AND (
      SELECT COUNT(*)
      FROM staff_contracts history
      WHERE history.school_id=sc.school_id
        AND history.staff_id=sc.staff_id
    )=1
    AND NOT EXISTS (
      SELECT 1
      FROM payroll_runs pr
      WHERE pr.school_id=sc.school_id
        AND pr.status IN ('processed','paid')
        AND make_date(pr.year,pr.month,1) >= date_trunc('month',s.employment_date)::date
        AND make_date(pr.year,pr.month,1) < date_trunc('month',sc.effective_from)::date
    )
)
INSERT INTO staff_contract_audit
  (school_id, staff_id, staff_contract_id, previous_contract, new_contract, reason, changed_by)
SELECT
  school_id,
  staff_id,
  id,
  previous_contract,
  corrected_contract,
  'Data repair: initial contract effective date aligned with the original employment date to correct payroll proration.',
  created_by
FROM candidates;

UPDATE staff_contracts sc
SET effective_from=s.employment_date,
    updated_at=NOW()
FROM staff s
WHERE s.id=sc.staff_id
  AND s.school_id=sc.school_id
  AND sc.is_current=true
  AND s.employment_date IS NOT NULL
  AND sc.effective_from=sc.created_at::date
  AND sc.effective_from<>s.employment_date
  AND (
    SELECT COUNT(*)
    FROM staff_contracts history
    WHERE history.school_id=sc.school_id
      AND history.staff_id=sc.staff_id
  )=1
  AND NOT EXISTS (
    SELECT 1
    FROM payroll_runs pr
    WHERE pr.school_id=sc.school_id
      AND pr.status IN ('processed','paid')
      AND make_date(pr.year,pr.month,1) >= date_trunc('month',s.employment_date)::date
      AND make_date(pr.year,pr.month,1) < date_trunc('month',sc.effective_from)::date
  );
