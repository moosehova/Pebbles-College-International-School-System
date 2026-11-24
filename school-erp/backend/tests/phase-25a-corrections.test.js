/**
 * Phase 2.5A Corrections regression tests.
 *
 * 1. Canonical doc types: 400 on unsupported type for staff request + parent upload
 * 2. Concurrent duplicates: parallel POST document-requests → exactly one 201 + one 409
 * 3. Cross-school integrity: DB-level composite FK rejects mismatched school_id
 * 4. pool.connect() failure: orphan logged when pool.connect throws after storage save
 */
const request = require('supertest');
const { Pool } = require('pg');
const { app, loginAsAdmin, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');

const RUN_ID = Date.now();
const EMAIL_P1 = `corr-p1-${RUN_ID}@test.internal`;

let bearerToken1, adminToken;
let userId1, schoolId;
let testAdmissionId;

const MINIMAL_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
  '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n' +
  '3 0 obj<</Type/Page/MediaBox[0 0 3 3]>>endobj\n' +
  'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n' +
  '0000000058 00000 n \n0000000115 00000 n \n' +
  'trailer<</Size 4/Root 1 0 R>>\nstartxref\n190\n%%EOF\n'
);

beforeAll(async () => {
  await waitForMigrations();

  await request(app).post('/api/auth/register-parent').send({
    first_name: 'Corr', last_name: 'Parent', email: EMAIL_P1, password: 'CorrT3st@Pass',
  });
  const act = await pool.query(
    `UPDATE users SET is_active=true WHERE email=$1 RETURNING id`, [EMAIL_P1]
  );
  userId1 = act.rows[0]?.id;

  const l1 = await request(app).post('/api/auth/login')
    .send({ email: EMAIL_P1, password: 'CorrT3st@Pass' });
  bearerToken1 = l1.body.token;

  adminToken = (await loginAsAdmin()).token;

  const r = await request(app)
    .post('/api/admissions/my')
    .set('Authorization', `Bearer ${bearerToken1}`)
    .send({ first_name: 'CorrKid', last_name: 'Test', grade_applied: 'Grade 1' });
  testAdmissionId = r.body.id;

  const admRow = await pool.query('SELECT school_id FROM admissions WHERE id=$1', [testAdmissionId]);
  schoolId = admRow.rows[0]?.school_id;
}, 30000);

