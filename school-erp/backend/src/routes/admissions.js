const router = require('express').Router();
const crypto = require('crypto');
const pool = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/auditLog');
const { sendMail } = require('../utils/mailer');
const { readPrivateUploadedFile } = require('../utils/storage');

router.use(authenticate);

const STAFF_ROLES = ['admin', 'super_admin', 'admin_officer'];
function requiredDocumentTypes(gradeApplied) {
  const grade = String(gradeApplied || '').toLowerCase();
  if (grade.includes('ecd') || grade.includes('nursery') || grade.includes('reception')) {
    return ['birth_certificate', 'immunisation_record', 'parent_guardian_id', 'passport_photo'];
  }
  return ['birth_certificate', 'latest_school_report', 'transfer_certificate', 'parent_guardian_id', 'passport_photo'];
}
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
const DOCUMENT_PORTAL_URL = (process.env.PUBLIC_ADMISSIONS_URL || 'https://portal.pebbleseducation.com.au/admissions/documents').replace(/\/$/, '');

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

function issueDocumentToken() {
  const token = crypto.randomBytes(32).toString('hex');
  return {
    token,
    tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    url: `${DOCUMENT_PORTAL_URL}#token=${token}`,
  };
}

async function sendParentMail(to, subject, html, text) {
  if (!to) return false;
  try {
    const result = await sendMail({ to, subject, html, text, sensitive: true });
    return result?.id !== 'dev-mode';
  } catch (err) {
    console.error('[admissions email]', subject, err.message);
    return false;
  }
}

function isValidEmail(value) {
  const email = String(value || '').trim();
  const parts = email.split('@');
  return parts.length === 2 && parts[0].length > 0 && parts[1].includes('.')
    && !parts[1].startsWith('.') && !parts[1].endsWith('.') && !email.includes(' ');
}

function studentName(admission) {
  return [admission.first_name, admission.last_name].filter(Boolean).join(' ');
}

async function admissionById(id, schoolId, client = pool) {
  const result = await client.query(
    'SELECT * FROM admissions WHERE id=$1 AND school_id=$2',
    [id, schoolId]
  );
  return result.rows[0] || null;
}

// List applications and include document-review counts without exposing storage paths.
router.get('/', authorize(...STAFF_ROLES), async (req, res) => {
  try {
    const { status } = req.query;
    const params = [req.user.school_id];
    let where = 'a.school_id=$1';
    if (status) {
      params.push(status);
      where += ` AND a.status=$${params.length}`;
    }
    const result = await pool.query(`
      SELECT a.*,
        COALESCE(d.documents_count, 0)::int AS documents_count,
        COALESCE(d.pending_documents, 0)::int AS pending_documents,
        COALESCE(d.rejected_documents, 0)::int AS rejected_documents
      FROM admissions a
      LEFT JOIN (
        SELECT admission_id,
          COUNT(*) AS documents_count,
          COUNT(*) FILTER (WHERE review_status='pending') AS pending_documents,
          COUNT(*) FILTER (WHERE review_status='rejected') AS rejected_documents
        FROM admission_documents
        WHERE school_id=$1
        GROUP BY admission_id
      ) d ON d.admission_id=a.id
      WHERE ${where}
      ORDER BY a.applied_at DESC
    `, params);
    res.json(result.rows);
  } catch (err) {
    console.error('[admissions GET]', err.message);
    res.status(500).json({ error: 'Unable to load admissions' });
  }
});

