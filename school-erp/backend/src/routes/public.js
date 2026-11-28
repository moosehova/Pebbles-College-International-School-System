const router = require('express').Router();
const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const pool = require('../config/database');
const { sendMail } = require('../utils/mailer');
const { savePrivateUploadedFile } = require('../utils/storage');

// No authentication — these endpoints are open to the public website and to
// parents using a time-limited, unguessable admission document token.

const DOCUMENT_TYPES = new Set([
  'birth_certificate',
  'immunisation_record',
  'parent_guardian_id',
  'latest_school_report',
  'transfer_certificate',
  'passport_photo',
  'exam_results',
  'other',
]);
const DOCUMENT_LABELS = {
  birth_certificate: 'Birth certificate',
  immunisation_record: 'Immunisation records',
  parent_guardian_id: 'Parent/guardian ID',
  latest_school_report: 'Previous school report(s)',
  transfer_certificate: 'Transfer/leaving certificate',
  passport_photo: 'Passport-size photograph',
  exam_results: 'Grade 9/12 examination results',
  other: 'Other supporting document',
};

function requiredDocumentsFor(gradeApplied) {
  const grade = String(gradeApplied || '').toLowerCase();
  const types = grade.includes('ecd') || grade.includes('nursery') || grade.includes('reception')
    ? ['birth_certificate', 'immunisation_record', 'parent_guardian_id', 'passport_photo']
    : ['birth_certificate', 'latest_school_report', 'transfer_certificate', 'parent_guardian_id', 'passport_photo'];
  const result = types.map(type => ({ type, label: DOCUMENT_LABELS[type], required: true }));
  const gradeNumber = Number((grade.match(/grade\s*(\d+)/) || [])[1] || 0);
  if (gradeNumber === 9 || gradeNumber === 12) {
    result.push({ type: 'exam_results', label: DOCUMENT_LABELS.exam_results, required: false });
  }
  result.push({ type: 'other', label: DOCUMENT_LABELS.other, required: false });
  return result;
}

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowed = {
      '.pdf': 'application/pdf',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
    };
    if (!allowed[ext] || allowed[ext] !== file.mimetype) {
      return cb(new Error('Upload a PDF, JPG or PNG file only.'));
    }
    cb(null, true);
  },
});

function hashDocumentToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function isValidFileSignature(file) {
  if (file.mimetype === 'application/pdf') {
    return file.buffer.subarray(0, 5).toString() === '%PDF-';
  }
  if (file.mimetype === 'image/jpeg') {
    return file.buffer.length >= 3 &&
      file.buffer[0] === 0xff && file.buffer[1] === 0xd8 && file.buffer[2] === 0xff;
  }
  if (file.mimetype === 'image/png') {
    return file.buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  return false;
}

function isValidEmail(value) {
  const email = String(value || '').trim();
  const parts = email.split('@');
  return parts.length === 2 && parts[0].length > 0 && parts[1].includes('.')
    && !parts[1].startsWith('.') && !parts[1].endsWith('.') && !email.includes(' ');
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

async function getDefaultSchool() {
  const r = await pool.query('SELECT id FROM schools ORDER BY created_at ASC LIMIT 1');
  return r.rows[0] || null;
}

async function sendApplicationAcknowledgement(admission, id) {
  if (!admission.parent_email) return false;
  const name = escapeHtml([admission.first_name, admission.last_name].filter(Boolean).join(' '));
  const applicationRef = String(id).slice(0, 8).toUpperCase();
  try {
    const result = await sendMail({
      to: admission.parent_email,
      subject: 'Pebbles College has received your application',
      html: `<p>Dear ${escapeHtml(admission.parent_name || 'Parent/Guardian')},</p><p>Thank you for applying to Pebbles College for <strong>${name}</strong>.</p><p>Your application has been received (reference <strong>${applicationRef}</strong>). Our Admissions team will review it and contact you to arrange an assessment. Documents are not required until the assessment has been passed.</p><p>Pebbles College Admissions</p>`,
      text: `Pebbles College has received your admission application for ${[admission.first_name, admission.last_name].join(' ')} (reference ${applicationRef}). The Admissions team will contact you to arrange an assessment. Documents are only requested after the assessment has been passed.`,
      sensitive: true,
    });
    return result?.id !== 'dev-mode';
  } catch (err) {
    console.error('[public admission acknowledgement]', err.message);
    return false;
  }
}

// Simple in-memory rate limiter for document-token lookups.
const documentRateMap = new Map();
function allowDocumentRequest(ip) {
  const now = Date.now();
  const current = documentRateMap.get(ip) || { count: 0, reset: now + 60_000 };
  if (now > current.reset) {
    current.count = 0;
    current.reset = now + 60_000;
  }
  current.count++;
  documentRateMap.set(ip, current);
  return current.count <= 30;
}

// GET /api/public/events?count=6
router.get('/events', async (req, res) => {
  try {
    const school = await getDefaultSchool();
    if (!school) return res.json([]);
    const count = Math.min(parseInt(req.query.count, 10) || 6, 20);
    const today = new Date().toISOString().split('T')[0];
    const r = await pool.query(`
      SELECT id, title, event_date, end_date, description, event_type, location
      FROM calendar_events
      WHERE school_id = $1
        AND audience IN ('all', 'parents', 'students')
        AND COALESCE(end_date, event_date) >= $2
      ORDER BY event_date
      LIMIT $3
    `, [school.id, today, count]);
    res.json(r.rows);
  } catch (err) {
    console.error('[public events]', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/public/apply — online admission form submission.
router.post('/apply', async (req, res) => {
  try {
    const school = await getDefaultSchool();
    if (!school) return res.status(500).json({ error: 'School not configured' });

    const {
      first_name, last_name, date_of_birth, gender, grade_applied,
      parent_name, parent_phone, parent_email, previous_school,
    } = req.body;

    if (!first_name?.trim() || !last_name?.trim() || !parent_name?.trim() || !parent_phone?.trim() || !parent_email?.trim()) {
      return res.status(400).json({ error: 'Student name, parent name, parent phone and parent email are required.' });
    }
    if (!isValidEmail(parent_email)) {
      return res.status(400).json({ error: 'Enter a valid parent email address.' });
    }

    const admission = {
      first_name: first_name.trim(),
      last_name: last_name.trim(),
      parent_name: parent_name.trim(),
      parent_email: parent_email?.trim() || null,
    };
    const r = await pool.query(`
      INSERT INTO admissions
        (school_id, first_name, last_name, date_of_birth, gender, grade_applied,
         parent_name, parent_phone, parent_email, previous_school)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING id, applied_at
    `, [
      school.id,
      admission.first_name,
      admission.last_name,
      date_of_birth || null,
      gender || null,
      grade_applied || null,
      admission.parent_name,
      parent_phone.trim(),
      admission.parent_email,
      previous_school?.trim() || null,
    ]);

    const emailSent = await sendApplicationAcknowledgement(admission, r.rows[0].id);
    res.status(201).json({
      success: true,
      id: r.rows[0].id,
      email_sent: emailSent,
    });
  } catch (err) {
    console.error('[public apply]', err.message);
    res.status(500).json({ error: 'Unable to submit application. Please try again.' });
  }
});

// GET /api/public/admission-documents/:token — show parent upload checklist.
router.get('/admission-documents/:token', async (req, res) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'private, no-store');
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!allowDocumentRequest(ip)) return res.status(429).json({ error: 'Too many requests' });

  const { token } = req.params;
  if (!/^[0-9a-f]{64}$/i.test(token || '')) {
    return res.status(404).json({ error: 'This upload link is invalid or has expired.' });
  }
  try {
    const admissionResult = await pool.query(`
      SELECT a.id, a.school_id, a.first_name, a.last_name, a.grade_applied, a.documents_complete,
             a.document_token_expires_at
      FROM admissions a
      WHERE a.document_token_hash=$1
        AND a.document_token_expires_at > NOW()
        AND a.assessment_status='passed'
        AND a.status='pending'
      LIMIT 1
    `, [hashDocumentToken(token)]);
    const admission = admissionResult.rows[0];
    if (!admission) return res.status(410).json({ error: 'This upload link is invalid or has expired. Please contact the school for a new link.' });

    const docs = await pool.query(`
      SELECT id, document_type, file_name, review_status, review_notes, uploaded_at
      FROM admission_documents
      WHERE admission_id=$1 AND school_id=$2
      ORDER BY uploaded_at ASC
    `, [admission.id, admission.school_id]);
    res.json({
      student_name: [admission.first_name, admission.last_name].filter(Boolean).join(' '),
      grade_applied: admission.grade_applied,
      documents_complete: admission.documents_complete,
      expires_at: admission.document_token_expires_at,
      required_documents: requiredDocumentsFor(admission.grade_applied),
      documents: docs.rows.map(row => ({
        ...row,
        label: DOCUMENT_LABELS[row.document_type] || row.document_type,
      })),
    });
  } catch (err) {
    console.error('[public admission documents GET]', err.message);
    res.status(500).json({ error: 'Unable to load the document checklist.' });
  }
});

// POST /api/public/admission-documents/:token — private parent document upload.
router.post('/admission-documents/:token', (req, res) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!allowDocumentRequest(ip)) return res.status(429).json({ error: 'Too many upload requests. Please try again shortly.' });
  documentUpload.single('file')(req, res, async uploadErr => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message || 'Unable to upload file.' });
    res.set('Cache-Control', 'private, no-store');
    const { token } = req.params;
    if (!/^[0-9a-f]{64}$/i.test(token || '')) {
      return res.status(404).json({ error: 'This upload link is invalid or has expired.' });
    }
    const documentType = req.body.document_type;
    if (!DOCUMENT_TYPES.has(documentType)) {
      return res.status(400).json({ error: 'Choose a valid document type.' });
    }
    if (!req.file) return res.status(400).json({ error: 'Choose a file to upload.' });
    if (!isValidFileSignature(req.file)) {
      return res.status(400).json({ error: 'The file contents do not match the selected PDF, JPG or PNG format.' });
    }

    try {
      const result = await pool.query(`
        SELECT id, school_id, documents_complete
        FROM admissions
        WHERE document_token_hash=$1
          AND document_token_expires_at > NOW()
          AND assessment_status='passed'
          AND status='pending'
        LIMIT 1
      `, [hashDocumentToken(token)]);
      const admission = result.rows[0];
      if (!admission) return res.status(410).json({ error: 'This upload link is invalid or has expired. Contact the school for a new link.' });
      if (admission.documents_complete) {
        return res.status(409).json({ error: 'All required documents have already been accepted. Contact the school if a correction is needed.' });
      }

      const storageKey = await savePrivateUploadedFile(req.file, 'admissions');
      await pool.query(`
        INSERT INTO admission_documents
          (school_id, admission_id, document_type, storage_key, file_name, mime_type, size_bytes)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (admission_id, document_type)
        DO UPDATE SET
          storage_key=EXCLUDED.storage_key,
          file_name=EXCLUDED.file_name,
          mime_type=EXCLUDED.mime_type,
          size_bytes=EXCLUDED.size_bytes,
          review_status='pending',
          review_notes=NULL,
          reviewed_by=NULL,
          reviewed_at=NULL,
          uploaded_at=NOW()
      `, [
        admission.school_id,
        admission.id,
        documentType,
        storageKey,
        path.basename(req.file.originalname).slice(0, 255),
        req.file.mimetype,
        req.file.size,
      ]);
      await pool.query(`
        UPDATE admissions
        SET documents_complete=false, documents_submitted_at=NOW(), documents_reviewed_at=NULL
        WHERE id=$1 AND school_id=$2
      `, [admission.id, admission.school_id]);

      res.status(201).json({
        success: true,
        message: 'Document uploaded securely. The school will review it and contact you if a replacement is needed.',
      });
    } catch (err) {
      console.error('[public admission document upload]', err.message);
      res.status(500).json({ error: 'Unable to save this document securely. Please try again or contact the school.' });
    }
  });
});

