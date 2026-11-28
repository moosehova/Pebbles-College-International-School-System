/**
 * Deterministic document-upload tests.
 *
 * jest.mock() is hoisted before any require(), so the storage module is
 * replaced with the in-memory adapter below before the app module loads.
 * Each Jest test file gets its own module registry, so this mock does not
 * affect any other test file.
 *
 * Covers:
 *   - Valid PDF upload → 201 and DB row created
 *   - Invalid MIME type → 400 (multer fileFilter)
 *   - Spoofed extension (not in allowed list) → 400
 *   - Invalid magic bytes (content does not match declared type) → 400
 *   - Oversized file → 400 (multer size limit)
 *   - Cross-parent document access blocked → 404
 *   - Staff (admin) accessing parent-only endpoint → 403
 *   - Storage failure → 500, no orphaned DB record created
 */

// ── In-memory storage adapter ─────────────────────────────────────────────────
// Replace savePrivateFile with a function that stores bytes in memory.
// This eliminates filesystem I/O and makes tests deterministic.
//
// Jest requires variables referenced inside a jest.mock() factory to be
// prefixed with "mock" (case-insensitive). The control flag and store are
// declared at module scope so individual tests can flip them.
const mockStoredFiles = {};
let mockStorageFailure = false; // set to true in tests that need storage to throw

jest.mock('../src/utils/storage', () => ({
  FIREBASE_CONFIGURED: false,
  savePrivateFile: jest.fn(async (file, folder) => {
    if (mockStorageFailure) throw new Error('Simulated storage failure');
    const key = `${folder}/${Date.now()}-${file.originalname}`;
    mockStoredFiles[key] = file.buffer;
    return key;
  }),
  generateSignedDownloadUrl: jest.fn(async () => null),
}));

const request = require('supertest');
const { app, loginAsAdmin, waitForMigrations, activateParent } = require('./helpers');
const pool = require('../src/config/database');

const RUN_ID = Date.now();
const EMAIL_P1 = `doc-test-p1-${RUN_ID}@test.internal`;
const EMAIL_P2 = `doc-test-p2-${RUN_ID}@test.internal`;

// ── Minimal valid PDF ──────────────────────────────────────────────────────────
const MINIMAL_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
  '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n' +
  '3 0 obj<</Type/Page/MediaBox[0 0 3 3]>>endobj\n' +
  'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n' +
  '0000000058 00000 n \n0000000115 00000 n \n' +
  'trailer<</Size 4/Root 1 0 R>>\nstartxref\n190\n%%EOF\n'
);
// Content that starts with wrong magic bytes for MIME application/pdf
const FAKE_PDF_CONTENT = Buffer.from('Not a PDF at all — wrong magic bytes');
// A tiny real JPEG (1x1 white pixel, correct magic bytes)
const MINIMAL_JPEG = Buffer.from([
  0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9,
]);

let userId1, userId2, bearerToken1, bearerToken2, adminToken;
let testAdmissionId;
let testSchoolId;
let uploadedDocId;