// Create an application from an authenticated staff member.
router.post('/', authorize(...STAFF_ROLES), async (req, res) => {
  try {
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

    const result = await pool.query(`
      INSERT INTO admissions
        (school_id, first_name, last_name, date_of_birth, gender, grade_applied,
         parent_name, parent_phone, parent_email, previous_school)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING *
    `, [
      req.user.school_id, first_name.trim(), last_name.trim(), date_of_birth || null,
      gender || null, grade_applied || null, parent_name.trim(), parent_phone.trim(),
      parent_email?.trim() || null, previous_school?.trim() || null,
    ]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[admissions POST]', err.message);
    res.status(500).json({ error: 'Unable to create application' });
  }
});

// Correct a parent email on an existing application before sending assessment updates.
router.put('/:id/parent-email', authorize(...STAFF_ROLES), async (req, res) => {
  const parent_email = String(req.body.parent_email || '').trim();
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(parent_email)) {
    return res.status(400).json({ error: 'Enter a valid parent email address.' });
  }
  try {
    const result = await pool.query(
      'UPDATE admissions SET parent_email=$1 WHERE id=$2 AND school_id=$3 RETURNING id, parent_email',
      [parent_email, req.params.id, req.user.school_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Application not found' });
    logAudit(req, {
      action: 'admission_parent_email_updated',
      entityType: 'admission',
      entityId: req.params.id,
      after: { parent_email },
    });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('[admissions parent email]', err.message);
    res.status(500).json({ error: 'Unable to update parent email' });
  }
});

// Schedule or record an assessment. Passing creates a fresh, 14-day parent document link.
router.put('/:id/assessment', authorize(...STAFF_ROLES), async (req, res) => {
  const { assessment_status, assessment_at, assessment_notes } = req.body;
  const allowed = ['scheduled', 'passed', 'failed'];
  if (!allowed.includes(assessment_status)) {
    return res.status(400).json({ error: 'Assessment status must be scheduled, passed or failed.' });
  }
  if (assessment_status === 'scheduled' && !assessment_at) {
    return res.status(400).json({ error: 'Choose an assessment date and time.' });
  }
  if (assessment_at && Number.isNaN(Date.parse(assessment_at))) {
    return res.status(400).json({ error: 'Assessment date and time is invalid.' });
  }

  const client = await pool.connect();
  let admission;
  let updated;
  let uploadUrl = null;
  try {
    await client.query('BEGIN');
    admission = await admissionById(req.params.id, req.user.school_id, client);
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }
    if (admission.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This application is already closed and cannot be reassessed.' });
    }
    if (assessment_status === 'passed' && !admission.parent_email) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Add the parent email address before issuing the document upload link.' });
    }

    let tokenHash = null;
    let tokenExpiry = null;
    if (assessment_status === 'passed') {
      const token = issueDocumentToken();
      tokenHash = token.tokenHash;
      tokenExpiry = token.expiresAt;
      uploadUrl = token.url;
    }

    const result = await client.query(`
      UPDATE admissions
      SET assessment_status=$1,
          assessment_at=$2,
          assessment_notes=$3,
          assessment_updated_at=NOW(),
          assessment_updated_by=$4,
          document_token_hash=$5,
          document_token_expires_at=$6,
          documents_complete=CASE WHEN $1='passed' THEN false ELSE documents_complete END,
          documents_reviewed_at=CASE WHEN $1='passed' THEN NULL ELSE documents_reviewed_at END
      WHERE id=$7 AND school_id=$8
      RETURNING *
    `, [
      assessment_status,
      assessment_at || null,
      assessment_notes?.trim() || null,
      req.user.id,
      tokenHash,
      tokenExpiry,
      req.params.id,
      req.user.school_id,
    ]);
    updated = result.rows[0];
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions assessment]', err.message);
    return res.status(500).json({ error: 'Unable to update assessment' });
  } finally {
    client.release();
  }

  const name = escapeHtml(studentName(admission));
  const date = assessment_at ? new Date(assessment_at).toLocaleString('en-ZM', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  let subject;
  let html;
  let text;
  if (assessment_status === 'scheduled') {
    subject = 'Pebbles College assessment scheduled';
    html = `<p>Dear ${escapeHtml(admission.parent_name || 'Parent/Guardian')},</p><p>An admission assessment for <strong>${name}</strong> has been scheduled for <strong>${escapeHtml(date)}</strong>.</p><p>Please contact the school if you need to discuss the appointment.</p><p>Pebbles College Admissions</p>`;
    text = `An admission assessment for ${studentName(admission)} is scheduled for ${date}.`;
  } else if (assessment_status === 'passed') {
    subject = 'Next step: Pebbles College admission documents';
    html = `<p>Dear ${escapeHtml(admission.parent_name || 'Parent/Guardian')},</p><p>We are pleased to let you know that <strong>${name}</strong> has passed the admission assessment.</p><p>Please use the secure link below to submit the required admission documents within 14 days:</p><p><a href="${uploadUrl}">Upload admission documents</a></p><p>For your child's privacy, please do not forward this link. The school will review the documents and contact you about the next step.</p><p>Pebbles College Admissions</p>`;
    text = ` ${studentName(admission)} has passed the admission assessment. Upload required documents within 14 days: ${uploadUrl}`;
  } else {
    subject = 'Pebbles College admission assessment update';
    html = `<p>Dear ${escapeHtml(admission.parent_name || 'Parent/Guardian')},</p><p>Thank you for bringing <strong>${name}</strong> for the admission assessment.</p><p>Following the assessment, we are unable to progress this application at this time. Our Admissions team will be available to discuss the outcome with you.</p><p>Pebbles College Admissions</p>`;
    text = `The admission assessment for ${studentName(admission)} has been marked as not passed. Please contact the Admissions team to discuss the outcome.`;
  }
  const emailSent = await sendParentMail(admission.parent_email, subject, html, text);
  logAudit(req, {
    action: `assessment_${assessment_status}`,
    entityType: 'admission',
    entityId: req.params.id,
    entityLabel: studentName(admission),
    before: { assessment_status: admission.assessment_status },
    after: { assessment_status, assessment_at: updated.assessment_at },
  });
  res.json({ ...updated, email_sent: emailSent, upload_link_issued: assessment_status === 'passed' && !!uploadUrl });
});

