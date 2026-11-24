/**
 * Phase 2.5A security regression tests.
 *
 * Section A: Assessment privacy — parent GET /:id omits internal assessment fields
 * Section B: Activity strict allowlist — draft_created excluded; submitted included
 * Section C: ERP draft filter — staff list excludes stage='draft' applications
 * Section D: Message isolation — portal messages with admission_id excluded
 * Section E: Document request routes — create, cancel, parent view, fulfilment
 */
const request = require('supertest');
const { app, loginAsAdmin, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');

const RUN_ID = Date.now();
const EMAIL_P1 = `p25a-p1-${RUN_ID}@test.internal`;

let bearerToken1, adminToken;
let userId1, schoolId;
let testAdmissionId; // draft, used for A/B/D/E tests

// ── Setup ─────────────────────────────────────────────────────────────────────
beforeAll(async () => {
  await waitForMigrations();

  await request(app).post('/api/auth/register-parent').send({
    first_name: 'P25A', last_name: 'Parent', email: EMAIL_P1, password: 'P25aT3st@Pass',
  });
  const act = await pool.query(
    `UPDATE users SET is_active=true WHERE email=$1 RETURNING id`, [EMAIL_P1]
  );
  userId1 = act.rows[0]?.id;

  const l1 = await request(app).post('/api/auth/login')
    .send({ email: EMAIL_P1, password: 'P25aT3st@Pass' });
  bearerToken1 = l1.body.token;

  adminToken = (await loginAsAdmin()).token;

  // Create a draft admission
  const r = await request(app)
    .post('/api/admissions/my')
    .set('Authorization', `Bearer ${bearerToken1}`)
    .send({ first_name: 'TestKid', last_name: 'P25A', grade_applied: 'Grade 1' });
  testAdmissionId = r.body.id;

  // Retrieve school_id for direct DB inserts
  const admRow = await pool.query('SELECT school_id FROM admissions WHERE id=$1', [testAdmissionId]);
  schoolId = admRow.rows[0]?.school_id;
}, 30000);

// ── Teardown ─────────────────────────────────────────────────────────────────
afterAll(async () => {
  if (testAdmissionId) {
    await pool.query('DELETE FROM admission_document_requests WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_storage_orphans   WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_activity          WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_documents         WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_assessments       WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM messages                    WHERE from_user_id=$1', [userId1]);
    await pool.query('DELETE FROM admissions                  WHERE id=$1', [testAdmissionId]);
  }
  if (userId1) {
    await pool.query('DELETE FROM email_verification_tokens WHERE user_id=$1', [userId1]);
    await pool.query('DELETE FROM parents WHERE user_id=$1', [userId1]);
    await pool.query('DELETE FROM users   WHERE id=$1',      [userId1]);
  }
  await pool.end();
}, 20000);

// ═══════════════════════════════════════════════════════════════════════════════
// A. Assessment privacy
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5A — A. Assessment privacy', () => {
  beforeAll(async () => {
    await pool.query(
      `INSERT INTO admission_assessments
         (school_id, admission_id, scheduled_date, location, notes, attendance, outcome)
       VALUES ($1,$2,'2027-01-15','Room 101','Very promising student — fast-track recommended','present','pass')`,
      [schoolId, testAdmissionId]
    );
  });

  test('parent GET /:id includes assessments', async () => {
    const res = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.assessments)).toBe(true);
    expect(res.body.assessments.length).toBeGreaterThan(0);
  });

  test('parent assessment objects do not contain internal fields', async () => {
    const res = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    const assessment = res.body.assessments[0];
    expect(assessment).not.toHaveProperty('notes');
    expect(assessment).not.toHaveProperty('assigned_staff_id');
    expect(assessment).not.toHaveProperty('created_by');
    expect(assessment).not.toHaveProperty('updated_by');
  });

  test('parent assessment objects contain safe fields', async () => {
    const res = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    const assessment = res.body.assessments[0];
    expect(assessment).toHaveProperty('id');
    expect(assessment).toHaveProperty('scheduled_date');
    expect(assessment).toHaveProperty('location');
    expect(assessment).toHaveProperty('attendance');
    expect(assessment).toHaveProperty('outcome');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// B. Activity strict allowlist
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5A — B. Activity strict allowlist', () => {
  test('draft_created action is not visible in parent activity feed', async () => {
    const res = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}/activity`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    const draftEvents = res.body.filter(a => a.action === 'draft_created');
    expect(draftEvents.length).toBe(0);
  });

  test('internal_note is not visible in parent activity feed', async () => {
    // Add an internal note via staff endpoint
    await request(app)
      .post(`/api/admissions/${testAdmissionId}/notes`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ note: 'Internal staff note', visibility: 'internal' });

    const res = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}/activity`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    const internalNotes = res.body.filter(a => a.action === 'internal_note');
    expect(internalNotes.length).toBe(0);
  });

  test('stage_changed_to_under_review is not in parent activity feed', async () => {
    // Advance to submitted so we can add a stage change
    // Insert stage_changed_to_under_review directly (simulating a staff action)
    await pool.query(
      `INSERT INTO admission_activity (school_id, admission_id, action, actor_role)
       VALUES ($1,$2,'stage_changed_to_under_review','admin')`,
      [schoolId, testAdmissionId]
    );

    const res = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}/activity`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    const internalStageChange = res.body.filter(a => a.action === 'stage_changed_to_under_review');
    expect(internalStageChange.length).toBe(0);
  });

  test('stage_changed_to_documents_required IS visible in parent activity feed', async () => {
    await pool.query(
      `INSERT INTO admission_activity (school_id, admission_id, action, actor_role)
       VALUES ($1,$2,'stage_changed_to_documents_required','admin')`,
      [schoolId, testAdmissionId]
    );

    const res = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}/activity`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    const visible = res.body.filter(a => a.action === 'stage_changed_to_documents_required');
    expect(visible.length).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// C. ERP draft filter
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5A — C. ERP draft filter', () => {
  test('draft applications are not returned in the staff admissions list', async () => {
    // testAdmissionId is a draft
    const res = await request(app)
      .get('/api/admissions')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const drafts = res.body.filter(a => a.stage === 'draft');
    expect(drafts.length).toBe(0);
  });

  test('testAdmissionId (draft) is not in the staff list', async () => {
    const res = await request(app)
      .get('/api/admissions')
      .set('Authorization', `Bearer ${adminToken}`);
    const found = res.body.find(a => a.id === testAdmissionId);
    expect(found).toBeUndefined();
  });

  test('filtering by stage=submitted does not include drafts', async () => {
    const res = await request(app)
      .get('/api/admissions?stage=submitted')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    res.body.forEach(a => {
      expect(a.stage).not.toBe('draft');
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// D. Message isolation
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5A — D. Message isolation', () => {
  let isolatedMsgId;

  beforeAll(async () => {
    // Insert a message that is admission-scoped
    const r = await pool.query(
      `INSERT INTO messages (school_id, from_user_id, to_user_id, subject, body, admission_id)
       VALUES ($1,$2,NULL,'Admission doc note','Please review this document',$3) RETURNING id`,
      [schoolId, userId1, testAdmissionId]
    );
    isolatedMsgId = r.rows[0].id;
  });

  test('GET /portal/messages excludes admission-scoped messages', async () => {
    const res = await request(app)
      .get('/api/portal/messages')
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    const found = res.body.find(m => m.id === isolatedMsgId);
    expect(found).toBeUndefined();
  });

  test('a general message (admission_id NULL) is visible in GET /portal/messages', async () => {
    // Send a general message
    const send = await request(app)
      .post('/api/portal/messages')
      .set('Authorization', `Bearer ${bearerToken1}`)
      .send({ subject: 'General enquiry', body: 'Hello school' });
    expect(send.status).toBe(201);
    const generalId = send.body.id;

    const res = await request(app)
      .get('/api/portal/messages')
      .set('Authorization', `Bearer ${bearerToken1}`);
    const found = res.body.find(m => m.id === generalId);
    expect(found).toBeDefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// E. Document request routes
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5A — E. Document request routes', () => {
  let requestId;

  test('staff creates a document request', async () => {
    const res = await request(app)
      .post(`/api/admissions/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ doc_type: 'birth_certificate', note: 'Please upload a certified copy' });
    expect(res.status).toBe(201);
    expect(res.body.doc_type).toBe('birth_certificate');
    expect(res.body.status).toBe('open');
    requestId = res.body.id;
  });

  test('creating a duplicate open request for the same doc_type returns 409', async () => {
    const res = await request(app)
      .post(`/api/admissions/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ doc_type: 'birth_certificate' });
    expect(res.status).toBe(409);
  });

  test('staff lists document requests for an admission', async () => {
    const res = await request(app)
      .get(`/api/admissions/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    const found = res.body.find(r => r.id === requestId);
    expect(found).toBeDefined();
    expect(found.status).toBe('open');
  });

  test('parent views their document requests', async () => {
    const res = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    const found = res.body.find(r => r.id === requestId);
    expect(found).toBeDefined();
    expect(found.status).toBe('open');
    // Parent view must not expose requested_by (staff user id)
    expect(found).not.toHaveProperty('requested_by');
  });

  test('staff cancels the document request', async () => {
    const res = await request(app)
      .patch(`/api/admissions/${testAdmissionId}/document-requests/${requestId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
  });

  test('cancelling an already-cancelled request returns 404', async () => {
    const res = await request(app)
      .patch(`/api/admissions/${testAdmissionId}/document-requests/${requestId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  test('staff creates a second request and parent upload fulfils it', async () => {
    // Create a new open request for passport
    const createRes = await request(app)
      .post(`/api/admissions/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ doc_type: 'passport' });
    expect(createRes.status).toBe(201);
    const passportReqId = createRes.body.id;

    // Parent uploads a passport — should auto-fulfil the open request
    const MINIMAL_PDF = Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
      '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n' +
      '3 0 obj<</Type/Page/MediaBox[0 0 3 3]>>endobj\n' +
      'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n' +
      '0000000058 00000 n \n0000000115 00000 n \n' +
      'trailer<</Size 4/Root 1 0 R>>\nstartxref\n190\n%%EOF\n'
    );
    const uploadRes = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'passport')
      .attach('file', MINIMAL_PDF, { filename: 'passport.pdf', contentType: 'application/pdf' });
    expect(uploadRes.status).toBe(201);

    // Verify the request is now fulfilled
    const reqRes = await request(app)
      .get(`/api/admissions/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${adminToken}`);
    const passportReq = reqRes.body.find(r => r.id === passportReqId);
    expect(passportReq).toBeDefined();
    expect(passportReq.status).toBe('fulfilled');
    expect(passportReq.fulfilled_doc_id).toBeDefined();
  });
});
