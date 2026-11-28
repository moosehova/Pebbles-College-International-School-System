/**
 * Comprehensive admissions test suite.
 *
 * Covers: parent registration, email verification, application lifecycle,
 * access control, document upload, staff operations, approval and student
 * creation, and duplicate-approval prevention.
 *
 * Tests run against the shared Neon DB; unique IDs prevent collisions across
 * runs, and afterAll cleans up all created rows.
 */
const request = require('supertest');
const { app, loginAsAdmin, extractCookie, waitForMigrations, activateParent } = require('./helpers');
const pool = require('../src/config/database');

// ── Unique identifiers for this run ──────────────────────────────────────────
const RUN_ID = Date.now();
const EMAIL_P1 = `adm-test-p1-${RUN_ID}@test.internal`;
const EMAIL_P2 = `adm-test-p2-${RUN_ID}@test.internal`;

// ── Minimal valid PDF (magic bytes %PDF) ─────────────────────────────────────
const MINIMAL_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
  '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n' +
  '3 0 obj<</Type/Page/MediaBox[0 0 3 3]>>endobj\n' +
  'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n' +
  '0000000058 00000 n \n0000000115 00000 n \n' +
  'trailer<</Size 4/Root 1 0 R>>\nstartxref\n190\n%%EOF\n'
);
// Not a PDF — will fail magic byte check
const FAKE_PDF = Buffer.from('this is not a pdf file at all');

// ── Shared test state ─────────────────────────────────────────────────────────
let userId1, userId2;
let bearerToken1, bearerToken2;
let adminToken;
let draftAdmissionId;   // created by parent 1
let documentAdmissionId; // isolated passed-assessment fixture for upload tests
let admission2Id;       // created by parent 2
let uploadedDocId;
let approvedAdmissionId;
let createdStudentId;

// ── Setup ─────────────────────────────────────────────────────────────────────
beforeAll(async () => {
  await waitForMigrations();

  // ── Register & activate parent 1 ──────────────────────────────────────────
  await request(app).post('/api/auth/register-parent').send({
    first_name: 'Test', last_name: 'Parent', email: EMAIL_P1, password: 'Adm1ssion@Test',
  });
  const act1 = await activateParent(EMAIL_P1, 'Adm1ssion@Test');
  userId1 = act1.rows[0]?.id;

  const login1 = await request(app).post('/api/auth/login')
    .send({ email: EMAIL_P1, password: 'Adm1ssion@Test' });
  bearerToken1 = login1.body.token;

  // ── Register & activate parent 2 ──────────────────────────────────────────
  await request(app).post('/api/auth/register-parent').send({
    first_name: 'Other', last_name: 'Parent', email: EMAIL_P2, password: 'Adm1ssion@Test',
  });
  const act2 = await activateParent(EMAIL_P2, 'Adm1ssion@Test');
  userId2 = act2.rows[0]?.id;

  const login2 = await request(app).post('/api/auth/login')
    .send({ email: EMAIL_P2, password: 'Adm1ssion@Test' });
  bearerToken2 = login2.body.token;

  // ── Admin bearer token ─────────────────────────────────────────────────────
  const adminLogin = await loginAsAdmin();
  adminToken = adminLogin.token;

  // Separate application fixture for post-assessment document upload tests.
  const documentApp = await request(app)
    .post('/api/admissions/my')
    .set('Authorization', `Bearer ${bearerToken1}`)
    .send({ first_name: 'Document', last_name: 'Applicant', grade_applied: 'Grade 3' });
  documentAdmissionId = documentApp.body.id;
  const documentScope = await pool.query('SELECT school_id FROM admissions WHERE id=$1', [documentAdmissionId]);
  const documentSchoolId = documentScope.rows[0].school_id;
  await pool.query("UPDATE admissions SET stage='documents_required' WHERE id=$1", [documentAdmissionId]);
  await pool.query(
    `INSERT INTO admission_assessments
       (school_id, admission_id, scheduled_date, scheduled_time, location, attendance, outcome, created_by)
     VALUES ($1,$2,CURRENT_DATE - 1,'09:00','Pebbles College','present','passed',$3)`,
    [documentSchoolId, documentAdmissionId, userId1]
  );
  await pool.query(
    `INSERT INTO admission_document_requests (school_id, admission_id, doc_type, requested_by)
     VALUES ($1,$2,'birth_certificate',$3)`,
    [documentSchoolId, documentAdmissionId, userId1]
  );
  await pool.query(
    `INSERT INTO admission_document_requests (school_id, admission_id, doc_type, requested_by)
     VALUES ($1,$2,'other',$3)`,
    [documentSchoolId, documentAdmissionId, userId1]
  );
}, 30000);

