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
             'documents_required','assessment_scheduled','assessment_completed','decision_pending')`,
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
        (SELECT json_agg(ass ORDER BY ass.scheduled_date)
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
           stage = 'submitted',
           status = 'pending',
           submitted_at = NOW(),
           declaration_accepted = true,
           declaration_accepted_at = NOW()
       WHERE id = $1 AND parent_user_id = $2 AND school_id = $3
       RETURNING *`,
      [req.params.id, req.user.id, req.user.school_id]
    );
    const submitted = refRes.rows[0];

    await logActivity(client, {
      schoolId: req.user.school_id,
      admissionId: submitted.id,
      action: 'submitted',
      actorId: req.user.id,
      actorRole: 'parent',
      note: `Application submitted with reference ${submitted.application_reference}`,
    });

    await client.query('COMMIT');

    // Send confirmation email (non-blocking)
    const userRow = await pool.query('SELECT email FROM users WHERE id=$1', [req.user.id]);
    const parentEmail = userRow.rows[0]?.email || admission.parent_email;
    if (parentEmail) {
      sendMail({
        to: parentEmail,
        subject: `Application received — ${submitted.application_reference}`,
        text: `Dear Parent,\n\nWe have received your application for ${submitted.first_name} ${submitted.last_name}.\n\nYour application reference is: ${submitted.application_reference}\n\nOur admissions team will be in touch shortly.\n\nPebbles College International School`,
        html: `<p>Dear Parent,</p><p>We have received your application for <strong>${submitted.first_name} ${submitted.last_name}</strong>.</p><p>Your application reference is: <strong>${submitted.application_reference}</strong></p><p>Our admissions team will be in touch shortly.</p><p>Pebbles College International School</p>`,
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
// Upload a private admissions document
router.post('/:id/documents', (req, res) => {
  docUpload.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    try {
      // Verify ownership and that the application is in a valid stage for uploads
      const check = await pool.query(
        `SELECT id, stage, school_id FROM admissions
         WHERE id=$1 AND parent_user_id=$2 AND school_id=$3`,
        [req.params.id, req.user.id, req.user.school_id]
      );
      const admission = check.rows[0];
      if (!admission) return res.status(404).json({ error: 'Application not found' });

      const uploadableStages = ['draft','submitted','under_review','documents_required'];
      if (!uploadableStages.includes(admission.stage)) {
        return res.status(409).json({ error: 'Documents cannot be uploaded at this stage.' });
      }

      // Validate actual file content against expected magic bytes.
      // Extension + MIME type checks in multer fileFilter catch browser mistakes;
      // magic byte check catches deliberate forgeries.
      if (!validateFileMagicBytes(req.file.buffer, req.file.mimetype)) {
        return res.status(400).json({ error: 'File content does not match the declared type.' });
      }

      const doc_type = req.body.doc_type || 'other';
      const safeFilename = sanitizeFilename(req.file.originalname);
      const storagePath = await savePrivateFile(
        req.file,
        `private-admissions/${req.params.id}`
      );

      const r = await pool.query(
        `INSERT INTO admission_documents
           (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, file_size, mime_type)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          req.user.school_id, req.params.id, req.user.id,
          doc_type, safeFilename, storagePath,
          req.file.size, req.file.mimetype,
        ]
      );

      res.status(201).json(r.rows[0]);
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
      `SELECT id, doc_type, original_filename, file_size, mime_type, uploaded_at, requested_at, fulfilled_at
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
      const url = await generateSignedDownloadUrl(doc.storage_path, 5 * 60 * 1000);
      return res.json({ url, expires_in_seconds: 300 });
    }

    // Local dev: stream from private-admissions/ — not inside uploads/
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
         AND a.action NOT IN ('internal_note')
       ORDER BY a.created_at ASC`,
      [req.params.id]
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[admissions-parent GET /:id/activity]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