// Issue a replacement secure document link after a passed assessment.
router.post('/:id/documents/request', authorize(...STAFF_ROLES), async (req, res) => {
  try {
    const admission = await admissionById(req.params.id, req.user.school_id);
    if (!admission) return res.status(404).json({ error: 'Application not found' });
    if (admission.status !== 'pending' || admission.assessment_status !== 'passed') {
      return res.status(409).json({ error: 'The parent upload link is only available for an active application after the assessment is passed.' });
    }
    if (!admission.parent_email) {
      return res.status(400).json({ error: 'This application has no parent email address.' });
    }

    const token = issueDocumentToken();
    await pool.query(`
      UPDATE admissions
      SET document_token_hash=$1, document_token_expires_at=$2
      WHERE id=$3 AND school_id=$4
    `, [token.tokenHash, token.expiresAt, req.params.id, req.user.school_id]);

    const emailSent = await sendParentMail(
      admission.parent_email,
      'Pebbles College: secure document upload link',
      `<p>Dear ${escapeHtml(admission.parent_name || 'Parent/Guardian')},</p><p>Please use the secure link below to upload documents for <strong>${escapeHtml(studentName(admission))}</strong> within 14 days:</p><p><a href="${token.url}">Upload admission documents</a></p><p>Pebbles College Admissions</p>`,
      `Upload admission documents for ${studentName(admission)} within 14 days: ${token.url}`
    );
    logAudit(req, {
      action: 'admission_documents_link_resent',
      entityType: 'admission',
      entityId: req.params.id,
      entityLabel: studentName(admission),
    });
    res.json({ success: true, email_sent: emailSent });
  } catch (err) {
    console.error('[admissions documents request]', err.message);
    res.status(500).json({ error: 'Unable to issue a new document link' });
  }
});

// Return document metadata only. Storage keys never leave the server.
router.get('/:id/documents', authorize(...STAFF_ROLES), async (req, res) => {
  try {
    const admission = await admissionById(req.params.id, req.user.school_id);
    if (!admission) return res.status(404).json({ error: 'Application not found' });
    const result = await pool.query(`
      SELECT id, document_type, file_name, mime_type, size_bytes,
             review_status, review_notes, reviewed_at, uploaded_at
      FROM admission_documents
      WHERE admission_id=$1 AND school_id=$2
      ORDER BY uploaded_at ASC
    `, [req.params.id, req.user.school_id]);
    res.json({
      required_document_types: requiredDocumentTypes(admission.grade_applied),
      documents: result.rows.map(row => ({ ...row, document_label: DOCUMENT_LABELS[row.document_type] || row.document_type })),
    });
  } catch (err) {
    console.error('[admissions documents GET]', err.message);
    res.status(500).json({ error: 'Unable to load admission documents' });
  }
});