// GET /api/public/verify/:token — document verification (no auth, rate-limited).
const verifyRateMap = new Map();
function checkVerifyRate(ip) {
  const now = Date.now();
  const entry = verifyRateMap.get(ip) || { count: 0, reset: now + 60_000 };
  if (now > entry.reset) { entry.count = 0; entry.reset = now + 60_000; }
  entry.count++;
  verifyRateMap.set(ip, entry);
  return entry.count <= 10;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of verifyRateMap) if (now > v.reset) verifyRateMap.delete(k);
  for (const [k, v] of documentRateMap) if (now > v.reset) documentRateMap.delete(k);
}, 300_000).unref();

router.get('/verify/:token', async (req, res) => {
  res.set('X-Robots-Tag', 'noindex');
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!checkVerifyRate(ip)) return res.status(429).json({ error: 'Too many requests' });

  const { token } = req.params;
  if (!token || !/^[0-9a-f]{64}$/.test(token)) {
    return res.status(400).json({ status: 'not_found' });
  }

  try {
    const r = await pool.query(
      `SELECT di.id, di.document_type, di.document_number, di.issued_at, di.status,
              di.version, sc.name as school_name
       FROM document_issuances di
       JOIN schools sc ON sc.id = di.school_id
       WHERE di.token = $1`,
      [token]
    );
    const row = r.rows[0];
    if (!row) return res.json({ status: 'not_found' });
    if (row.status === 'revoked') return res.json({ status: 'revoked', school_name: row.school_name });
    if (row.status === 'superseded') return res.json({ status: 'superseded', school_name: row.school_name });

    return res.json({
      status: 'verified',
      document_type: row.document_type,
      document_number: row.document_number,
      issued_at: row.issued_at,
      school_name: row.school_name,
    });
  } catch (err) {
    console.error('[public verify]', err.message);
    res.status(500).json({ status: 'error' });
  }
});

module.exports = router;
