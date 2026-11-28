const router = require('express').Router();
const { body, validationResult } = require('express-validator');
const path = require('path');
const fs = require('fs');
const pool = require('../config/database');
const { findAcademicYearForTarget } = require('../utils/admissionsAcademicYear');
const { authenticate, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');
const { generateSignedDownloadUrl, FIREBASE_CONFIGURED } = require('../utils/storage');
const {
  notifyParentOfStageChange,
  notifyParentOfDecision,
  notifyParentOfPaymentReview,
  notifyParentOfAssessmentOutcome,
  notifyParentOfOnlineAssessmentDetails,
  notifyParentOfDocumentRequests,
  notifyParentOfDocumentReview,
} = require('../utils/admissionsNotifications');

router.use(authenticate);

// Format-only UUID regex — validator.js isUUID() rejects seeded UUIDs whose
// variant nibble (4th group first hex) is not 8/9/a/b (RFC 4122 non-compliant).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Status → canonical stage mapping for the legacy approval flow.
const STATUS_TO_STAGE = {
  approved:   'approved',
  rejected:   'rejected',
  waitlisted: 'waitlisted',
  pending:    'submitted',
};

const VALID_STAGES = [
  'enquiry', 'submitted', 'under_review', 'documents_required', 'assessment_invited', 'assessment_scheduled',
  'assessment_completed', 'decision_pending', 'approved', 'registration_pending', 'rejected',
  'waitlisted', 'enrolment_pending', 'class_placement_pending',
  // 'enrolled' is intentionally excluded: only a successful enrolment transaction
  // may set this stage. PATCH /stage cannot set it directly.
];

const { ADMISSION_DOC_TYPES } = require('../utils/docTypes');

// ─── Helpers ─────────────────────────────────────────────────────────────────

function validationFail(res, errors) {
  return res.status(400).json({ errors: errors.array() });
}

// ─── GET / — list all applications for this school (admissions staff only) ───

router.get('/', authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  try {
    const { status, stage, search } = req.query;
    let q = `
      SELECT a.*,
        (SELECT COUNT(*) FROM admission_documents d WHERE d.admission_id = a.id)::int AS document_count
      FROM admissions a
      WHERE a.school_id = $1
        AND a.stage != 'draft'
    `;
    const p = [req.user.school_id];

    if (status) { p.push(status); q += ` AND a.status = $${p.length}`; }
    if (stage)  { p.push(stage);  q += ` AND a.stage  = $${p.length}`; }
    if (search) {
      p.push(`%${search}%`);
      const n = p.length;
      q += ` AND (a.first_name ILIKE $${n} OR a.last_name ILIKE $${n}
               OR a.application_reference ILIKE $${n} OR a.parent_email ILIKE $${n})`;
    }
    q += ' ORDER BY a.applied_at DESC';

    const result = await pool.query(q, p);
    res.json(result.rows);
  } catch (err) {
    console.error('[admissions GET /]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── GET /:id — full detail for staff ────────────────────────────────────────

router.get('/:id', authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT a.*,
        (SELECT COALESCE(json_agg(d ORDER BY d.uploaded_at DESC), '[]'::json)
         FROM admission_documents d WHERE d.admission_id = a.id) AS documents,
        (SELECT COALESCE(json_agg(ass ORDER BY ass.scheduled_date), '[]'::json)
         FROM admission_assessments ass WHERE ass.admission_id = a.id) AS assessments,
        (SELECT COALESCE(json_agg(act ORDER BY act.created_at ASC), '[]'::json)
         FROM admission_activity act WHERE act.admission_id = a.id) AS activity
      FROM admissions a
      WHERE a.id = $1 AND a.school_id = $2
    `, [req.params.id, req.user.school_id]);

    if (!r.rows[0]) return res.status(404).json({ error: 'Application not found' });
    res.json(r.rows[0]);
  } catch (err) {
    console.error('[admissions GET /:id]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── POST / — staff-entered application ──────────────────────────────────────

router.post('/', authorize('admin', 'super_admin', 'admin_officer'), [
  body('first_name').trim().notEmpty().withMessage('First name is required'),
  body('last_name').trim().notEmpty().withMessage('Last name is required'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFail(res, errors);

  try {
    const {
      first_name, last_name, date_of_birth, gender, grade_applied,
      parent_name, parent_phone, parent_email, previous_school,
    } = req.body;

    const result = await pool.query(
      `INSERT INTO admissions
         (school_id, first_name, last_name, date_of_birth, gender, grade_applied,
          parent_name, parent_phone, parent_email, previous_school, stage)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'submitted') RETURNING *`,
      [
        req.user.school_id, first_name, last_name,
        date_of_birth || null, gender || null, grade_applied || null,
        parent_name || null, parent_phone || null, parent_email || null, previous_school || null,
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[admissions POST /]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── PATCH /:id/stage — advance the workflow stage ───────────────────────────

router.patch('/:id/stage', authorize('admin', 'super_admin', 'admin_officer'), [
  body('stage').isIn(VALID_STAGES).withMessage('Invalid stage value'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFail(res, errors);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { stage, note } = req.body;

    const admRes = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const admission = admRes.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }

    // Enforce the admissions sequence. Assessment scheduling is performed by
    // the parent booking endpoint only after the K300 assessment fee is verified.
    const allowedTransitions = {
      enquiry: ['under_review', 'assessment_invited'],
      submitted: ['under_review', 'assessment_invited'],
      pending: ['under_review', 'assessment_invited'],
      under_review: ['assessment_invited'],
      // This stage is entered only by the assessment-result endpoint after a pass.
      documents_required: ['decision_pending'],
      assessment_invited: [],
      assessment_scheduled: ['assessment_completed'],
      // Assessment outcome is recorded through the dedicated outcome endpoint.
      assessment_completed: [],
      decision_pending: [],
    };
    if (stage !== admission.stage && !(allowedTransitions[admission.stage] || []).includes(stage)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `Invalid admissions sequence: cannot move from "${admission.stage}" to "${stage}".`,
        allowed_stages: allowedTransitions[admission.stage] || [],
      });
    }
    if (stage === 'assessment_scheduled') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Parents can book an assessment only after the school has verified the K300 non-refundable assessment fee.',
      });
    }
    if (stage === 'assessment_completed') {
      // Only the latest active booking controls the assessment status. An older
      // appointment must never allow staff to complete a newer rescheduled slot.
      const scheduled = await client.query(
        `SELECT id, scheduled_date, scheduled_time, outcome,
                (((scheduled_date + COALESCE(scheduled_time, TIME '00:00')) AT TIME ZONE 'Africa/Lusaka') <= NOW()) AS appointment_due
         FROM admission_assessments
         WHERE admission_id=$1 AND school_id=$2
           AND attendance IS DISTINCT FROM 'cancelled'
         ORDER BY scheduled_date DESC, scheduled_time DESC
         LIMIT 1
         FOR UPDATE`,
        [req.params.id, req.user.school_id]
      );
      if (!scheduled.rows[0] || !scheduled.rows[0].appointment_due || scheduled.rows[0].outcome) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'The latest booked assessment date and time must have arrived before staff can mark it completed.',
        });
      }
    }

    if (stage === 'decision_pending') {
      const requests = await client.query(
        `SELECT COUNT(*) FILTER (WHERE r.status <> 'cancelled')::int AS total,
                COUNT(*) FILTER (WHERE r.status = 'open')::int AS open,
                COUNT(*) FILTER (WHERE r.status = 'fulfilled' AND d.review_status = 'approved')::int AS approved
         FROM admission_document_requests r
         LEFT JOIN admission_documents d
           ON d.id = r.fulfilled_doc_id
          AND d.admission_id = r.admission_id
          AND d.school_id = r.school_id
         WHERE r.admission_id=$1 AND r.school_id=$2`,
        [req.params.id, req.user.school_id]
      );
      if (!requests.rows[0]?.total || requests.rows[0].open > 0 || requests.rows[0].approved !== requests.rows[0].total) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: !requests.rows[0]?.total
            ? 'Request at least one required supporting document from the parent.'
            : 'Every requested document must be uploaded and approved by the school before moving to Decision Pending.',
        });
      }
      const passed = await client.query(
        `SELECT id FROM admission_assessments
         WHERE admission_id=$1 AND school_id=$2 AND outcome='passed'
         LIMIT 1`,
        [req.params.id, req.user.school_id]
      );
      if (!passed.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'A passed assessment is required before document review can be completed.' });
      }
    }

    // Enrolled admissions are terminal — no backwards movement allowed.
    if (admission.stage === 'enrolled') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Cannot change the stage of an enrolled admission.' });
    }

    // 'approved' and 'enrolment_pending' are only valid when the admission has
    // already been approved via PUT /status and a student record exists.
    // This prevents stage manipulation that bypasses the approval workflow.
    if (['approved', 'enrolment_pending', 'class_placement_pending'].includes(stage)) {
      if (admission.status !== 'approved' || !admission.student_id) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: `Stage "${stage}" requires the admission to be approved and to have a student record.`,
        });
      }
    }

    // An approved admission may only move between post-approval stages.
    // Moving it back to pre-decision stages contradicts the student record and
    // guardian link created at approval time.
    if (admission.status === 'approved') {
      if (!['approved', 'enrolment_pending', 'class_placement_pending'].includes(stage)) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'An approved admission can only be moved through registration and class placement stages.',
        });
      }
    }

    const result = await client.query(
      `UPDATE admissions
       SET stage=$1::varchar,
           reviewed_by=$2,
           reviewed_at=NOW(),
           assessment_invited_at=CASE WHEN $5::text='assessment_invited' THEN NOW() ELSE assessment_invited_at END
       WHERE id=$3 AND school_id=$4
       RETURNING *`,
      [stage, req.user.id, req.params.id, req.user.school_id, stage]
    );

    await client.query(
      `INSERT INTO admission_activity
         (school_id, admission_id, action, actor_id, actor_role, note)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [req.user.school_id, req.params.id, `stage_changed_to_${stage}`,
       req.user.id, req.user.role, note || null]
    );

    await client.query('COMMIT');

    logAudit(req, {
      action: `stage_${stage}`, entityType: 'admission', entityId: req.params.id,
      entityLabel: `${admission.first_name} ${admission.last_name}`,
      before: { stage: admission.stage }, after: { stage },
    });

    const parent_notification = await notifyParentOfStageChange(result.rows[0], stage);
    res.json({ ...result.rows[0], parent_notification });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions PATCH /:id/stage]', err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ─── PATCH /:id/assessments/:assessmentId/outcome — record assessment result ──
router.patch('/:id/assessments/:assessmentId/online-details', authorize('admin', 'super_admin', 'admin_officer'), [
  body('meeting_url').trim().isURL({ protocols: ['https'], require_protocol: true }).withMessage('Enter a valid secure HTTPS meeting link.'),
  body('meeting_instructions').optional({ nullable: true }).trim().isLength({ max: 2000 }).withMessage('Joining instructions must be 2,000 characters or fewer.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFail(res, errors);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const admissionRes = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const admission = admissionRes.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }
    if (admission.stage !== 'assessment_scheduled') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Online joining details can only be added to a booked assessment.' });
    }

    const assessmentRes = await client.query(
      `SELECT * FROM admission_assessments
       WHERE id=$1 AND admission_id=$2 AND school_id=$3
         AND delivery_mode='online'
         AND attendance IS DISTINCT FROM 'cancelled'
       FOR UPDATE`,
      [req.params.assessmentId, req.params.id, req.user.school_id]
    );
    const assessment = assessmentRes.rows[0];
    if (!assessment) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Active online assessment booking not found.' });
    }

    const updated = await client.query(
      `UPDATE admission_assessments
       SET meeting_url=$1, meeting_instructions=$2, updated_by=$3, updated_at=NOW()
       WHERE id=$4 AND admission_id=$5 AND school_id=$6
       RETURNING id, scheduled_date, scheduled_time, location, delivery_mode,
                 meeting_url, meeting_instructions, attendance, outcome`,
      [req.body.meeting_url, req.body.meeting_instructions?.trim() || null,
       req.user.id, assessment.id, req.params.id, req.user.school_id]
    );

    await client.query(
      `INSERT INTO admission_activity
         (school_id, admission_id, action, actor_id, actor_role, note, metadata)
       VALUES ($1,$2,'online_assessment_details_shared',$3,$4,$5,$6)`,
      [req.user.school_id, req.params.id, req.user.id, req.user.role,
       'Online assessment joining details shared with parent.',
       JSON.stringify({ assessment_id: assessment.id, meeting_url: req.body.meeting_url })]
    );
    await client.query('COMMIT');

    logAudit(req, {
      action: 'online_assessment_details_shared',
      entityType: 'admission', entityId: req.params.id,
      entityLabel: `${admission.first_name} ${admission.last_name}`,
      after: { assessment_id: assessment.id, delivery_mode: 'online', meeting_url: req.body.meeting_url },
    });

    const parent_notification = await notifyParentOfOnlineAssessmentDetails(admission, updated.rows[0]);
    return res.json({ assessment: updated.rows[0], parent_notification });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions PATCH online assessment details]', err);
    return res.status(500).json({ error: 'Could not save online assessment joining details.' });
  } finally {
    client.release();
  }
});