// Accept or reject an uploaded document. Admission is complete only when every
// required document type is present and accepted.
router.put('/:id/documents/:documentId/review', authorize(...STAFF_ROLES), async (req, res) => {
  const { review_status, review_notes } = req.body;
  if (!['accepted', 'rejected'].includes(review_status)) {
    return res.status(400).json({ error: 'Choose accepted or rejected.' });
  }
  const client = await pool.connect();
  let admission;
  let document;
  let complete = false;
  try {
    await client.query('BEGIN');
    admission = await admissionById(req.params.id, req.user.school_id, client);
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }
    const updated = await client.query(`
      UPDATE admission_documents
      SET review_status=$1, review_notes=$2, reviewed_by=$3, reviewed_at=NOW()
      WHERE id=$4 AND admission_id=$5 AND school_id=$6
      RETURNING id, document_type, file_name, review_status, review_notes, reviewed_at, uploaded_at
    `, [
      review_status,
      review_notes?.trim() || null,
      req.user.id,
      req.params.documentId,
      req.params.id,
      req.user.school_id,
    ]);
    document = updated.rows[0];
    if (!document) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Document not found' });
    }

    const types = await client.query(`
      SELECT document_type, review_status
      FROM admission_documents
      WHERE admission_id=$1 AND school_id=$2
    `, [req.params.id, req.user.school_id]);
    const requiredTypes = requiredDocumentTypes(admission.grade_applied);
    complete = requiredTypes.every(type =>
      types.rows.some(row => row.document_type === type && row.review_status === 'accepted')
    ) && types.rows.every(row => row.review_status === 'accepted');

    await client.query(`
      UPDATE admissions
      SET documents_complete=$1,
          documents_reviewed_at=CASE WHEN $1 THEN NOW() ELSE NULL END
      WHERE id=$2 AND school_id=$3
    `, [complete, req.params.id, req.user.school_id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions document review]', err.message);
    return res.status(500).json({ error: 'Unable to review document' });
  } finally {
    client.release();
  }

  let emailSent = false;
  if (document.review_status === 'rejected' && admission.parent_email) {
    emailSent = await sendParentMail(
      admission.parent_email,
      'Action required: Pebbles College admission document',
      `<p>Dear ${escapeHtml(admission.parent_name || 'Parent/Guardian')},</p><p>The ${escapeHtml(DOCUMENT_LABELS[document.document_type] || document.document_type)} submitted for <strong>${escapeHtml(studentName(admission))}</strong> could not be accepted.</p><p>Reason: ${escapeHtml(document.review_notes || 'Please contact the Admissions team for guidance.')}</p><p>Please use your most recent secure document upload link to submit a replacement. Contact the school if your link has expired.</p><p>Pebbles College Admissions</p>`,
      `The ${DOCUMENT_LABELS[document.document_type] || document.document_type} for ${studentName(admission)} could not be accepted. ${document.review_notes || 'Please contact the Admissions team.'}`
    );
  } else if (complete && !admission.documents_complete && admission.parent_email) {
    emailSent = await sendParentMail(
      admission.parent_email,
      'Pebbles College admission documents accepted',
      `<p>Dear ${escapeHtml(admission.parent_name || 'Parent/Guardian')},</p><p>The required admission documents for <strong>${escapeHtml(studentName(admission))}</strong> have now been reviewed and accepted.</p><p>Your application is ready for the school's final admission decision. Our Admissions team will contact you about enrolment.</p><p>Pebbles College Admissions</p>`,
      `The required admission documents for ${studentName(admission)} have been reviewed and accepted. The Admissions team will contact you about enrolment.`
    );
  }

  logAudit(req, {
    action: `admission_document_${review_status}`,
    entityType: 'admission_document',
    entityId: req.params.documentId,
    entityLabel: document.file_name,
    after: { review_status, documents_complete: complete },
  });
  res.json({ ...document, documents_complete: complete, email_sent: emailSent });
});