afterAll(async () => {
  if (testAdmissionId) {
    await pool.query('DELETE FROM admission_document_requests WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_storage_orphans   WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_activity          WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_documents         WHERE admission_id=$1', [testAdmissionId]);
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
// 1. Canonical doc types
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5A corrections — 1. Canonical doc types', () => {
  test('staff POST document-request with unsupported doc_type returns 400', async () => {
    const res = await request(app)
      .post(`/api/admissions/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ doc_type: 'blood_test_results' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unsupported document type/i);
  });

  test('parent upload with unsupported doc_type returns 400', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'blood_test_results')
      .attach('file', MINIMAL_PDF, { filename: 'blood.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unsupported document type/i);
  });

  test('staff POST with valid doc_type birth_certificate returns 201', async () => {
    const res = await request(app)
      .post(`/api/admissions/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ doc_type: 'birth_certificate' });
    expect(res.status).toBe(201);
    expect(res.body.doc_type).toBe('birth_certificate');
    // Cancel immediately so the slot is free for other tests
    await request(app)
      .patch(`/api/admissions/${testAdmissionId}/document-requests/${res.body.id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`);
  });

  test('parent upload with valid doc_type passport returns 201', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'passport')
      .attach('file', MINIMAL_PDF, { filename: 'passport.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(201);
    expect(res.body.doc_type).toBe('passport');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Concurrent duplicate document requests
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5A corrections — 2. Concurrent duplicate requests', () => {
  test('two parallel requests for the same doc_type produce exactly one 201 and one 409', async () => {
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/admissions/${testAdmissionId}/document-requests`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ doc_type: 'utility_bill' }),
      request(app)
        .post(`/api/admissions/${testAdmissionId}/document-requests`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ doc_type: 'utility_bill' }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    // Exactly one open request must exist in DB
    const dbRows = await pool.query(
      `SELECT id FROM admission_document_requests
       WHERE admission_id=$1 AND doc_type='utility_bill' AND status='open'`,
      [testAdmissionId]
    );
    expect(dbRows.rowCount).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Cross-school composite FK integrity (DB-level)
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5A corrections — 3. Cross-school composite FK integrity', () => {
  // A well-formed UUID that does not belong to any admission in this school
  const ALIEN_ADMISSION_ID = '00000000-0000-0000-0000-000000000001';
  // A real second school inserted in beforeAll so the simple school_id FK passes
  // and the composite tenant FK (school_id, admission_id) is proven responsible.
  let fakeSchoolId;

  beforeAll(async () => {
    const r = await pool.query(
      `INSERT INTO schools (name) VALUES ($1) RETURNING id`,
      ['Alien School (phase-25a-corrections test)']
    );
    fakeSchoolId = r.rows[0].id;
  }, 10000);

  afterAll(async () => {
    if (fakeSchoolId) {
      await pool.query('DELETE FROM schools WHERE id = $1', [fakeSchoolId]);
    }
  }, 10000);

  test('DB rejects admission_document_requests row with mismatched school_id (23503 fk_adr_school_admission)', async () => {
    // fakeSchoolId exists in schools → simple FK passes.
    // testAdmissionId exists in admissions but belongs to a different school_id.
    // The composite FK (school_id, admission_id) → admissions(school_id, id)
    // must be the reason for rejection: code 23503, constraint fk_adr_school_admission.
    await expect(
      pool.query(
        `INSERT INTO admission_document_requests
           (school_id, admission_id, doc_type, requested_by)
         VALUES ($1, $2, 'national_id',
           (SELECT id FROM users WHERE email='admin@pebblescollege.edu.zm' LIMIT 1))`,
        [fakeSchoolId, testAdmissionId]
      )
    ).rejects.toMatchObject({ code: '23503', constraint: 'fk_adr_school_admission' });
  });

  test('DB rejects admission_documents row with mismatched school_id (23503 fk_adoc_school_admission)', async () => {
    // Same pattern: fakeSchoolId exists in schools, testAdmissionId exists in
    // admissions, but the pair (fakeSchoolId, testAdmissionId) does not exist in
    // admissions — composite FK fk_adoc_school_admission must reject with 23503.
    await expect(
      pool.query(
        `INSERT INTO admission_documents
           (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path)
         VALUES ($1, $2, $3, 'other', 'test.pdf', 'private-admissions/fake-school-test/test.pdf')`,
        [fakeSchoolId, testAdmissionId, userId1]
      )
    ).rejects.toMatchObject({ code: '23503', constraint: 'fk_adoc_school_admission' });
  });

  test('application-level: staff cannot access an admission from a different school', async () => {
    // A well-formed UUID that does not belong to any admission in this school
    const res = await request(app)
      .get(`/api/admissions/${ALIEN_ADMISSION_ID}/document-requests`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  test('application-level: parent cannot upload to an admission from a different school', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${ALIEN_ADMISSION_ID}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'other')
      .attach('file', MINIMAL_PDF, { filename: 'test.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(404);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Storage orphan logged when pool.connect() fails
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5A corrections — 4. pool.connect() failure orphan', () => {
  test('when pool.connect() fails after storage save, orphan is logged and 500 returned', async () => {
    // pg's Pool.query() internally calls pool.connect(callback) with a function argument.
    // The route's explicit pool.connect() call has no arguments (returns a promise).
    // We distinguish the two by checking whether the first argument is a function.
    const originalConnect = Pool.prototype.connect;
    const connectSpy = jest.spyOn(pool, 'connect').mockImplementation(function (...args) {
      if (typeof args[0] !== 'function') {
        // No callback = explicit pool.connect() returning a promise — FAIL IT
        return Promise.reject(new Error('Pool exhausted (test-injected)'));
      }
      // Called with callback = pool.query() internal call — let it through
      return originalConnect.apply(pool, args);
    });

    let res;
    try {
      res = await request(app)
        .post(`/api/admissions/my/${testAdmissionId}/documents`)
        .set('Authorization', `Bearer ${bearerToken1}`)
        .field('doc_type', 'school_report')
        .attach('file', MINIMAL_PDF, { filename: 'report.pdf', contentType: 'application/pdf' });
    } finally {
      connectSpy.mockRestore();
    }

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Upload failed');

    // Orphan record must have been created with the pool.connect failure detail
    const orphans = await pool.query(
      `SELECT error_detail FROM admission_storage_orphans
       WHERE admission_id = $1
         AND error_detail LIKE 'pool.connect() failed:%'
       ORDER BY created_at DESC LIMIT 1`,
      [testAdmissionId]
    );
    expect(orphans.rowCount).toBe(1);
    expect(orphans.rows[0].error_detail).toContain('Pool exhausted');
  }, 20000);
});