router.patch('/:id/assessments/:assessmentId/outcome', authorize('admin', 'super_admin', 'admin_officer'), [
  body('outcome').isIn(['passed', 'failed']).withMessage('Outcome must be passed or failed'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFail(res, errors);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const admissionRes = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const admission = admissionRes.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }
    if (admission.stage !== 'assessment_completed') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Mark the booked assessment completed before recording its result.' });
    }

    const assessmentRes = await client.query(
      `SELECT * FROM admission_assessments
       WHERE id=$1 AND admission_id=$2 AND school_id=$3
         AND ((scheduled_date + COALESCE(scheduled_time, TIME '00:00')) AT TIME ZONE 'Africa/Lusaka') <= NOW()
         AND attendance IS DISTINCT FROM 'cancelled'
       FOR UPDATE`,
      [req.params.assessmentId, req.params.id, req.user.school_id]
    );
    const assessment = assessmentRes.rows[0];
    if (!assessment) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'A completed, non-cancelled assessment record was not found.' });
    }
    if (assessment.outcome) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'An outcome has already been recorded for this assessment.' });
    }

    const outcome = req.body.outcome;
    const updatedAssessment = await client.query(
      `UPDATE admission_assessments
       SET outcome=$1, attendance='present', updated_by=$2, updated_at=NOW()
       WHERE id=$3 AND admission_id=$4 AND school_id=$5 RETURNING *`,
      [outcome, req.user.id, assessment.id, req.params.id, req.user.school_id]
    );
    const newStage = outcome === 'passed' ? 'documents_required' : 'rejected';
    const newStatus = outcome === 'passed' ? admission.status : 'rejected';
    const updatedAdmission = await client.query(
      `UPDATE admissions
       SET stage=$1, status=$2, reviewed_by=$3, reviewed_at=NOW()
       WHERE id=$4 AND school_id=$5 RETURNING *`,
      [newStage, newStatus, req.user.id, req.params.id, req.user.school_id]
    );
    await client.query(
      `INSERT INTO admission_activity
         (school_id, admission_id, action, actor_id, actor_role, note, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [req.user.school_id, req.params.id, outcome === 'passed' ? 'assessment_passed' : 'assessment_failed',
       req.user.id, req.user.role, req.body.note || null,
       JSON.stringify({ assessment_id: assessment.id, outcome })]
    );
    await client.query('COMMIT');

    logAudit(req, {
      action: outcome === 'passed' ? 'assessment_passed' : 'assessment_failed',
      entityType: 'admission', entityId: req.params.id,
      entityLabel: `${admission.first_name} ${admission.last_name}`,
      before: { stage: admission.stage }, after: { stage: newStage, assessment_outcome: outcome },
    });

    const parent_notification = await notifyParentOfAssessmentOutcome(updatedAdmission.rows[0], outcome);
    res.json({ ...updatedAdmission.rows[0], assessment: updatedAssessment.rows[0], parent_notification });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions PATCH assessment outcome]', err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ─── POST /:id/notes — add an internal or parent-visible note ────────────────

router.post('/:id/notes', authorize('admin', 'super_admin', 'admin_officer'), [
  body('note').trim().notEmpty().withMessage('Note text is required'),
  body('visibility').optional().isIn(['internal', 'visible']),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFail(res, errors);

  try {
    const check = await pool.query(
      'SELECT id FROM admissions WHERE id=$1 AND school_id=$2',
      [req.params.id, req.user.school_id]
    );
    if (!check.rows[0]) return res.status(404).json({ error: 'Application not found' });

    const { note, visibility = 'internal' } = req.body;
    const action = visibility === 'visible' ? 'note_added' : 'internal_note';

    const r = await pool.query(
      `INSERT INTO admission_activity
         (school_id, admission_id, action, actor_id, actor_role, note)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user.school_id, req.params.id, action, req.user.id, req.user.role, note]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    console.error('[admissions POST /:id/notes]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── GET /:id/documents — list documents for staff ───────────────────────────

router.get('/:id/documents', authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  try {
    const check = await pool.query(
      'SELECT id FROM admissions WHERE id=$1 AND school_id=$2',
      [req.params.id, req.user.school_id]
    );
    if (!check.rows[0]) return res.status(404).json({ error: 'Application not found' });

    const r = await pool.query(
      `SELECT id, doc_type, original_filename, file_size, mime_type, uploaded_at,
              requested_at, fulfilled_at, review_status, review_note, reviewed_at
       FROM admission_documents
       WHERE admission_id=$1
       ORDER BY uploaded_at DESC`,
      [req.params.id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[admissions GET /:id/documents]', err);
    res.status(500).json({ error: 'Server error' });
  }
});


router.patch('/:id/documents/:docId/review', authorize('admin', 'super_admin', 'admin_officer'), [
  body('review_status').isIn(['approved', 'rejected']).withMessage('Choose approved or rejected'),
  body('review_note').optional({ nullable: true }).trim().isLength({ max: 1000 }),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFail(res, errors);
  const reviewStatus = req.body.review_status;
  const reviewNote = String(req.body.review_note || '').trim() || null;
  if (reviewStatus === 'rejected' && !reviewNote) {
    return res.status(400).json({ error: 'A reason is required when rejecting a document.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const admissionRes = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const admission = admissionRes.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }
    if (admission.stage !== 'documents_required') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Documents can only be reviewed during the supporting-document stage.' });
    }

    const documentRes = await client.query(
      `SELECT d.id, d.doc_type, d.original_filename, d.review_status, adr.id AS request_id
       FROM admission_documents d
       JOIN admission_document_requests adr
         ON adr.fulfilled_doc_id=d.id
        AND adr.admission_id=d.admission_id
        AND adr.school_id=d.school_id
       WHERE d.id=$1 AND d.admission_id=$2 AND d.school_id=$3
         AND adr.status='fulfilled'
       FOR UPDATE OF d, adr`,
      [req.params.docId, req.params.id, req.user.school_id]
    );
    const document = documentRes.rows[0];
    if (!document) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Uploaded document or active request not found.' });
    }
    if (document.review_status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This document has already been reviewed.' });
    }

    const updated = await client.query(
      `UPDATE admission_documents
       SET review_status=$1, review_note=$2, reviewed_by=$3, reviewed_at=NOW()
       WHERE id=$4
       RETURNING id, doc_type, original_filename, review_status, review_note, reviewed_at`,
      [reviewStatus, reviewNote, req.user.id, document.id]
    );

    if (reviewStatus === 'rejected') {
      const reopened = await client.query(
        `UPDATE admission_document_requests
         SET status='open', fulfilled_at=NULL, fulfilled_doc_id=NULL
         WHERE id=$1 AND status='fulfilled' AND fulfilled_doc_id=$2
         RETURNING id`,
        [document.request_id, document.id]
      );
      if (!reopened.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The document request could not be reopened for replacement.' });
      }
    }

    await client.query(
      `INSERT INTO admission_activity
         (school_id, admission_id, action, actor_id, actor_role, note, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        req.user.school_id, req.params.id,
        reviewStatus === 'approved' ? 'document_approved' : 'document_rejected',
        req.user.id, req.user.role, reviewNote,
        JSON.stringify({ document_id: document.id, request_id: document.request_id, review_status: reviewStatus }),
      ]
    );
    await client.query('COMMIT');

    logAudit(req, {
      action: reviewStatus === 'approved' ? 'document_approved' : 'document_rejected',
      entityType: 'admission', entityId: req.params.id,
      entityLabel: `${admission.first_name} ${admission.last_name}`,
      before: { document_review_status: 'pending' },
      after: { document_review_status: reviewStatus, document_id: document.id },
    });

    const parent_notification = await notifyParentOfDocumentReview(
      admission, updated.rows[0], reviewStatus
    );
    return res.json({
      document: updated.rows[0],
      request_status: reviewStatus === 'rejected' ? 'open' : 'fulfilled',
      parent_notification,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions PATCH document review]', err);
    return res.status(500).json({ error: 'Could not review document' });
  } finally {
    client.release();
  }
});

// ─── GET /:id/documents/:docId/download — staff document download ─────────────

router.get('/:id/documents/:docId/download', authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT d.storage_path, d.original_filename, d.mime_type
       FROM admission_documents d
       JOIN admissions a ON a.id = d.admission_id
       WHERE d.id = $1 AND d.admission_id = $2 AND a.school_id = $3`,
      [req.params.docId, req.params.id, req.user.school_id]
    );
    const doc = r.rows[0];
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    if (FIREBASE_CONFIGURED) {
      try {
        const url = await generateSignedDownloadUrl(doc.storage_path, 5 * 60 * 1000);
        return res.json({ url, expires_in_seconds: 300 });
      } catch (storageErr) {
        console.error('[admissions GET /:id/documents/:docId/download Firebase]', storageErr);
        return res.status(503).json({ error: 'Document storage service temporarily unavailable' });
      }
    }

    const localPath = path.join(__dirname, '..', '..', 'private-admissions', doc.storage_path);
    if (!fs.existsSync(localPath)) return res.status(404).json({ error: 'File not found on disk' });

    res.set('Content-Type', doc.mime_type || 'application/octet-stream');
    res.set('Content-Disposition', `attachment; filename="${doc.original_filename}"`);
    fs.createReadStream(localPath).pipe(res);
  } catch (err) {
    console.error('[admissions GET /:id/documents/:docId/download]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── PUT /:id/status — approve / reject / waitlist ───────────────────────────
// Approving for the first time converts the application into a real student
// record and links or creates the guardian contact.  A second approval attempt
// returns 409 to prevent duplicate students.

router.put('/:id/status', authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { status, notes, class_id } = req.body;

    if (!['approved', 'rejected', 'waitlisted', 'pending'].includes(status)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Invalid status value' });
    }

    const admissionRes = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const admission = admissionRes.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }

    if (status === 'approved') {
      if (admission.stage !== 'decision_pending') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'An admission can only be approved after the assessment is passed and all requested documents have been submitted and reviewed.' });
      }
      const documents = await client.query(
        `SELECT COUNT(*) FILTER (WHERE r.status <> 'cancelled')::int AS total,
                COUNT(*) FILTER (WHERE r.status = 'open')::int AS open,
                COUNT(*) FILTER (WHERE r.status = 'fulfilled' AND d.review_status = 'approved')::int AS approved
         FROM admission_document_requests r
         LEFT JOIN admission_documents d
           ON d.id = r.fulfilled_doc_id
          AND d.admission_id = r.admission_id
          AND d.school_id = r.school_id
         WHERE r.admission_id=$1 AND r.school_id=$2`,
        [admission.id, req.user.school_id]
      );
      if (!documents.rows[0]?.total || documents.rows[0].open > 0 || documents.rows[0].approved !== documents.rows[0].total) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'Every requested supporting document must be uploaded and approved by the school before approval.',
        });
      }
      const passedAssessment = await client.query(
        `SELECT id FROM admission_assessments
         WHERE admission_id=$1 AND school_id=$2 AND outcome='passed'
         LIMIT 1`,
        [admission.id, req.user.school_id]
      );
      if (!passedAssessment.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'A passed assessment result is required before approval.' });
      }
      const assessmentPaid = await client.query(
        `SELECT id FROM admission_fee_payments
         WHERE admission_id=$1 AND school_id=$2 AND fee_type='assessment' AND verification_status='verified'`,
        [admission.id, req.user.school_id]
      );
      if (!assessmentPaid.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The K300 assessment fee must be verified before an admission decision can be approved.' });
      }
      if (class_id) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'Approve the application without a class assignment first. Class placement is available only after the K1,000 registration fee has been verified.',
        });
      }
    }

    // Enrolled admissions are terminal — no status changes permitted.
    if (admission.stage === 'enrolled') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Cannot change the status of an enrolled admission.' });
    }

    // An approved admission is locked — its student record, guardian link and
    // enrolment cannot be invalidated by a status reversal.
    if (admission.status === 'approved' && status !== 'approved') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Cannot change the status of an already-approved admission.',
        student_id: admission.student_id,
      });
    }

    // Explicit guard: prevent double-approval and duplicate student creation.
    if (status === 'approved' && admission.student_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Application has already been approved and a student record created.',
        student_id: admission.student_id,
      });
    }

    let student = null;
    let enrolledInClass = false;
    if (status === 'approved') {
      const seqRes = await client.query("SELECT nextval('student_number_seq')");
      const num = String(seqRes.rows[0].nextval).padStart(4, '0');
      const student_number = `STU-${new Date().getFullYear()}-${num}`;

      const studentRes = await client.query(
        `INSERT INTO students
           (school_id, student_number, first_name, last_name, gender, date_of_birth, admission_date)
         VALUES ($1,$2,$3,$4,$5,$6,NOW()) RETURNING *`,
        [
          req.user.school_id, student_number,
          admission.first_name, admission.last_name,
          admission.gender || null, admission.date_of_birth || null,
        ]
      );
      student = studentRes.rows[0];

      if (class_id) {
        // Validate class belongs to this school
        const classRes = await client.query(
          'SELECT id, academic_year_id FROM classes WHERE id=$1 AND school_id=$2',
          [class_id, req.user.school_id]
        );
        if (!classRes.rows[0]) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Class not found or does not belong to this school.' });
        }
        const cls = classRes.rows[0];

        // Require a current academic year — do not silently skip enrolment
        const yearRes = await client.query(
          'SELECT id FROM academic_years WHERE school_id=$1 AND is_current=true',
          [req.user.school_id]
        );
        if (!yearRes.rows[0]) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'No current academic year. Cannot enrol without one.' });
        }
        const academicYearId = yearRes.rows[0].id;

        // Class must belong to this academic year (when class has academic_year_id set)
        if (cls.academic_year_id && cls.academic_year_id !== academicYearId) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Class does not belong to the current academic year.' });
        }

        const termRes = await client.query(
          'SELECT id FROM terms WHERE academic_year_id=$1 AND is_current=true',
          [academicYearId]
        );
        await client.query(
          'INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id) VALUES ($1,$2,$3,$4)',
          [student.id, class_id, academicYearId, termRes.rows[0]?.id ?? null]
        );
        enrolledInClass = true;
      }

      // Link to guardian record. Priority:
      // 1. parent_user_id FK (portal-submitted applications)
      // 2. email match (staff-entered or legacy)
      // 3. create a contact-only record when no existing record matches
      if (admission.parent_user_id || admission.parent_email || admission.parent_name) {
        let parentId = null;
        if (admission.parent_user_id) {
          const byUser = await client.query(
            'SELECT id FROM parents WHERE school_id=$1 AND user_id=$2',
            [req.user.school_id, admission.parent_user_id]
          );
          if (byUser.rows[0]) parentId = byUser.rows[0].id;
        }
        if (!parentId && admission.parent_email) {
          const existing = await client.query(
            'SELECT id FROM parents WHERE school_id=$1 AND email=$2',
            [req.user.school_id, admission.parent_email]
          );
          if (existing.rows[0]) parentId = existing.rows[0].id;
        }
        if (!parentId) {
          const nameParts = (admission.parent_name || 'Parent Guardian').trim().split(/\s+/);
          const parentRes = await client.query(
            'INSERT INTO parents (school_id, first_name, last_name, phone, email) VALUES ($1,$2,$3,$4,$5) RETURNING id',
            [
              req.user.school_id,
              nameParts[0],
              nameParts.slice(1).join(' ') || '—',
              admission.parent_phone || null,
              admission.parent_email || null,
            ]
          );
          parentId = parentRes.rows[0].id;
        }
        await client.query(
          `INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
           VALUES ($1,$2,'guardian',true)
           ON CONFLICT (parent_id, student_id) DO NOTHING`,
          [parentId, student.id]
        );
      }

      // Portal access verification for portal-submitted applications.
      // Verifies user_id, school_id, role='parent', is_active=true.
      // Does not create or modify credentials; logs a failure event if check fails.
      // Contact-only guardian records (no parent_user_id) are not checked here.
      if (admission.parent_user_id) {
        const puRes = await client.query(
          'SELECT id, school_id, role, is_active FROM users WHERE id=$1',
          [admission.parent_user_id]
        );
        const pu = puRes.rows[0];
        const portalOk = pu &&
                         pu.school_id === req.user.school_id &&
                         pu.role === 'parent' &&
                         pu.is_active === true;
        if (!portalOk) {
          await client.query(
            `INSERT INTO admission_activity
               (school_id, admission_id, action, actor_id, actor_role, metadata)
             VALUES ($1,$2,'portal_access_check_failed',$3,$4,$5)`,
            [
              req.user.school_id, req.params.id,
              req.user.id, req.user.role,
              JSON.stringify({
                parent_user_id: admission.parent_user_id,
                found: !!pu,
                role: pu?.role ?? null,
                is_active: pu?.is_active ?? null,
                school_match: pu ? pu.school_id === req.user.school_id : null,
              }),
            ]
          );
        }
      }
    }

    // Map status to its canonical stage and update both fields atomically.
    // Approved: enrolled when class was placed in this transaction, enrolment_pending otherwise.
    const newStage = status === 'approved'
      ? (enrolledInClass ? 'enrolled' : 'enrolment_pending')
      : (STATUS_TO_STAGE[status] || admission.stage);
    const result = await client.query(
      `UPDATE admissions
       SET status=$1, stage=$2, notes=$3, reviewed_by=$4, reviewed_at=NOW(),
           student_id=COALESCE(student_id,$5)
       WHERE id=$6 AND school_id=$7 RETURNING *`,
      [status, newStage, notes || null, req.user.id,
       student?.id || null, req.params.id, req.user.school_id]
    );

    await client.query(
      `INSERT INTO admission_activity
         (school_id, admission_id, action, actor_id, actor_role, note, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        req.user.school_id, req.params.id, status,
        req.user.id, req.user.role, notes || null,
        student ? JSON.stringify({ student_id: student.id, student_number: student.student_number }) : null,
      ]
    );

    await client.query('COMMIT');

    logAudit(req, {
      action: status, entityType: 'admission', entityId: req.params.id,
      entityLabel: `${admission.first_name} ${admission.last_name}`,
      before: { status: admission.status, stage: admission.stage },
      after: { status, stage: newStage, student_id: student?.id },
    });

    const parent_notification = await notifyParentOfDecision(result.rows[0], status);
    res.json({ ...result.rows[0], student, parent_notification });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions PUT /:id/status]', err.message, err.detail || '');
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ─── GET /:id/document-requests — list all requests for an application ────────

router.get('/:id/document-requests', authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  try {
    const check = await pool.query(
      'SELECT id FROM admissions WHERE id=$1 AND school_id=$2',
      [req.params.id, req.user.school_id]
    );
    if (!check.rows[0]) return res.status(404).json({ error: 'Application not found' });

    const r = await pool.query(
      `SELECT adr.*, u.first_name AS requested_by_first, u.last_name AS requested_by_last
       FROM admission_document_requests adr
       LEFT JOIN users u ON u.id = adr.requested_by
       WHERE adr.admission_id = $1
       ORDER BY adr.requested_at DESC`,
      [req.params.id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[admissions GET /:id/document-requests]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── POST /:id/document-requests — staff requests a document from the parent ──

router.post('/:id/document-requests', authorize('admin', 'super_admin', 'admin_officer'), [
  body('doc_type').optional().trim().notEmpty(),
  body('doc_types').optional().isArray({ min: 1, max: ADMISSION_DOC_TYPES.length }),
  body('doc_types.*').optional().isIn(ADMISSION_DOC_TYPES),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFail(res, errors);

  const requestedTypes = [...new Set(
    (Array.isArray(req.body.doc_types) ? req.body.doc_types : [req.body.doc_type])
      .filter(Boolean)
      .map(value => String(value).trim())
  )];
  if (!requestedTypes.length) {
    return res.status(400).json({ error: 'Select at least one supporting document.' });
  }
  const unsupported = requestedTypes.filter(type => !ADMISSION_DOC_TYPES.includes(type));
  if (unsupported.length) {
    return res.status(400).json({
      error: `Unsupported document type(s): ${unsupported.join(', ')}.`,
      accepted_types: ADMISSION_DOC_TYPES,
    });
  }

  const note = String(req.body.note || '').trim() || null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const check = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const admission = check.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }
    if (admission.stage !== 'documents_required') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Supporting documents can only be requested after the applicant has passed the assessment.' });
    }

    const passedAssessment = await client.query(
      `SELECT id FROM admission_assessments
       WHERE admission_id=$1 AND school_id=$2 AND outcome='passed'
       LIMIT 1`,
      [req.params.id, req.user.school_id]
    );
    if (!passedAssessment.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A passed assessment result is required before requesting documents.' });
    }

    const existing = await client.query(
      `SELECT doc_type FROM admission_document_requests
       WHERE admission_id=$1 AND school_id=$2
         AND doc_type = ANY($3::text[]) AND status='open'`,
      [req.params.id, req.user.school_id, requestedTypes]
    );
    if (existing.rows.length) {
      await client.query('ROLLBACK');
      const existingTypes = existing.rows.map(row => row.doc_type);
      return res.status(409).json({
        error: `An open request already exists for: ${existingTypes.map(type => type.replace(/_/g, ' ')).join(', ')}.`,
        existing_doc_types: existingTypes,
      });
    }

    const requests = [];
    for (const docType of requestedTypes) {
      const inserted = await client.query(
        `INSERT INTO admission_document_requests
           (school_id, admission_id, doc_type, requested_by, note)
         VALUES ($1,$2,$3,$4,$5)
         RETURNING *`,
        [req.user.school_id, admission.id, docType, req.user.id, note]
      );
      requests.push(inserted.rows[0]);

      await client.query(
        `INSERT INTO admission_activity
           (school_id, admission_id, action, actor_id, actor_role, note, metadata)
         VALUES ($1,$2,'document_requested',$3,$4,$5,$6)`,
        [
          req.user.school_id,
          admission.id,
          req.user.id,
          req.user.role,
          note || `Requested ${docType}`,
          JSON.stringify({ document_request_id: inserted.rows[0].id, doc_type: docType, batch_size: requestedTypes.length }),
        ]
      );
    }

    await client.query('COMMIT');

    // One grouped parent email per staff submission, regardless of how many
    // document checklist rows were created.
    const parent_notification = await notifyParentOfDocumentRequests(admission, requests);
    return res.status(201).json({
      ...requests[0],
      requests,
      requested_count: requests.length,
      parent_notification,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({ error: 'One or more selected document types already have an open request.' });
    }
    console.error('[admissions POST /:id/document-requests]', err);
    return res.status(500).json({ error: 'Could not create supporting document requests.' });
  } finally {
    client.release();
  }
});

// ─── PATCH /:id/document-requests/:reqId/cancel — cancel an open request ──────

router.patch('/:id/document-requests/:reqId/cancel', authorize('admin', 'super_admin', 'admin_officer'), async (req, res) => {
  try {
    const r = await pool.query(
      `UPDATE admission_document_requests
       SET status='cancelled', cancelled_at=NOW(), cancelled_by=$1
       WHERE id=$2 AND admission_id=$3 AND school_id=$4 AND status='open'
       RETURNING *`,
      [req.user.id, req.params.reqId, req.params.id, req.user.school_id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Open request not found' });
    res.json(r.rows[0]);
  } catch (err) {
    console.error('[admissions PATCH /:id/document-requests/:reqId/cancel]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── POST /:id/enrol — assign class and complete enrolment ───────────────────
// Transitions an approved or enrolment_pending admission to enrolled.
// Validates class ownership, academic-year ownership, class-to-year consistency,
// and term-to-year consistency. Protects against concurrent and repeated calls
// via FOR UPDATE row locking and ON CONFLICT on the enrollments unique index.

router.post('/:id/enrol', authorize('admin', 'super_admin', 'admin_officer'), [
  body('class_id').matches(UUID_RE).withMessage('class_id must be a valid UUID'),
  body('academic_year_id').optional().matches(UUID_RE).withMessage('academic_year_id must be a valid UUID'),
  body('term_id').optional().matches(UUID_RE).withMessage('term_id must be a valid UUID'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return validationFail(res, errors);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { class_id, academic_year_id: reqYearId, term_id: reqTermId } = req.body;

    // Lock the admission row to prevent concurrent enrolment attempts
    const admRes = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    const admission = admRes.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }

    // Only approved admissions that have reached registration/class placement may be enrolled.
    // enrolment_pending remains accepted for backwards compatibility with older preview records.
    if (!['approved', 'enrolment_pending', 'class_placement_pending'].includes(admission.stage)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `Enrolment requires an approved admission awaiting registration or class placement (current: "${admission.stage}").`,
      });
    }

    // Status must be 'approved' — guards against stage manipulation where status
    // was set to rejected/pending but stage was forced to enrolment_pending directly.
    if (admission.status !== 'approved') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `Enrolment requires status "approved" (current: "${admission.status}").`,
      });
    }

    const registrationPaid = await client.query(
      `SELECT id FROM admission_fee_payments
       WHERE admission_id=$1 AND school_id=$2 AND fee_type='registration' AND verification_status='verified'`,
      [admission.id, req.user.school_id]
    );
    if (!registrationPaid.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'The K1,000 registration fee must be verified before completing enrolment.' });
    }

    // Student must already exist from the approval step
    if (!admission.student_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'No student record found for this admission.' });
    }

    // Verify the student belongs to this school — guards against cross-school
    // relationships that could arise from data inconsistency or manipulation.
    const studentRes = await client.query(
      'SELECT id, school_id FROM students WHERE id=$1',
      [admission.student_id]
    );
    if (!studentRes.rows[0] || studentRes.rows[0].school_id !== req.user.school_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Student record is missing or does not belong to this school.' });
    }

    // Validate class belongs to this school
    const classRes = await client.query(
      'SELECT id, academic_year_id FROM classes WHERE id=$1 AND school_id=$2',
      [class_id, req.user.school_id]
    );
    if (!classRes.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Class not found or does not belong to this school.' });
    }
    const cls = classRes.rows[0];

    // Resolve the academic year. Admissions with a target intake year must use
    // that year; never silently place a future-intake applicant into the current year.
    const yearsRes = await client.query(
      'SELECT id, name, is_current, start_date FROM academic_years WHERE school_id=$1 ORDER BY is_current DESC, start_date DESC',
      [req.user.school_id]
    );
    const targetYear = admission.academic_year_target
      ? findAcademicYearForTarget(yearsRes.rows, admission.academic_year_target)
      : null;

    if (admission.academic_year_target && !targetYear) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'No academic year is configured for the admission target intake (' +
          admission.academic_year_target + '). Create that academic year before completing enrolment.',
      });
    }

    let academicYearId = reqYearId || targetYear?.id || null;
    if (academicYearId) {
      const ayRes = await client.query(
        'SELECT id FROM academic_years WHERE id=$1 AND school_id=$2',
        [academicYearId, req.user.school_id]
      );
      if (!ayRes.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Academic year not found or does not belong to this school.' });
      }
      if (targetYear && academicYearId !== targetYear.id) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'The selected academic year does not match the admission target intake (' +
            admission.academic_year_target + ').',
        });
      }
    } else {
      const ayRes = await client.query(
        'SELECT id FROM academic_years WHERE school_id=$1 AND is_current=true',
        [req.user.school_id]
      );
      if (!ayRes.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'No current academic year. Provide academic_year_id explicitly.' });
      }
      academicYearId = ayRes.rows[0].id;
    }

    // A class with academic_year_id=NULL is not constrained to a specific year —
    // it may be used with any academic year. This is intentional: some schools create
    // permanent grade-level classes that span years. A class with a non-null
    // academic_year_id MUST match the resolved year (explicit or current).
    if (cls.academic_year_id && cls.academic_year_id !== academicYearId) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Class does not belong to the specified academic year.' });
    }

    // Resolve term
    let termId = reqTermId || null;
    if (termId) {
      // Validate supplied term belongs to the resolved academic year
      const termRes = await client.query(
        'SELECT id FROM terms WHERE id=$1 AND academic_year_id=$2',
        [termId, academicYearId]
      );
      if (!termRes.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Term does not belong to the specified academic year.' });
      }
    } else {
      const termRes = await client.query(
        'SELECT id FROM terms WHERE academic_year_id=$1 AND is_current=true',
        [academicYearId]
      );
      termId = termRes.rows[0]?.id ?? null;
    }

    // Insert enrollment — ON CONFLICT DO NOTHING handles duplicate/concurrent attempts
    const enrRes = await client.query(
      `INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (student_id, class_id, academic_year_id) DO NOTHING
       RETURNING id`,
      [admission.student_id, class_id, academicYearId, termId]
    );
    if (enrRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Student is already enrolled in this class for the specified academic year.' });
    }

    // Transition stage to enrolled
    const updRes = await client.query(
      `UPDATE admissions SET stage='enrolled', reviewed_by=$1, reviewed_at=NOW()
       WHERE id=$2 AND school_id=$3 RETURNING *`,
      [req.user.id, req.params.id, req.user.school_id]
    );

    await client.query(
      `INSERT INTO admission_activity
         (school_id, admission_id, action, actor_id, actor_role, metadata)
       VALUES ($1,$2,'enrolled',$3,$4,$5)`,
      [
        req.user.school_id, req.params.id,
        req.user.id, req.user.role,
        JSON.stringify({
          class_id,
          academic_year_id: academicYearId,
          term_id: termId,
          enrollment_id: enrRes.rows[0].id,
        }),
      ]
    );

    await client.query('COMMIT');

    logAudit(req, {
      action: 'enrolled', entityType: 'admission', entityId: req.params.id,
      entityLabel: `${admission.first_name} ${admission.last_name}`,
      before: { stage: admission.stage },
      after: { stage: 'enrolled', class_id, academic_year_id: academicYearId },
    });

    res.status(201).json({ ...updRes.rows[0], enrollment_id: enrRes.rows[0].id });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions POST /:id/enrol]', err.message, err.detail || '');
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});


// ── Manual fee payment verification (staff only) ────────────────────────────
router.get('/:id/payments', authorize('admin','super_admin','admin_officer'), async (req,res) => {
  try {
    const r = await pool.query(
      `SELECT p.*, u.first_name AS verifier_first_name, u.last_name AS verifier_last_name
       FROM admission_fee_payments p
       LEFT JOIN users u ON u.id=p.verified_by
       WHERE p.admission_id=$1 AND p.school_id=$2
       ORDER BY p.created_at DESC`,
      [req.params.id, req.user.school_id]
    );
    res.json(r.rows);
  } catch(err) {
    console.error('[admissions GET payments]',err);
    res.status(500).json({error:'Server error'});
  }
});

router.patch('/:id/payments/:paymentId/verify', authorize('admin','super_admin','admin_officer'), [
  body('verification_status').isIn(['verified','rejected']),
  body('rejection_reason').optional({nullable:true}).trim().isLength({max:1000}),
], async (req,res) => {
  const errors=validationResult(req);
  if(!errors.isEmpty()) return validationFail(res,errors);
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const pay=await client.query(
      `SELECT p.*, a.stage, a.status AS admission_status,
              a.first_name, a.last_name, a.parent_email, a.parent_user_id,
              a.application_reference
       FROM admission_fee_payments p
       JOIN admissions a ON a.id=p.admission_id
       WHERE p.id=$1 AND p.admission_id=$2 AND p.school_id=$3
       FOR UPDATE OF p,a`,
      [req.params.paymentId,req.params.id,req.user.school_id]
    );
    const payment=pay.rows[0];
    if(!payment){await client.query('ROLLBACK');return res.status(404).json({error:'Payment not found'});}
    if(payment.verification_status==='verified'){
      await client.query('ROLLBACK');return res.status(409).json({error:'Payment is already verified.'});
    }
    if(req.body.verification_status==='rejected' && !req.body.rejection_reason){
      await client.query('ROLLBACK');return res.status(400).json({error:'A reason is required when rejecting a payment.'});
    }
    if(req.body.verification_status==='verified'){
      const duplicate=await client.query(
        `SELECT id FROM admission_fee_payments
         WHERE admission_id=$1 AND fee_type=$2 AND verification_status='verified' AND id<>$3`,
        [payment.admission_id,payment.fee_type,payment.id]
      );
      if(duplicate.rows[0]){await client.query('ROLLBACK');return res.status(409).json({error:'Another payment for this fee is already verified.'});}
    }
    const updated=await client.query(
      `UPDATE admission_fee_payments
       SET verification_status=$1, verified_by=$2, verified_at=NOW(),
           rejection_reason=$3, updated_at=NOW()
       WHERE id=$4 RETURNING *`,
      [req.body.verification_status,req.user.id,
       req.body.verification_status==='rejected'?req.body.rejection_reason:null,payment.id]
    );

    // Registration payment verification is the hand-off from fee collection
    // to class placement. Persist the distinct stage in the same transaction
    // so both staff and parent portals see the same current step.
    let resultingStage = payment.stage;
    if (payment.fee_type === 'registration' && req.body.verification_status === 'verified') {
      if (payment.admission_status !== 'approved') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The admission must be approved before registration payment can unlock class placement.' });
      }
      const stageResult = await client.query(
        `UPDATE admissions
         SET stage='class_placement_pending'
         WHERE id=$1 AND school_id=$2 AND status='approved'
           AND stage IN ('approved','registration_pending','enrolment_pending')
         RETURNING stage`,
        [payment.admission_id, req.user.school_id]
      );
      if (stageResult.rowCount) {
        resultingStage = stageResult.rows[0].stage;
        await client.query(
          `INSERT INTO admission_activity(school_id,admission_id,action,actor_id,actor_role,note,metadata)
           VALUES($1,$2,'stage_changed_to_class_placement_pending',$3,$4,$5,$6)`,
          [req.user.school_id,payment.admission_id,req.user.id,req.user.role,
           'Registration fee verified. Awaiting class placement.',
           JSON.stringify({ payment_id: payment.id, fee_type: 'registration' })]
        );
      } else if (payment.stage !== 'class_placement_pending') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The admission is not at a stage where class placement can begin.' });
      } else {
        resultingStage = 'class_placement_pending';
      }
    }

    await client.query(
      `INSERT INTO admission_activity(school_id,admission_id,action,actor_id,actor_role,note,metadata)
       VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [req.user.school_id,payment.admission_id,
       `payment_${req.body.verification_status}`,req.user.id,req.user.role,
       req.body.rejection_reason||null,JSON.stringify({payment_id:payment.id,fee_type:payment.fee_type,amount:payment.amount_paid})]
    );
    await client.query('COMMIT');
    const parent_notification = await notifyParentOfPaymentReview(
      payment, updated.rows[0], req.body.verification_status
    );
    res.json({ ...updated.rows[0], stage: resultingStage, parent_notification });
  } catch(err) {
    await client.query('ROLLBACK');
    console.error('[admissions PATCH payment verify]',err);
    res.status(500).json({error:'Server error'});
  } finally {client.release();}
});

module.exports = router;