beforeAll(async () => {
  await waitForMigrations();

  // Register & activate parent 1
  await request(app).post('/api/auth/register-parent').send({
    first_name: 'DocTest', last_name: 'Parent1', email: EMAIL_P1, password: 'DocT3st@Pass',
  });
  const act1 = await activateParent(EMAIL_P1, 'DocT3st@Pass');
  userId1 = act1.rows[0]?.id;
  const l1 = await request(app).post('/api/auth/login').send({ email: EMAIL_P1, password: 'DocT3st@Pass' });
  bearerToken1 = l1.body.token;

  // Register & activate parent 2
  await request(app).post('/api/auth/register-parent').send({
    first_name: 'DocTest', last_name: 'Parent2', email: EMAIL_P2, password: 'DocT3st@Pass',
  });
  const act2 = await activateParent(EMAIL_P2, 'DocT3st@Pass');
  userId2 = act2.rows[0]?.id;
  const l2 = await request(app).post('/api/auth/login').send({ email: EMAIL_P2, password: 'DocT3st@Pass' });
  bearerToken2 = l2.body.token;

  // Create a draft admission for parent 1
  const r = await request(app)
    .post('/api/admissions/my')
    .set('Authorization', `Bearer ${bearerToken1}`)
    .send({ first_name: 'DocKid', last_name: 'Test', grade_applied: 'Grade 3' });
  testAdmissionId = r.body.id;
  const admissionRow = await pool.query('SELECT school_id FROM admissions WHERE id=$1', [testAdmissionId]);
  testSchoolId = admissionRow.rows[0].school_id;
  await pool.query("UPDATE admissions SET stage='documents_required' WHERE id=$1", [testAdmissionId]);
  await pool.query(
    `INSERT INTO admission_assessments
       (school_id, admission_id, scheduled_date, scheduled_time, location, attendance, outcome, created_by)
     VALUES ($1,$2,CURRENT_DATE - 1,'09:00','Pebbles College','present','passed',$3)`,
    [testSchoolId, testAdmissionId, userId1]
  );
  for (const docType of ['birth_certificate', 'passport', 'other']) {
    await pool.query(
      `INSERT INTO admission_document_requests (school_id, admission_id, doc_type, requested_by)
       VALUES ($1,$2,$3,$4)`,
      [testSchoolId, testAdmissionId, docType, userId1]
    );
  }

  // Admin token
  adminToken = (await loginAsAdmin()).token;
}, 30000);

afterAll(async () => {
  // Clean up admission documents, then admission, then users
  if (testAdmissionId) {
    await pool.query('DELETE FROM admission_activity WHERE admission_id = $1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_document_requests WHERE admission_id = $1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_documents WHERE admission_id = $1', [testAdmissionId]);
    await pool.query('DELETE FROM admissions          WHERE id = $1',           [testAdmissionId]);
  }
  for (const uid of [userId1, userId2].filter(Boolean)) {
    await pool.query('DELETE FROM email_verification_tokens WHERE user_id = $1', [uid]);
    await pool.query('DELETE FROM parents WHERE user_id = $1', [uid]);
    await pool.query('DELETE FROM users   WHERE id = $1',      [uid]);
  }
  await pool.end();
}, 20000);

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Valid upload
// ═══════════════════════════════════════════════════════════════════════════════
describe('document upload — valid file', () => {
  test('valid PDF upload returns 201 and creates a DB record', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'birth_certificate')
      .attach('file', MINIMAL_PDF, { filename: 'birth.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.mime_type).toBe('application/pdf');
    uploadedDocId = res.body.id;

    // Verify DB record was created
    const r = await pool.query('SELECT id FROM admission_documents WHERE id = $1', [res.body.id]);
    expect(r.rowCount).toBe(1);
  });
});