// Stream a file only to authenticated admission staff.
router.get('/:id/documents/:documentId/download', authorize(...STAFF_ROLES), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT storage_key, file_name, mime_type
      FROM admission_documents
      WHERE id=$1 AND admission_id=$2 AND school_id=$3
    `, [req.params.documentId, req.params.id, req.user.school_id]);
    const row = result.rows[0];
    if (!row) return res.status(404).json({ error: 'Document not found' });
    const buffer = await readPrivateUploadedFile(row.storage_key);
    const safeName = row.file_name.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buffer);
  } catch (err) {
    console.error('[admissions document download]', err.message);
    res.status(500).json({ error: 'Unable to download document. Check private file storage configuration.' });
  }
});

// Approving is deliberately blocked until assessment has passed and all required
// documents have been accepted by staff. Other decisions (rejected/waitlisted)
// remain available while the application is in progress.
router.put('/:id/status', authorize(...STAFF_ROLES), async (req, res) => {
  const client = await pool.connect();
  let admission;
  let student = null;
  let resultRow;
  try {
    await client.query('BEGIN');
    const { status, notes, class_id } = req.body;
    if (!['approved', 'rejected', 'waitlisted'].includes(status)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Invalid application status.' });
    }

    const admissionRes = await client.query(
      'SELECT * FROM admissions WHERE id=$1 AND school_id=$2 FOR UPDATE',
      [req.params.id, req.user.school_id]
    );
    admission = admissionRes.rows[0];
    if (!admission) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Application not found' });
    }

    if (admission.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This application has already received a final decision.' });
    }

    if (status === 'approved') {
      if (admission.assessment_status !== 'passed') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The student must pass the admission assessment before approval.' });
      }
      if (!admission.documents_complete) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Required admission documents must be uploaded and accepted before approval.' });
      }
    }

    if (status === 'approved' && !admission.student_id) {
      const countRes = await client.query('SELECT COUNT(*) FROM students WHERE school_id=$1', [req.user.school_id]);
      const num = String(parseInt(countRes.rows[0].count, 10) + 1).padStart(4, '0');
      const student_number = `STU-${new Date().getFullYear()}-${num}`;

      const studentRes = await client.query(`
        INSERT INTO students (school_id, student_number, first_name, last_name, gender, date_of_birth, admission_date, class_id)
        VALUES ($1,$2,$3,$4,$5,$6,NOW(),$7) RETURNING *
      `, [
        req.user.school_id, student_number, admission.first_name, admission.last_name,
        admission.gender || null, admission.date_of_birth || null, class_id || null,
      ]);
      student = studentRes.rows[0];

      if (class_id) {
        const yearRes = await client.query(
          'SELECT id FROM academic_years WHERE school_id=$1 AND is_current=true',
          [req.user.school_id]
        );
        const academicYearId = yearRes.rows[0]?.id ?? null;
        if (academicYearId) {
          const termRes = await client.query(
            'SELECT id FROM terms WHERE academic_year_id=$1 AND is_current=true',
            [academicYearId]
          );
          await client.query(
            'INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id) VALUES ($1,$2,$3,$4)',
            [student.id, class_id, academicYearId, termRes.rows[0]?.id ?? null]
          );
        }
      }

      if (admission.parent_email || admission.parent_name) {
        let parentId = null;
        if (admission.parent_email) {
          const existing = await client.query(
            'SELECT id FROM parents WHERE school_id=$1 AND LOWER(email)=LOWER($2)',
            [req.user.school_id, admission.parent_email]
          );
          if (existing.rows[0]) parentId = existing.rows[0].id;
        }
        if (!parentId) {
          const nameParts = (admission.parent_name || 'Parent Guardian').trim().split(/\s+/);
          const parentRes = await client.query(
            'INSERT INTO parents (school_id, first_name, last_name, phone, email) VALUES ($1,$2,$3,$4,$5) RETURNING id',
            [req.user.school_id, nameParts[0], nameParts.slice(1).join(' ') || '—', admission.parent_phone || null, admission.parent_email || null]
          );
          parentId = parentRes.rows[0].id;
        }
        await client.query(`
          INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
          VALUES ($1,$2,'guardian',true)
          ON CONFLICT (parent_id, student_id) DO NOTHING
        `, [parentId, student.id]);
      }
    }

    const updated = await client.query(`
      UPDATE admissions
      SET status=$1, notes=$2, reviewed_by=$3, reviewed_at=NOW(),
          student_id=COALESCE(student_id,$4),
          document_token_hash=NULL, document_token_expires_at=NULL
      WHERE id=$5 AND school_id=$6
      RETURNING *
    `, [status, notes || null, req.user.id, student?.id || null, req.params.id, req.user.school_id]);
    resultRow = updated.rows[0];
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[admissions status]', err.message, err.detail || '');
    return res.status(500).json({ error: err.detail || err.message || 'Unable to update application' });
  } finally {
    client.release();
  }

  const emailSubject = status === 'approved'
    ? 'Pebbles College admission approved'
    : status === 'rejected'
      ? 'Pebbles College admission application update'
      : status === 'waitlisted'
        ? 'Pebbles College admission waitlist update'
        : 'Pebbles College admission status update';
  const emailText = status === 'approved'
    ? `The admission for ${studentName(admission)} has been approved. The school will contact you with enrolment details.`
    : status === 'rejected'
      ? `Thank you for applying to Pebbles College for ${studentName(admission)}. The application has not been approved at this time. Please contact the school for further information.`
      : status === 'waitlisted'
        ? `The application for ${studentName(admission)} has been placed on the waitlist. The Admissions team will contact you when there is an update.`
        : `The application for ${studentName(admission)} has been updated to ${status}.`;
  const emailHtml = `<p>Dear ${escapeHtml(admission.parent_name || 'Parent/Guardian')},</p><p>${escapeHtml(emailText)}</p><p>Pebbles College Admissions</p>`;
  const emailSent = await sendParentMail(admission.parent_email, emailSubject, emailHtml, emailText);

  logAudit(req, {
    action: status,
    entityType: 'admission',
    entityId: req.params.id,
    entityLabel: studentName(admission),
    before: { status: admission.status },
    after: { status, student_id: student?.id || admission.student_id },
  });
  res.json({ ...resultRow, student, email_sent: emailSent });
});

module.exports = router;
