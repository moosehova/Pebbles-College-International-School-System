/**
 * Parent-facing admissions routes — mounted at /api/admissions/my
 *
 * All routes require an authenticated parent (role='parent').
 * Ownership is enforced: parents can only see/modify their own applications.
 * Legacy applications (parent_user_id IS NULL) are not accessible here.
 */
const router = require('express').Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { authenticate } = require('../middleware/auth');
const { savePrivateFile, generateSignedDownloadUrl, FIREBASE_CONFIGURED } = require('../utils/storage');
const { sendMail } = require('../utils/mailer');
const { notifyParentOfAssessmentBooking, notifyParentOfAssessmentReschedule } = require('../utils/admissionsNotifications');
const { ADMISSION_DOC_TYPES } = require('../utils/docTypes');
const { isValidAssessmentTime } = require('../utils/assessmentBooking');

const ALLOWED_DOC_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];
const ALLOWED_DOC_MIMETYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const MAX_DOC_SIZE = 10 * 1024 * 1024; // 10 MB

// Magic bytes for each accepted MIME type. Browser-supplied MIME and file
// extension are both checked before upload, but those are trivially spoofed.
// This check reads the actual file content.
const FILE_MAGIC_BYTES = {
  'application/pdf': [0x25, 0x50, 0x44, 0x46],       // %PDF
  'image/jpeg':      [0xFF, 0xD8, 0xFF],
  'image/png':       [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A],
};

function validateFileMagicBytes(buffer, mimetype) {
  const expected = FILE_MAGIC_BYTES[mimetype];
  if (!expected) return false;
  if (buffer.length < expected.length) return false;
  return expected.every((byte, i) => buffer[i] === byte);
}

// Sanitize a user-supplied filename: strip directory components and
// replace characters that have no business in a filename stored to disk or DB.
function sanitizeFilename(filename) {
  return path.basename(filename).replace(/[^a-zA-Z0-9._\-]/g, '_').slice(0, 255);
}

const docUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOC_SIZE },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_DOC_EXTENSIONS.includes(ext)) {
      return cb(new Error('Only PDF, JPG, or PNG files are allowed'));
    }
    if (!ALLOWED_DOC_MIMETYPES.includes(file.mimetype)) {
      return cb(new Error('Invalid file type'));
    }
    cb(null, true);
  },
});

// All routes require an authenticated parent
router.use(authenticate);
router.use((req, res, next) => {
  if (req.user.role !== 'parent') {
    return res.status(403).json({ error: 'Parent access only' });
  }
  next();
});

// Helper: resolve parent profile row for authenticated user
async function resolveParentId(userId, schoolId) {
  let r = await pool.query('SELECT id FROM parents WHERE user_id=$1 AND school_id=$2', [userId, schoolId]);
  if (!r.rows[0]) {
    // Fallback: match by email (handles legacy records without user_id)
    const u = await pool.query('SELECT email FROM users WHERE id=$1', [userId]);
    if (u.rows[0]) {
      r = await pool.query('SELECT id FROM parents WHERE school_id=$1 AND LOWER(email)=LOWER($2)', [schoolId, u.rows[0].email]);
      if (r.rows[0]) {
        pool.query('UPDATE parents SET user_id=$1 WHERE id=$2 AND (user_id IS NULL OR user_id!=$1)', [userId, r.rows[0].id]).catch(() => {});
      }
    }
  }
  return r.rows[0]?.id || null;
}

// Helper: log an activity entry
async function logActivity(client, { schoolId, admissionId, action, actorId, actorRole, note, metadata }) {
  await client.query(
    `INSERT INTO admission_activity (school_id, admission_id, action, actor_id, actor_role, note, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [schoolId, admissionId, action, actorId, actorRole, note || null, metadata ? JSON.stringify(metadata) : null]
  );
}

// Helper: log a storage orphan for operator review (called after DB rollback)
async function logStorageOrphan({ school_id, admission_id, storage_path, original_filename, mime_type, file_size, error_detail }) {
  try {
    await pool.query(
      `INSERT INTO admission_storage_orphans
         (school_id, admission_id, storage_path, original_filename, mime_type, file_size, error_detail)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [school_id || null, admission_id || null, storage_path, original_filename || null,
       mime_type || null, file_size || null, error_detail || null]
    );
  } catch (e) {
    console.error('[logStorageOrphan] Failed to log orphan:', e.message);
  }
}


