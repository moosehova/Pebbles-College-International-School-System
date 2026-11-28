-- Distinguish verified registration payments from the final class-placement step.
-- Existing stages and rows are preserved.
ALTER TABLE admissions DROP CONSTRAINT IF EXISTS admissions_stage_check;
ALTER TABLE admissions ADD CONSTRAINT admissions_stage_check CHECK (
  stage IN (
    'draft','enquiry','submitted','under_review','documents_required',
    'assessment_invited','assessment_scheduled','assessment_completed',
    'decision_pending','approved','rejected','waitlisted',
    'registration_pending','enrolment_pending','class_placement_pending',
    'enrolled','pending'
  )
);