describe('document upload — school review and replacement', () => {
  test('rejection reopens the request and parent can upload a replacement', async () => {
    const rejected = await request(app)
      .patch(`/api/admissions/${testAdmissionId}/documents/${uploadedDocId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ review_status: 'rejected', review_note: 'The scan is blurred. Please upload a clear copy.' });

    expect(rejected.status).toBe(200);
    expect(rejected.body.document.review_status).toBe('rejected');
    expect(rejected.body.request_status).toBe('open');

    const requestsAfterRejection = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    const birthRequest = requestsAfterRejection.body.find(r => r.doc_type === 'birth_certificate');
    expect(birthRequest.status).toBe('open');

    const replacement = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'birth_certificate')
      .attach('file', MINIMAL_PDF, { filename: 'birth_cert_replacement.pdf', contentType: 'application/pdf' });
    expect(replacement.status).toBe(201);
    expect(replacement.body.review_status).toBe('pending');

    const approved = await request(app)
      .patch(`/api/admissions/${testAdmissionId}/documents/${replacement.body.id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ review_status: 'approved' });
    expect(approved.status).toBe(200);
    expect(approved.body.document.review_status).toBe('approved');

    const requestsAfterApproval = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}/document-requests`)
      .set('Authorization', `Bearer ${bearerToken1}`);
    expect(requestsAfterApproval.body.find(r => r.doc_type === 'birth_certificate').status).toBe('fulfilled');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Rejection cases
// ═══════════════════════════════════════════════════════════════════════════════
describe('document upload — rejection cases', () => {
  test('file with invalid MIME type (text/plain) is rejected with 400', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'other')
      .attach('file', MINIMAL_PDF, { filename: 'notes.txt', contentType: 'text/plain' });
    expect(res.status).toBe(400);
  });

  test('file with spoofed extension (.exe renamed to .pdf path) is rejected — multer extension check', async () => {
    // Multer fileFilter checks extension against ALLOWED_DOC_EXTENSIONS.
    // A file with a disallowed extension fails even if MIME type is valid.
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'other')
      .attach('file', MINIMAL_PDF, { filename: 'malware.exe', contentType: 'application/pdf' });
    expect(res.status).toBe(400);
  });

  test('file with invalid magic bytes (claims to be PDF but is not) is rejected with 400', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'other')
      .attach('file', FAKE_PDF_CONTENT, { filename: 'fake.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/content does not match/i);
  });

  test('JPEG with correct magic bytes but declared as PDF is rejected with 400', async () => {
    // Extension .jpg is allowed, MIME image/jpeg is allowed, but declaring it as
    // application/pdf while the content is JPEG fails the magic byte check.
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'other')
      .attach('file', MINIMAL_JPEG, { filename: 'photo.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(400);
  });

  test('oversized file (>10 MB) is rejected with 400', async () => {
    const bigFile = Buffer.alloc(11 * 1024 * 1024, 0x25); // 11 MB, starts with '%'
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'other')
      .attach('file', bigFile, { filename: 'big.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Access control
// ═══════════════════════════════════════════════════════════════════════════════
describe('document upload — access control', () => {
  let docId;

  beforeAll(async () => {
    const r = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'passport')
      .attach('file', MINIMAL_PDF, { filename: 'passport.pdf', contentType: 'application/pdf' });
    docId = r.body.id;
  });

  test('parent 2 cannot download a document belonging to parent 1', async () => {
    const res = await request(app)
      .get(`/api/admissions/my/${testAdmissionId}/documents/${docId}/download`)
      .set('Authorization', `Bearer ${bearerToken2}`);
    // 404 because the ownership JOIN fails: testAdmissionId belongs to parent 1
    expect(res.status).toBe(404);
  });

  test('admin (staff role) cannot access the parent-only upload endpoint', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('doc_type', 'other')
      .attach('file', MINIMAL_PDF, { filename: 'test.pdf', contentType: 'application/pdf' });
    // The parent-only middleware returns 403 for non-parent roles
    expect(res.status).toBe(403);
  });

  test('unauthenticated request is rejected with 401', async () => {
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .field('doc_type', 'other')
      .attach('file', MINIMAL_PDF, { filename: 'test.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(401);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Storage failure — no orphaned DB records
// ═══════════════════════════════════════════════════════════════════════════════
describe('document upload — storage failure', () => {
  test('when storage throws, the endpoint returns 500 and no DB row is created', async () => {
    // Count documents before
    const before = await pool.query(
      'SELECT COUNT(*) FROM admission_documents WHERE admission_id = $1',
      [testAdmissionId]
    );
    const countBefore = parseInt(before.rows[0].count, 10);

    // Enable storage failure for this test only
    mockStorageFailure = true;
    const res = await request(app)
      .post(`/api/admissions/my/${testAdmissionId}/documents`)
      .set('Authorization', `Bearer ${bearerToken1}`)
      .field('doc_type', 'other')
      .attach('file', MINIMAL_PDF, { filename: 'fail.pdf', contentType: 'application/pdf' });
    mockStorageFailure = false;

    expect(res.status).toBe(500);

    // Confirm no new DB row was created
    const after = await pool.query(
      'SELECT COUNT(*) FROM admission_documents WHERE admission_id = $1',
      [testAdmissionId]
    );
    const countAfter = parseInt(after.rows[0].count, 10);
    expect(countAfter).toBe(countBefore);
  });
});