// GET /api/admissions/my/classes — server-side proxy to the school's
// read-only catalogue. The shared key is never sent to the parent browser.
router.get('/classes', async (req, res) => {
  const base = (process.env.SCHOOL_CATALOG_API_URL || '').trim().replace(/\/$/, '');
  const key = process.env.SCHOOL_CATALOG_API_KEY || '';
  if (!base || !key) {
    return res.status(503).json({ error: 'School class catalogue is not configured yet.' });
  }
  let target;
  try { target = new URL(base); } catch { return res.status(503).json({ error: 'School class catalogue URL is invalid.' }); }
  if (target.protocol !== 'https:') {
    return res.status(503).json({ error: 'School class catalogue must use HTTPS.' });
  }
  try {
    const response = await fetch(`${base}/api/public/admissions-classes`, {
      method: 'GET',
      headers: { 'x-admissions-catalog-key': key, 'x-vercel-protection-bypass': process.env.SCHOOL_CATALOG_VERCEL_BYPASS_SECRET || '', accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      console.error('[admissions class catalogue] upstream status:', response.status);
      return res.status(response.status === 401 ? 503 : 502).json({ error: 'School class catalogue is temporarily unavailable.' });
    }
    const rows = await response.json();
    if (!Array.isArray(rows)) return res.status(502).json({ error: 'School class catalogue returned an invalid response.' });
    res.set('Cache-Control', 'private, max-age=300');
    res.json(rows);
  } catch (err) {
    console.error('[admissions class catalogue proxy]', err.message);
    res.status(502).json({ error: 'Could not reach the school class catalogue. Please try again shortly.' });
  }
});

// ── GET /api/admissions/my ───────────────────────────────
// List all applications for the authenticated parent
router.get('/', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, application_reference, first_name, last_name, date_of_birth,
              grade_applied, academic_year_target, campus, stage, status,
              applied_at, submitted_at, documents_complete,
              nationality, previous_school
       FROM admissions
       WHERE parent_user_id = $1 AND school_id = $2
       ORDER BY applied_at DESC`,
      [req.user.id, req.user.school_id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[admissions-parent GET /]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── POST /api/admissions/my ──────────────────────────────
// Create a new draft application
router.post('/', [
  body('first_name').trim().notEmpty().withMessage('Child first name is required'),
  body('last_name').trim().notEmpty().withMessage('Child last name is required'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const {
    first_name, last_name, date_of_birth, gender, nationality,
    grade_applied, academic_year_target, campus, preferred_start_date,
    parent_name, parent_phone, parent_email, relationship_to_child, alternate_contact,
    previous_school, previous_grade, previous_school_reason,
  } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Prevent duplicate active drafts for the same child name in the same intake
    if (academic_year_target && first_name && last_name) {
      const dup = await client.query(
        `SELECT id FROM admissions
         WHERE parent_user_id=$1 AND school_id=$2
           AND LOWER(first_name)=LOWER($3) AND LOWER(last_name)=LOWER($4)
           AND academic_year_target=$5 AND stage IN ('draft','submitted','under_review',
             'documents_required','assessment_invited','assessment_scheduled','assessment_completed','decision_pending','enquiry','class_placement_pending')`,
        [req.user.id, req.user.school_id, first_name, last_name, academic_year_target]
      );
      if (dup.rows.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'An active application for this child and intake already exists.', existing_id: dup.rows[0].id });
      }
    }

    // Retrieve parent's email from their user record for the application record
    const userRow = await client.query('SELECT email, first_name, last_name FROM users WHERE id=$1', [req.user.id]);
    const parentUser = userRow.rows[0];

    const r = await client.query(
      `INSERT INTO admissions (
         school_id, parent_user_id,
         first_name, last_name, date_of_birth, gender, nationality,
         grade_applied, academic_year_target, campus, preferred_start_date,
         parent_name, parent_phone, parent_email, relationship_to_child, alternate_contact,
         previous_school, previous_grade, previous_school_reason,
         stage, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'draft','pending')
       RETURNING *`,
      [
        req.user.school_id, req.user.id,
        first_name, last_name, date_of_birth || null, gender || null, nationality || null,
        grade_applied || null, academic_year_target || null, campus || null, preferred_start_date || null,
        parent_name || `${parentUser?.first_name || ''} ${parentUser?.last_name || ''}`.trim() || null,
        parent_phone || null,
        parent_email || parentUser?.email || null,
        relationship_to_child || null,
        alternate_contact || null,
        previous_school || null, previous_grade || null, previous_school_reason || null,
      ]
    );
    const admission = r.rows[0];

    await logActivity(client, {
      schoolId: req.user.school_id,
      admissionId: admission.id,
      action: 'draft_created',
      actorId: req.user.id,
      actorRole: 'parent',
      note: 'Draft application created',
    });

    await client.query('COMMIT');
    res.status(201).json(admission);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions-parent POST /]', err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ── GET /api/admissions/my/:id ───────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT a.*,
        (SELECT COUNT(*) FROM admission_documents d WHERE d.admission_id = a.id)::int AS document_count,
        (SELECT json_agg(d ORDER BY d.uploaded_at DESC)
         FROM admission_documents d WHERE d.admission_id = a.id) AS documents,
        (SELECT json_agg(json_build_object(
           'id',             ass.id,
           'scheduled_date', ass.scheduled_date,
           'scheduled_time', ass.scheduled_time,
           'location',       ass.location,
           'delivery_mode',  ass.delivery_mode,
           'meeting_url',    ass.meeting_url,
           'meeting_instructions', ass.meeting_instructions,
           'attendance',     ass.attendance,
           'outcome',        ass.outcome
         ) ORDER BY ass.scheduled_date)
         FROM admission_assessments ass WHERE ass.admission_id = a.id) AS assessments
       FROM admissions a
       WHERE a.id = $1 AND a.parent_user_id = $2 AND a.school_id = $3`,
      [req.params.id, req.user.id, req.user.school_id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Application not found' });
    res.json(r.rows[0]);
  } catch (err) {
    console.error('[admissions-parent GET /:id]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── PATCH /api/admissions/my/:id ─────────────────────────
// Update a draft application (only while stage='draft')
router.patch('/:id', async (req, res) => {
  try {
    // Ownership + draft-only guard
    const check = await pool.query(
      `SELECT id, stage FROM admissions WHERE id=$1 AND parent_user_id=$2 AND school_id=$3`,
      [req.params.id, req.user.id, req.user.school_id]
    );
    if (!check.rows[0]) return res.status(404).json({ error: 'Application not found' });
    if (check.rows[0].stage !== 'draft') {
      return res.status(409).json({ error: 'Only draft applications can be edited.' });
    }

    const allowed = [
      'first_name','last_name','date_of_birth','gender','nationality',
      'grade_applied','academic_year_target','campus','preferred_start_date',
      'parent_name','parent_phone','parent_email','relationship_to_child','alternate_contact',
      'previous_school','previous_grade','previous_school_reason',
    ];
    const fields = [];
    const vals = [];
    for (const key of allowed) {
      if (key in req.body) {
        fields.push(`${key} = $${vals.length + 1}`);
        vals.push(req.body[key] ?? null);
      }
    }
    if (!fields.length) return res.status(400).json({ error: 'No valid fields to update' });

    vals.push(req.params.id, req.user.id, req.user.school_id);
    const r = await pool.query(
      `UPDATE admissions SET ${fields.join(', ')}
       WHERE id = $${vals.length - 2} AND parent_user_id = $${vals.length - 1} AND school_id = $${vals.length}
       RETURNING *`,
      vals
    );
    res.json(r.rows[0]);
  } catch (err) {
    console.error('[admissions-parent PATCH /:id]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── POST /api/admissions/my/:id/submit ───────────────────
// Submit a draft application. Validates required fields, generates a reference.
router.post('/:id/submit', [
  body('declaration_accepted').equals('true').withMessage('You must accept the declaration'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const check = await client.query(
      `SELECT * FROM admissions WHERE id=$1 AND parent_user_id=$2 AND school_id=$3 FOR UPDATE`,
      [req.params.id, req.user.id, req.user.school_id]
    );
    const admission = check.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }
    if (admission.stage !== 'draft') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Application has already been submitted.' });
    }

    // Required field validation
    const required = ['first_name','last_name','date_of_birth','gender','grade_applied','academic_year_target'];
    const missing = required.filter(f => !admission[f]);
    if (missing.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Please complete all required fields before submitting.', missing });
    }

    // Generate unique application reference using a sequence (concurrency-safe)
    const refRes = await client.query(
      `UPDATE admissions
       SET application_reference = 'PCI-' || TO_CHAR(NOW(), 'YYYY') || '-' || LPAD(nextval('admission_ref_seq')::text, 6, '0'),
           stage = 'enquiry',
           status = 'pending',
           submitted_at = NOW(),
           declaration_accepted = 'true',
           declaration_accepted_at = NOW()
       WHERE id = $1 AND parent_user_id = $2 AND school_id = $3
       RETURNING *`,
      [req.params.id, req.user.id, req.user.school_id]
    );
    const submitted = refRes.rows[0];

    await logActivity(client, {
      schoolId: req.user.school_id,
      admissionId: submitted.id,
      action: 'enquiry_received',
      actorId: req.user.id,
      actorRole: 'parent',
      note: `Enquiry received with reference ${submitted.application_reference}`,
    });

    await client.query('COMMIT');

    // Send confirmation email (non-blocking)
    const userRow = await pool.query('SELECT email FROM users WHERE id=$1', [req.user.id]);
    const parentEmail = userRow.rows[0]?.email || admission.parent_email;
    if (parentEmail) {
      sendMail({
        to: parentEmail,
        subject: `Enquiry received — ${submitted.application_reference}`,
        text: `Dear Parent,\n\nWe have received your enquiry for ${submitted.first_name} ${submitted.last_name}.\n\nYour application reference is: ${submitted.application_reference}\n\nOur admissions team will be in touch shortly.\n\nPebbles College International School`,
        html: `<p>Dear Parent,</p><p>We have received your enquiry for <strong>${submitted.first_name} ${submitted.last_name}</strong>.</p><p>Your application reference is: <strong>${submitted.application_reference}</strong></p><p>Our admissions team will be in touch shortly.</p><p>Pebbles College International School</p>`,
      }).catch(e => console.error('[submit email]', e.message));
    }

    res.json(submitted);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions-parent POST /:id/submit]', err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ── POST /api/admissions/my/:id/documents ────────────────
// Upload a private admissions document.
// Storage happens before the DB transaction so a rolled-back INSERT does not
// prevent returning a response to the client. Any file saved to storage whose
// DB INSERT is rolled back is recorded in admission_storage_orphans.
router.post('/:id/documents', (req, res) => {
  docUpload.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    try {
      // Pre-flight: fast ownership + stage check before saving to storage
      const preflight = await pool.query(
        `SELECT a.id, a.stage,
                EXISTS (
                  SELECT 1 FROM admission_assessments ass
                  WHERE ass.admission_id=a.id AND ass.school_id=a.school_id
                    AND ass.outcome='passed'
                ) AS assessment_passed
         FROM admissions a
         WHERE a.id=$1 AND a.parent_user_id=$2 AND a.school_id=$3`,
        [req.params.id, req.user.id, req.user.school_id]
      );
      const admission = preflight.rows[0];
      if (!admission) return res.status(404).json({ error: 'Application not found' });

      if (admission.stage !== 'documents_required' || !admission.assessment_passed) {
        return res.status(409).json({ error: 'Documents can only be uploaded after the school records a passed assessment and requests the document.' });
      }

      // Validate actual file content against expected magic bytes.
      if (!validateFileMagicBytes(req.file.buffer, req.file.mimetype)) {
        return res.status(400).json({ error: 'File content does not match the declared type.' });
      }

      const doc_type = req.body.doc_type || 'other';
      if (!ADMISSION_DOC_TYPES.includes(doc_type)) {
        return res.status(400).json({
          error: `Unsupported document type. Accepted: ${ADMISSION_DOC_TYPES.join(', ')}`,
        });
      }
      const openRequest = await pool.query(
        `SELECT id FROM admission_document_requests
         WHERE admission_id=$1 AND school_id=$2 AND doc_type=$3 AND status='open'
         LIMIT 1`,
        [req.params.id, req.user.school_id, doc_type]
      );
      if (!openRequest.rows[0]) {
        return res.status(409).json({ error: 'The school has not requested this document, or it has already been uploaded.' });
      }
      const safeFilename = sanitizeFilename(req.file.originalname);

      // Save to storage. If this fails there is nothing to roll back in the DB.
      let storagePath;
      try {
        storagePath = await savePrivateFile(req.file, `private-admissions/${req.params.id}`);
      } catch (storageErr) {
        console.error('[admissions-parent POST /:id/documents storage]', storageErr);
        return res.status(500).json({ error: 'Upload failed' });
      }

      // Transactional DB write: re-verify ownership/stage with FOR UPDATE,
      // insert the document record, and fulfil any matching open request atomically.
      let client;
      try {
        client = await pool.connect();
      } catch (connectErr) {
        console.error('[admissions-parent POST /:id/documents pool.connect]', connectErr);
        await logStorageOrphan({
          school_id: req.user.school_id, admission_id: req.params.id,
          storage_path: storagePath, original_filename: safeFilename,
          mime_type: req.file.mimetype, file_size: req.file.size,
          error_detail: `pool.connect() failed: ${connectErr.message}`,
        });
        return res.status(500).json({ error: 'Upload failed' });
      }
      try {
        await client.query('BEGIN');

        const recheck = await client.query(
          `SELECT a.id, a.stage,
                  EXISTS (
                    SELECT 1 FROM admission_assessments ass
                    WHERE ass.admission_id=a.id AND ass.school_id=a.school_id
                      AND ass.outcome='passed'
                  ) AS assessment_passed
           FROM admissions a
           WHERE a.id=$1 AND a.parent_user_id=$2 AND a.school_id=$3 FOR UPDATE`,
          [req.params.id, req.user.id, req.user.school_id]
        );
        const recheckAdmission = recheck.rows[0];
        if (!recheckAdmission) {
          await client.query('ROLLBACK');
          await logStorageOrphan({
            school_id: req.user.school_id, admission_id: req.params.id,
            storage_path: storagePath, original_filename: safeFilename,
            mime_type: req.file.mimetype, file_size: req.file.size,
            error_detail: 'Admission not found on transactional re-verification',
          });
          return res.status(404).json({ error: 'Application not found' });
        }
        if (recheckAdmission.stage !== 'documents_required' || !recheckAdmission.assessment_passed) {
          await client.query('ROLLBACK');
          await logStorageOrphan({
            school_id: req.user.school_id, admission_id: req.params.id,
            storage_path: storagePath, original_filename: safeFilename,
            mime_type: req.file.mimetype, file_size: req.file.size,
            error_detail: 'Admission no longer eligible for requested document upload',
          });
          return res.status(409).json({ error: 'Documents can only be uploaded after a passed assessment and an active school request.' });
        }

        // Lock the exact outstanding request so unrequested documents cannot be submitted.
        const reqRow = await client.query(
          `SELECT id FROM admission_document_requests
           WHERE admission_id=$1 AND school_id=$2 AND doc_type=$3 AND status='open'
           FOR UPDATE`,
          [req.params.id, req.user.school_id, doc_type]
        );
        if (!reqRow.rows[0]) {
          await client.query('ROLLBACK');
          await logStorageOrphan({
            school_id: req.user.school_id, admission_id: req.params.id,
            storage_path: storagePath, original_filename: safeFilename,
            mime_type: req.file.mimetype, file_size: req.file.size,
            error_detail: `No active request for document type '${doc_type}' at transactional re-verification`,
          });
          return res.status(409).json({ error: 'The school has not requested this document, or it has already been uploaded.' });
        }

        const r = await client.query(
          `INSERT INTO admission_documents
             (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, file_size, mime_type)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [req.user.school_id, req.params.id, req.user.id,
           doc_type, safeFilename, storagePath, req.file.size, req.file.mimetype]
        );

        if (reqRow.rows[0]) {
          await client.query(
            `UPDATE admission_document_requests
             SET status='fulfilled', fulfilled_at=NOW(), fulfilled_doc_id=$1
             WHERE id=$2`,
            [r.rows[0].id, reqRow.rows[0].id]
          );
        }

        await client.query('COMMIT');
        return res.status(201).json(r.rows[0]);
      } catch (dbErr) {
        await client.query('ROLLBACK');
        console.error('[admissions-parent POST /:id/documents]', dbErr);
        await logStorageOrphan({
          school_id: req.user.school_id, admission_id: req.params.id,
          storage_path: storagePath, original_filename: safeFilename,
          mime_type: req.file.mimetype, file_size: req.file.size,
          error_detail: dbErr.message,
        });
        return res.status(500).json({ error: 'Upload failed' });
      } finally {
        client.release();
      }
    } catch (e) {
      console.error('[admissions-parent POST /:id/documents]', e);
      res.status(500).json({ error: 'Upload failed' });
    }
  });
});

// ── GET /api/admissions/my/:id/documents ─────────────────
router.get('/:id/documents', async (req, res) => {
  try {
    const check = await pool.query(
      'SELECT id FROM admissions WHERE id=$1 AND parent_user_id=$2 AND school_id=$3',
      [req.params.id, req.user.id, req.user.school_id]
    );
    if (!check.rows[0]) return res.status(404).json({ error: 'Application not found' });

    const r = await pool.query(
      `SELECT id, doc_type, original_filename, file_size, mime_type, uploaded_at, requested_at, fulfilled_at,
              review_status, review_note, reviewed_at
       FROM admission_documents WHERE admission_id=$1 ORDER BY uploaded_at DESC`,
      [req.params.id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[admissions-parent GET /:id/documents]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /api/admissions/my/:id/documents/:docId/download ──
// Returns a short-lived signed URL for a private document
router.get('/:id/documents/:docId/download', async (req, res) => {
  try {
    // Verify ownership through the admissions row
    const r = await pool.query(
      `SELECT d.storage_path, d.original_filename, d.mime_type
       FROM admission_documents d
       JOIN admissions a ON a.id = d.admission_id
       WHERE d.id = $1 AND d.admission_id = $2 AND a.parent_user_id = $3 AND a.school_id = $4`,
      [req.params.docId, req.params.id, req.user.id, req.user.school_id]
    );
    const doc = r.rows[0];
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    if (FIREBASE_CONFIGURED) {
      try {
        const url = await generateSignedDownloadUrl(doc.storage_path, 5 * 60 * 1000);
        return res.json({ url, expires_in_seconds: 300 });
      } catch (storageErr) {
        console.error('[admissions-parent GET /:id/documents/:docId/download Firebase]', storageErr);
        return res.status(503).json({ error: 'Document storage service temporarily unavailable' });
      }
    }

    // Local dev: stream from private-admissions/
    const localPath = path.join(__dirname, '..', '..', 'private-admissions', doc.storage_path);
    if (!fs.existsSync(localPath)) return res.status(404).json({ error: 'File not found on disk' });
    res.set('Content-Type', doc.mime_type || 'application/octet-stream');
    res.set('Content-Disposition', `attachment; filename="${doc.original_filename}"`);
    fs.createReadStream(localPath).pipe(res);
  } catch (err) {
    console.error('[admissions-parent GET /:id/documents/:docId/download]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /api/admissions/my/:id/document-requests ─────────
// Parent views open/fulfilled/cancelled document requests for their application
router.get('/:id/document-requests', async (req, res) => {
  try {
    const check = await pool.query(
      'SELECT id FROM admissions WHERE id=$1 AND parent_user_id=$2 AND school_id=$3',
      [req.params.id, req.user.id, req.user.school_id]
    );
    if (!check.rows[0]) return res.status(404).json({ error: 'Application not found' });

    const r = await pool.query(
      `SELECT r.id, r.doc_type, r.status, r.requested_at, r.fulfilled_at, r.note,
              d.review_status, d.review_note, d.original_filename
       FROM admission_document_requests r
       LEFT JOIN admission_documents d ON d.id = r.fulfilled_doc_id
       WHERE r.admission_id = $1
       ORDER BY r.requested_at DESC`,
      [req.params.id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[admissions-parent GET /:id/document-requests]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /api/admissions/my/:id/activity ──────────────────
router.get('/:id/activity', async (req, res) => {
  try {
    // Parents can see activity but not internal staff notes
    const check = await pool.query(
      'SELECT id FROM admissions WHERE id=$1 AND parent_user_id=$2 AND school_id=$3',
      [req.params.id, req.user.id, req.user.school_id]
    );
    if (!check.rows[0]) return res.status(404).json({ error: 'Application not found' });

    const r = await pool.query(
      `SELECT a.action, a.actor_role, a.note, a.created_at
       FROM admission_activity a
       WHERE a.admission_id = $1
         AND a.action IN (
           'submitted',
           'note_added',
           'approved',
           'rejected',
           'waitlisted',
           'stage_changed_to_documents_required',
           'stage_changed_to_assessment_scheduled',
           'assessment_rescheduled'
         )
       ORDER BY a.created_at ASC`,
      [req.params.id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[admissions-parent GET /:id/activity]', err);
    res.status(500).json({ error: 'Server error' });
  }
});


// ── Manual fee payments: parents can submit payment details, never verify ──
router.get('/:id/payments', async (req, res) => {
  try {
    const owned = await pool.query(
      'SELECT id FROM admissions WHERE id=$1 AND parent_user_id=$2 AND school_id=$3',
      [req.params.id, req.user.id, req.user.school_id]
    );
    if (!owned.rows[0]) return res.status(404).json({ error: 'Application not found' });
    const r = await pool.query(
      `SELECT id, fee_type, amount_due, amount_paid, currency, payment_method,
              transaction_reference, paid_at, receipt_number, verification_status,
              rejection_reason, created_at
       FROM admission_fee_payments
       WHERE admission_id=$1 AND school_id=$2
       ORDER BY created_at DESC`,
      [req.params.id, req.user.school_id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[admissions-parent GET payments]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/:id/payments', [
  body('fee_type').isIn(['assessment','registration']),
  body('payment_method').isIn(['cash','airtel_money','mtn_momo','zamtel_kwacha','bank_transfer','other']),
  body('transaction_reference').optional({ nullable: true }).trim().isLength({ max: 120 }),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND parent_user_id=$2 AND school_id=$3 FOR UPDATE',
      [req.params.id, req.user.id, req.user.school_id]
    );
    const admission = owned.rows[0];
    if (!admission) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Application not found' }); }
    const feeType = req.body.fee_type;
    const allowed = feeType === 'assessment'
      ? ['assessment_invited','assessment_scheduled']
      : ['approved','registration_pending','enrolment_pending','class_placement_pending'];
    if (!allowed.includes(admission.stage)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: feeType === 'assessment'
        ? 'The school must invite you to an assessment before recording this payment.'
        : 'Registration payment is available only after the school approves the assessment.' });
    }
    const existing = await client.query(
      `SELECT id FROM admission_fee_payments
       WHERE admission_id=$1 AND fee_type=$2 AND verification_status='verified'`,
      [admission.id, feeType]
    );
    if (existing.rows[0]) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'This fee has already been verified.' }); }
    const pending = await client.query(
      `SELECT id FROM admission_fee_payments
       WHERE admission_id=$1 AND fee_type=$2 AND verification_status='pending'`,
      [admission.id, feeType]
    );
    if (pending.rows[0]) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'A payment submission for this fee is already awaiting school verification.' }); }
    const amount = feeType === 'assessment' ? 300 : 1000;
    const r = await client.query(
      `INSERT INTO admission_fee_payments
       (school_id, admission_id, fee_type, amount_due, amount_paid, payment_method,
        transaction_reference, paid_at, receipt_number, recorded_by, notes)
       VALUES ($1,$2,$3,$4,$4,$5,$6,COALESCE($7,NOW()),$8,$9,$10)
       RETURNING id, fee_type, amount_due, amount_paid, currency, payment_method,
                 transaction_reference, paid_at, receipt_number, verification_status, created_at`,
      [req.user.school_id, admission.id, feeType, amount, req.body.payment_method,
       req.body.transaction_reference || null, req.body.paid_at || null,
       req.body.receipt_number || null, req.user.id, req.body.notes || null]
    );
    await client.query('COMMIT');
    res.status(201).json(r.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions-parent POST payments]', err);
    res.status(500).json({ error: 'Server error' });
  } finally { client.release(); }
});


router.post('/:id/assessment-booking', [
  body('scheduled_date').isISO8601().withMessage('Choose a valid assessment date'),
  body('scheduled_time').custom(isValidAssessmentTime).withMessage('Choose a valid assessment time (24-hour HH:mm).'),
  body('delivery_mode').optional().isIn(['in_person', 'online']).withMessage('Choose an in-person or online assessment.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND parent_user_id=$2 AND school_id=$3 FOR UPDATE',
      [req.params.id, req.user.id, req.user.school_id]
    );
    const admission = owned.rows[0];
    if (!admission) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Enquiry not found' }); }
    if (admission.stage !== 'assessment_invited') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Assessment booking is available after an invitation from the school.' });
    }
    const paid = await client.query(
      `SELECT id FROM admission_fee_payments
       WHERE admission_id=$1 AND school_id=$2 AND fee_type='assessment'
         AND verification_status='verified'`,
      [admission.id, req.user.school_id]
    );
    if (!paid.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'The K300 assessment fee must be verified by the school before booking.' });
    }
    const date = req.body.scheduled_date;
    const time = req.body.scheduled_time;
    const deliveryMode = req.body.delivery_mode || 'in_person';
    const bookingLocation = deliveryMode === 'online'
      ? 'Online assessment'
      : 'Pebbles College International School';
    const slot = await client.query(
      `SELECT id FROM admission_assessments
       WHERE school_id=$1 AND scheduled_date=$2::date AND scheduled_time=$3::time
       AND attendance IS DISTINCT FROM 'cancelled'`,
      [req.user.school_id, date, time]
    );
    if (slot.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'That assessment time is no longer available. Please choose another time.' });
    }
    // Interpret the chosen appointment in the school's local timezone.
    // Comparing the full timestamp prevents bookings for earlier times today.
    const futureSlot = await client.query(
      `SELECT (($1::date + $2::time) AT TIME ZONE 'Africa/Lusaka') > NOW() AS is_future`,
      [date, time]
    );
    if (!futureSlot.rows[0]?.is_future) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Choose a future assessment date and time. Past times cannot be booked.' });
    }
    const booking = await client.query(
      `INSERT INTO admission_assessments
       (school_id, admission_id, scheduled_date, scheduled_time, location,
        delivery_mode, meeting_url, meeting_instructions, attendance, created_by)
       VALUES ($1,$2,$3::date,$4::time,$5,$6,NULL,NULL,'scheduled',$7)
       RETURNING id, scheduled_date, scheduled_time, location, delivery_mode,
                 meeting_url, meeting_instructions, attendance, outcome`,
      [req.user.school_id, admission.id, date, time, bookingLocation, deliveryMode, req.user.id]
    );
    await client.query(
      "UPDATE admissions SET stage='assessment_scheduled' WHERE id=$1 AND school_id=$2",
      [admission.id, req.user.school_id]
    );
    await logActivity(client, {
      schoolId: req.user.school_id, admissionId: admission.id,
      action: 'assessment_booking_requested', actorId: req.user.id, actorRole: 'parent',
      note: `Assessment booking selected for ${date} at ${time}`,
    });
    await client.query('COMMIT');
    const parent_notification = await notifyParentOfAssessmentBooking(admission, booking.rows[0]);
    res.status(201).json({ ...booking.rows[0], parent_notification });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions-parent POST assessment-booking]', err);
    res.status(500).json({ error: 'Server error' });
  } finally { client.release(); }
});


// Parents may reschedule their own active assessment only before the currently
// booked appointment starts. The existing appointment row is updated so the
// staff and parent portals continue to reference one shared booking.
router.patch('/:id/assessment-booking/:assessmentId', [
  body('scheduled_date').isISO8601().withMessage('Choose a valid assessment date'),
  body('scheduled_time').custom(isValidAssessmentTime).withMessage('Choose a valid assessment time (24-hour HH:mm).'),
  body('delivery_mode').isIn(['in_person', 'online']).withMessage('Choose an in-person or online assessment.'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND parent_user_id=$2 AND school_id=$3 FOR UPDATE',
      [req.params.id, req.user.id, req.user.school_id]
    );
    const admission = owned.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found.' });
    }
    if (admission.stage !== 'assessment_scheduled') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This assessment can no longer be rescheduled through the parent portal.' });
    }

    const latestActive = await client.query(
      `SELECT id
       FROM admission_assessments
       WHERE admission_id=$1 AND school_id=$2
         AND attendance IS DISTINCT FROM 'cancelled'
       ORDER BY scheduled_date DESC, scheduled_time DESC
       LIMIT 1`,
      [admission.id, req.user.school_id]
    );
    if (!latestActive.rows[0] || latestActive.rows[0].id !== req.params.assessmentId) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This booking is no longer the active appointment. Refresh the application and try again.' });
    }

    const currentResult = await client.query(
      `SELECT *,
         (((scheduled_date + COALESCE(scheduled_time, TIME '00:00')) AT TIME ZONE 'Africa/Lusaka') > NOW()) AS reschedule_open
       FROM admission_assessments
       WHERE id=$1 AND admission_id=$2 AND school_id=$3
         AND attendance IS DISTINCT FROM 'cancelled'
       FOR UPDATE`,
      [req.params.assessmentId, admission.id, req.user.school_id]
    );
    const current = currentResult.rows[0];
    if (!current) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Active assessment booking not found.' });
    }
    if (!current.reschedule_open) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'The rescheduling window has closed because the booked assessment time has arrived. Please contact the school for assistance.',
      });
    }

    const date = req.body.scheduled_date;
    const time = req.body.scheduled_time;
    const deliveryMode = req.body.delivery_mode;
    const futureSlot = await client.query(
      `SELECT (($1::date + $2::time) AT TIME ZONE 'Africa/Lusaka') > NOW() AS is_future`,
      [date, time]
    );
    if (!futureSlot.rows[0]?.is_future) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Choose a future assessment date and time in Zambia.' });
    }

    const occupied = await client.query(
      `SELECT id FROM admission_assessments
       WHERE school_id=$1 AND scheduled_date=$2::date AND scheduled_time=$3::time
         AND attendance IS DISTINCT FROM 'cancelled'
         AND id <> $4
       LIMIT 1`,
      [req.user.school_id, date, time, current.id]
    );
    if (occupied.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'That assessment time is already booked. Please choose another date or time.' });
    }

    const location = deliveryMode === 'online'
      ? 'Online assessment'
      : 'Pebbles College International School';
    const updatedResult = await client.query(
      `UPDATE admission_assessments
       SET scheduled_date=$1::date,
           scheduled_time=$2::time,
           delivery_mode=$3,
           location=$4,
           meeting_url=NULL,
           meeting_instructions=NULL,
           attendance='scheduled',
           outcome=NULL,
           updated_by=$8,
           updated_at=NOW()
       WHERE id=$5 AND admission_id=$6 AND school_id=$7
       RETURNING id, scheduled_date, scheduled_time, location, delivery_mode,
                 meeting_url, meeting_instructions, attendance, outcome, updated_at`,
      [date, time, deliveryMode, location, current.id, admission.id, req.user.school_id, req.user.id]
    );
    const updated = updatedResult.rows[0];

    await logActivity(client, {
      schoolId: req.user.school_id,
      admissionId: admission.id,
      action: 'assessment_rescheduled',
      actorId: req.user.id,
      actorRole: 'parent',
      note: `Assessment rescheduled from ${String(current.scheduled_date).slice(0, 10)} at ${String(current.scheduled_time || '').slice(0, 5)} to ${date} at ${time}.`,
      metadata: {
        assessment_id: current.id,
        previous: {
          scheduled_date: current.scheduled_date,
          scheduled_time: current.scheduled_time,
          delivery_mode: current.delivery_mode || 'in_person',
        },
        updated: {
          scheduled_date: date,
          scheduled_time: time,
          delivery_mode: deliveryMode,
        },
        previous_online_link_cleared: Boolean(current.meeting_url),
      },
    });

    await client.query('COMMIT');
    const parent_notification = await notifyParentOfAssessmentReschedule(admission, current, updated);
    return res.json({ ...updated, parent_notification });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions-parent PATCH assessment reschedule]', err);
    return res.status(500).json({ error: 'Could not reschedule this assessment. Please try again.' });
  } finally {
    client.release();
  }
});

module.exports = router;