// ── Teardown ─────────────────────────────────────────────────────────────────
afterAll(async () => {
  if (createdStudentId) {
    // Clear the FK on admissions before deleting the student
    await pool.query('UPDATE admissions SET student_id = NULL WHERE student_id = $1', [createdStudentId]);
    await pool.query('DELETE FROM parent_student_links WHERE student_id = $1', [createdStudentId]);
    await pool.query('DELETE FROM enrollments WHERE student_id = $1', [createdStudentId]);
    await pool.query('DELETE FROM students WHERE id = $1', [createdStudentId]);
  }
  for (const id of [approvedAdmissionId, draftAdmissionId, admission2Id, documentAdmissionId].filter(Boolean)) {
    await pool.query('DELETE FROM admission_activity WHERE admission_id = $1', [id]);
    await pool.query('DELETE FROM admission_document_requests WHERE admission_id = $1', [id]);
    await pool.query('DELETE FROM admission_documents WHERE admission_id = $1', [id]);
    await pool.query('DELETE FROM admissions          WHERE id = $1',           [id]);
  }
  // parents.user_id FK references users — must delete parents before users
  for (const uid of [userId1, userId2].filter(Boolean)) {
    await pool.query('DELETE FROM email_verification_tokens WHERE user_id = $1', [uid]);
    await pool.query('DELETE FROM parents WHERE user_id = $1', [uid]);
    await pool.query('DELETE FROM users   WHERE id = $1',      [uid]);
  }
  await pool.end();
}, 20000);

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Registration & authentication
// ═══════════════════════════════════════════════════════════════════════════════
describe('admissions — registration & authentication', () => {
  test('duplicate registration with an active account returns 409', async () => {
    const res = await request(app).post('/api/auth/register-parent').send({
      first_name: 'Dup', last_name: 'Test', email: EMAIL_P1, password: 'Adm1ssion@Test',
    });
    expect(res.status).toBe(409);
  });

  test('login returns JWT in body and cookie (dual-delivery)', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: EMAIL_P1, password: 'Adm1ssion@Test' });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(extractCookie(res, 'token')).toBeTruthy();
    expect(res.body.user.role).toBe('parent');
  });

  test('unactivated parent account is rejected on login', async () => {
    const unactEmail = `adm-unact-${RUN_ID}@test.internal`;
    await request(app).post('/api/auth/register-parent').send({
      first_name: 'Un', last_name: 'Act', email: unactEmail, password: 'Adm1ssion@Test',
    });
    const res = await request(app).post('/api/auth/login')
      .send({ email: unactEmail, password: 'Adm1ssion@Test' });
    expect(res.status).toBe(401);
    // Clean up: parents FK references users, so delete in dependency order
    await pool.query('DELETE FROM parents WHERE user_id = (SELECT id FROM users WHERE email = $1)', [unactEmail]);
    await pool.query('DELETE FROM users WHERE email = $1', [unactEmail]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Application lifecycle (parent side)
// ═══════════════════════════════════════════════════════════════════════════════
describe('admissions — application lifecycle', () => {
  test('parent creates a draft application', async () => {
    const res = await request(app)
      .post('/api/admissions/my')
      .set('Authorization', `Bearer ${bearerToken1}`)
      .send({ first_name: 'Alice', last_name: 'Smith', grade_applied: 'Grade 1' });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.stage).toBe('draft');
    draftAdmissionId = res.body.id;
  });

  test('parent retrieves their application list', async () => {
    const res = await request(app)
      .get('/api/admissions/my')
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    const found = res.body.find(a => a.id === draftAdmissionId);
    expect(found).toBeTruthy();
  });

  test('parent retrieves a single application by id', async () => {
    const res = await request(app)
      .get(`/api/admissions/my/${draftAdmissionId}`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(draftAdmissionId);
  });

  test('parent updates the draft', async () => {
    const res = await request(app)
      .patch(`/api/admissions/my/${draftAdmissionId}`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .send({ grade_applied: 'Grade 2', parent_name: 'Test Parent', parent_phone: '+260977000001' });
    expect(res.status).toBe(200);
    expect(res.body.grade_applied).toBe('Grade 2');
  });

  test('submission with missing required fields returns 400', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${draftAdmissionId}/submit`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .send({});
    expect(res.status).toBe(400);
  });

  test('parent submits the application and gets an application_reference', async () => {
    // First fill in all required fields (academic_year_target is required by submit)
    await request(app)
      .patch(`/api/admissions/my/${draftAdmissionId}`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .send({
        first_name: 'Alice', last_name: 'Smith',
        date_of_birth: '2016-05-10', gender: 'female',
        grade_applied: 'Grade 2', academic_year_target: '2026',
        parent_name: 'Test Parent', parent_phone: '+260977000001',
        parent_email: EMAIL_P1,
      });

    // The submit validator uses express-validator .equals('true') which requires
    // the string "true" rather than a JSON boolean — send it as a form-safe string.
    const res = await request(app)
      .post(`/api/admissions/my/${draftAdmissionId}/submit`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .send({ declaration_accepted: 'true' });
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('submitted');
    expect(res.body.application_reference).toMatch(/^PCI-\d{4}-\d{6}$/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Access control (parent vs parent)
// ═══════════════════════════════════════════════════════════════════════════════
describe('admissions — parent access control', () => {
  beforeAll(async () => {
    // Create a separate application owned by parent 2
    const r = await request(app)
      .post('/api/admissions/my')
      .set('Authorization', `Bearer ${bearerToken2}`)
      .send({ first_name: 'Bob', last_name: 'Jones', grade_applied: 'Grade 3' });
    admission2Id = r.body.id;
  });

  test('unauthenticated request to parent admissions is rejected', async () => {
    const res = await request(app).get('/api/admissions/my');
    expect(res.status).toBe(401);
  });

  test('parent 1 cannot read parent 2\'s application', async () => {
    const res = await request(app)
      .get(`/api/admissions/my/${admission2Id}`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(404);
  });

  test('parent 1 cannot patch parent 2\'s application', async () => {
    const res = await request(app)
      .patch(`/api/admissions/my/${admission2Id}`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .send({ grade_applied: 'Grade 5' });
    expect(res.status).toBe(404);
  });

  test('parent cannot access the staff admissions list', async () => {
    const res = await request(app)
      .get('/api/admissions')
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(403);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Document upload
// ═══════════════════════════════════════════════════════════════════════════════
describe('admissions — document upload', () => {
  test('parent uploads a valid PDF document', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${documentAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'birth_certificate')
      .attach('file', MINIMAL_PDF, { filename: 'birth_cert.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    uploadedDocId = res.body.id;
  });

  test('parent upload is rejected when the file does not start with PDF magic bytes', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${documentAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'other')
      .attach('file', FAKE_PDF, { filename: 'fake.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(400);
  });

  test('parent 2 cannot download parent 1\'s document', async () => {
    if (!uploadedDocId) return; // skip if upload was not configured
    const res = await request(app)
      .get(`/api/admissions/my/${documentAdmissionId}/documents/${uploadedDocId}/download`)
      .set('Authorization', `Bearer ${bearerToken2}`);
    expect(res.status).toBe(404);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 5. Staff operations
// ═══════════════════════════════════════════════════════════════════════════════
describe('admissions — staff operations', () => {
  test('admin lists all applications', async () => {
    const res = await request(app)
      .get('/api/admissions')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  test('admin lists applications filtered by stage', async () => {
    const res = await request(app)
      .get('/api/admissions?stage=submitted')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    res.body.forEach(a => expect(a.stage).toBe('submitted'));
  });

  test('admin gets single application detail with documents and activity', async () => {
    const res = await request(app)
      .get(`/api/admissions/${draftAdmissionId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(draftAdmissionId);
    expect(Array.isArray(res.body.documents)).toBe(true);
    expect(Array.isArray(res.body.activity)).toBe(true);
  });

  test('admin transitions application stage', async () => {
    const res = await request(app)
      .patch(`/api/admissions/${draftAdmissionId}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'under_review', note: 'Reviewing documents' });
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('under_review');
  });

  test('stage transition with an invalid stage value returns 400', async () => {
    const res = await request(app)
      .patch(`/api/admissions/${draftAdmissionId}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'flying_saucer' });
    expect(res.status).toBe(400);
  });

  test('admin adds an internal note', async () => {
    const res = await request(app)
      .post(`/api/admissions/${draftAdmissionId}/notes`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'All documents look good.', visibility: 'internal' });
    expect(res.status).toBe(201);
    expect(res.body.action).toBe('internal_note');
  });

  test('internal note is not visible in parent activity feed', async () => {
    const res = await request(app)
      .get(`/api/admissions/my/${draftAdmissionId}/activity`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    const internalNotes = res.body.filter(a => a.action === 'internal_note');
    expect(internalNotes.length).toBe(0);
  });

  test('admin lists documents for an application', async () => {
    const res = await request(app)
      .get(`/api/admissions/${draftAdmissionId}/documents`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 6. Approval and student creation
// ═══════════════════════════════════════════════════════════════════════════════
describe('admissions — approval and student creation', () => {
  beforeAll(async () => {
    // Create a fresh submitted application specifically for approval testing.
    // Using admin POST since it starts in 'submitted' stage without the full
    // parent portal submit flow.
    const r = await request(app)
      .post('/api/admissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        first_name: 'Eve', last_name: 'Approval',
        grade_applied: 'Grade 1',
        parent_name: 'Eve Parent', parent_phone: '+260977000099',
        parent_email: `adm-eve-${RUN_ID}@test.internal`,
      });
    approvedAdmissionId = r.body.id;
    const approvalScope = await pool.query('SELECT school_id FROM admissions WHERE id=$1', [approvedAdmissionId]);
    const approvalSchoolId = approvalScope.rows[0].school_id;

    await pool.query(
      `INSERT INTO admission_assessments
         (school_id, admission_id, scheduled_date, scheduled_time, location, attendance, outcome, created_by)
       VALUES ($1,$2,CURRENT_DATE - 1,'10:00','Pebbles College','present','passed',$3)`,
      [approvalSchoolId, approvedAdmissionId, userId1]
    );
    const approvalDoc = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path,
          file_size, mime_type, review_status, reviewed_by, reviewed_at)
       VALUES ($1,$2,$3,'birth_certificate','test-birth-certificate.pdf','test-only/approved-document.pdf',
               128,'application/pdf','approved',$3,NOW())
       RETURNING id`,
      [approvalSchoolId, approvedAdmissionId, userId1]
    );
    await pool.query(
      `INSERT INTO admission_document_requests
         (school_id, admission_id, doc_type, status, requested_by, fulfilled_at, fulfilled_doc_id)
       VALUES ($1,$2,'birth_certificate','fulfilled',$3,NOW(),$4)`,
      [approvalSchoolId, approvedAdmissionId, userId1, approvalDoc.rows[0].id]
    );
    await pool.query(
      `INSERT INTO admission_fee_payments
         (school_id, admission_id, fee_type, amount_due, amount_paid, payment_method,
          verification_status, verified_by, verified_at, recorded_by)
       VALUES ($1,$2,'assessment',300,300,'cash','verified',$3,NOW(),$3)`,
      [approvalSchoolId, approvedAdmissionId, userId1]
    );
    await pool.query("UPDATE admissions SET stage='decision_pending' WHERE id=$1", [approvedAdmissionId]);
  });

  test('admin creates a staff-entered application', async () => {
    expect(approvedAdmissionId).toBeDefined();
  });

  test('POST /api/admissions without required fields returns 400', async () => {
    const res = await request(app)
      .post('/api/admissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ grade_applied: 'Grade 1' }); // missing first_name, last_name
    expect(res.status).toBe(400);
  });

  test('admin approves the application and a student record is created', async () => {
    const res = await request(app)
      .put(`/api/admissions/${approvedAdmissionId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', notes: 'Welcome to Pebbles College!' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('approved');
    expect(res.body.stage).toBe('enrolment_pending'); // Phase 2.5C: no class_id → enrolment_pending
    expect(res.body.student).toBeTruthy();
    expect(res.body.student.student_number).toMatch(/^STU-\d{4}-\d{4}$/);
    createdStudentId = res.body.student.id;
  });

  test('status and stage are consistent after approval', async () => {
    const r = await pool.query(
      'SELECT status, stage FROM admissions WHERE id = $1',
      [approvedAdmissionId]
    );
    expect(r.rows[0].status).toBe('approved');
    expect(r.rows[0].stage).toBe('enrolment_pending'); // Phase 2.5C: no class_id → enrolment_pending
  });

  test('approving the same application a second time returns 409', async () => {
    const res = await request(app)
      .put(`/api/admissions/${approvedAdmissionId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already been approved/i);
  });

  test('only one student record exists for the approved application', async () => {
    const r = await pool.query(
      'SELECT student_id FROM admissions WHERE id = $1',
      [approvedAdmissionId]
    );
    const studentId = r.rows[0]?.student_id;
    expect(studentId).toBeDefined();
    // Confirm exactly one student with that ID exists
    const sr = await pool.query('SELECT id FROM students WHERE id = $1', [studentId]);
    expect(sr.rowCount).toBe(1);
  });

  test('rejecting an application updates both status and stage', async () => {
    const res = await request(app)
      .put(`/api/admissions/${draftAdmissionId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'rejected', notes: 'Waitlist full.' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('rejected');
    expect(res.body.stage).toBe('rejected');
  });

  test('using an invalid status value returns 400', async () => {
    const res = await request(app)
      .put(`/api/admissions/${approvedAdmissionId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'maybe' });
    expect(res.status).toBe(400);
  });
});
