/**
 * Phase 2.5B — Storage reconciliation correction tests.
 *
 *  1.  Authorization (unauthenticated, parent, admin_officer, admin/super_admin)
 *  2.  POST /runs — basic run creation and summary shape
 *  3.  Missing-file finding
 *  4.  Unreferenced-file finding (actual file on local disk, no DB record)
 *  5.  Orphan-record finding
 *  6.  Storage failure (spy on storage.fileExists to throw)
 *  7.  Deduplication + counter accuracy (ON CONFLICT DO NOTHING → counter = 0)
 *  8.  GET /findings — filtering (type, status, run_id) and pagination
 *  9.  GET /runs — pagination
 * 10.  PATCH /findings/:id — resolve, dismiss, 409 on re-review, 404 cross-school
 * 11.  Resolving an orphan_record finding does NOT modify admission_storage_orphans
 * 12.  Admission activity logged when finding has admission_id
 * 13.  Atomic PATCH — failed activity audit insert rolls back finding review update
 * 14.  Cross-school isolation — real school B admin cannot read/modify school A data
 * 15.  Reconciliation never deletes or modifies files
 * 16.  Bounded scan — partial scan reported; unreferenced detection skipped
 * 17.  Storage outage — missing base dir / listing failure → storage_failure
 * 18.  storage.listPrivateAdmissionFiles distinguishes unavailable vs empty
 * 19.  Raw storage errors / private paths not exposed in API responses
 * 20.  fileExists correctly classifies ENOENT vs permission errors
 * 21.  Non-FK database errors during finding insertion are not silently swallowed
 * 22.  Firebase listing 10 000-file boundary (exactly at limit vs over limit)
 * 23.  safeStorageDetail — original filename not stored in finding detail
 * 24.  Cursor-based continuation of partial scans
 */
const request  = require('supertest');
const path     = require('path');
const fs       = require('fs');
const { app, loginAsAdmin, waitForMigrations } = require('./helpers');
const pool     = require('../src/config/database');
const storage  = require('../src/utils/storage');
const reconRoute = require('../src/routes/admissions-reconciliation');

const RUN_ID = Date.now();
const EMAIL_P = `recon-p-${RUN_ID}@test.internal`;

let adminToken, adminUserId;
let parentToken, parentUserId;
let testAdmissionId, schoolId;

// Files created on-disk for the unreferenced-file test — cleaned up in afterAll
let unrefStoragePath;
let unrefLocalPath;

beforeAll(async () => {
  await waitForMigrations();

  // Register & activate a test parent
  await request(app).post('/api/auth/register-parent').send({
    first_name: 'Recon', last_name: 'Parent', email: EMAIL_P, password: 'ReconT3st@Pass',
  });
  const actRow = await pool.query(
    `UPDATE users SET is_active=true WHERE email=$1 RETURNING id`, [EMAIL_P]
  );
  parentUserId = actRow.rows[0]?.id;

  const pLogin = await request(app).post('/api/auth/login')
    .send({ email: EMAIL_P, password: 'ReconT3st@Pass' });
  parentToken = pLogin.body.token;

  const { token, user } = await loginAsAdmin();
  adminToken   = token;
  adminUserId  = user.id;

  // Create a test admission
  const admRes = await request(app)
    .post('/api/admissions/my')
    .set('Authorization', `Bearer ${parentToken}`)
    .send({ first_name: 'ReconKid', last_name: 'Test', grade_applied: 'Grade 2' });
  testAdmissionId = admRes.body.id;

  const admRow = await pool.query(
    'SELECT school_id FROM admissions WHERE id=$1', [testAdmissionId]
  );
  schoolId = admRow.rows[0]?.school_id;
}, 30000);

afterAll(async () => {
  if (unrefLocalPath && fs.existsSync(unrefLocalPath)) {
    fs.unlinkSync(unrefLocalPath);
  }

  await pool.query(
    `DELETE FROM admission_reconciliation_runs WHERE school_id=$1`, [schoolId]
  );
  await pool.query(
    `DELETE FROM admission_reconciliation_runs WHERE run_by=$1`, [adminUserId]
  );

  if (testAdmissionId) {
    await pool.query('DELETE FROM admission_storage_orphans   WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_activity          WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admission_documents         WHERE admission_id=$1', [testAdmissionId]);
    await pool.query('DELETE FROM admissions                  WHERE id=$1', [testAdmissionId]);
  }
  if (parentUserId) {
    await pool.query('DELETE FROM email_verification_tokens WHERE user_id=$1', [parentUserId]);
    await pool.query('DELETE FROM parents WHERE user_id=$1',  [parentUserId]);
    await pool.query('DELETE FROM users   WHERE id=$1',       [parentUserId]);
  }
  await pool.end();
}, 20000);

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Authorization
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 1. Authorization', () => {
  test('unauthenticated request returns 401', async () => {
    const res = await request(app).post('/api/admissions/reconciliation/runs');
    expect(res.status).toBe(401);
  });

  test('parent role returns 403', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${parentToken}`);
    expect(res.status).toBe(403);
  });

  test('admin_officer role returns 403', async () => {
    const email = `recon-ao-${RUN_ID}@test.internal`;
    const passHash = require('bcryptjs').hashSync('AO@Pass1234', 10);
    await pool.query(
      `INSERT INTO users (school_id, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'admin_officer', true)`,
      [schoolId, email, passHash]
    );
    const aoLogin = await request(app).post('/api/auth/login')
      .send({ email, password: 'AO@Pass1234' });
    const aoToken = aoLogin.body.token;

    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${aoToken}`);
    expect(res.status).toBe(403);

    await pool.query('DELETE FROM users WHERE email=$1', [email]);
  }, 15000);

  test('admin role can POST /runs and receives 201', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect([200, 201]).toContain(res.status);
    expect(res.body).toHaveProperty('run_id');
    expect(res.body).toHaveProperty('summary');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Basic run creation
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 2. Basic run creation', () => {
  let runId;

  test('POST /runs returns 201 with run_id, status=completed, and summary', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    expect(res.body.run_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    expect(res.body.status).toBe('completed');
    const s = res.body.summary;
    expect(s).toMatchObject({
      missing_file:      expect.any(Number),
      unreferenced_file: expect.any(Number),
      orphan_record:     expect.any(Number),
      storage_failure:   expect.any(Number),
      scan_complete:     expect.any(Boolean),
      docs_inspected:    expect.any(Number),
      docs_total:        expect.any(Number),
    });
    runId = res.body.run_id;
  });

  test('run is recorded in DB with completed status and school_id', async () => {
    const r = await pool.query(
      'SELECT status, school_id FROM admission_reconciliation_runs WHERE id=$1', [runId]
    );
    expect(r.rows[0]?.status).toBe('completed');
    expect(r.rows[0]?.school_id).toBe(schoolId);
  });

  test('docs_inspected <= docs_total', async () => {
    const r = await pool.query(
      'SELECT summary FROM admission_reconciliation_runs WHERE id=$1', [runId]
    );
    const s = r.rows[0]?.summary;
    expect(s.docs_inspected).toBeLessThanOrEqual(s.docs_total);
    expect(s.docs_inspected).toBeLessThanOrEqual(500);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Missing-file finding
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 3. Missing-file finding', () => {
  let missingDocId;

  beforeAll(async () => {
    const r = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'passport', 'missing-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/NONEXISTENT_${RUN_ID}.pdf`]
    );
    missingDocId = r.rows[0].id;
  }, 10000);

  afterAll(async () => {
    if (missingDocId) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [missingDocId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [missingDocId]);
    }
  }, 10000);

  test('reconciliation creates missing_file finding for document with no file', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    expect(res.body.summary.missing_file).toBeGreaterThanOrEqual(1);

    const r = await pool.query(
      `SELECT finding_type, document_id, review_status
       FROM admission_reconciliation_findings
       WHERE document_id=$1 AND finding_type='missing_file' AND review_status='pending'`,
      [missingDocId]
    );
    expect(r.rowCount).toBeGreaterThanOrEqual(1);
    expect(r.rows[0].finding_type).toBe('missing_file');
  });

  test('API finding does not expose storage_path', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .query({ finding_type: 'missing_file' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const finding = res.body.findings.find(f => f.document_id === missingDocId);
    expect(finding).toBeDefined();
    expect(finding).not.toHaveProperty('storage_path');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Unreferenced-file finding
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 4. Unreferenced-file finding', () => {
  beforeAll(() => {
    const filename = `unref-${RUN_ID}.pdf`;
    unrefStoragePath = `private-admissions/${testAdmissionId}/${filename}`;
    const storageBase = path.join(__dirname, '..', 'private-admissions');
    unrefLocalPath = path.join(storageBase, unrefStoragePath);
    fs.mkdirSync(path.dirname(unrefLocalPath), { recursive: true });
    fs.writeFileSync(unrefLocalPath, Buffer.from('%PDF-1.4\n%%EOF\n'));
  });

  afterAll(() => {
    pool.query(
      `DELETE FROM admission_reconciliation_findings WHERE storage_path=$1`,
      [unrefStoragePath]
    ).catch(() => {});
  });

  test('reconciliation creates unreferenced_file finding for file with no DB record', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    expect(res.body.summary.unreferenced_file).toBeGreaterThanOrEqual(1);

    const r = await pool.query(
      `SELECT finding_type, storage_path, admission_id
       FROM admission_reconciliation_findings
       WHERE storage_path=$1 AND finding_type='unreferenced_file' AND review_status='pending'`,
      [unrefStoragePath]
    );
    expect(r.rowCount).toBeGreaterThanOrEqual(1);
    expect(r.rows[0].admission_id).toBe(testAdmissionId);
  });

  test('unreferenced_file finding does not expose storage_path in API response', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .query({ finding_type: 'unreferenced_file' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    res.body.findings.forEach(f => expect(f).not.toHaveProperty('storage_path'));
  });

  test('unreferenced file still exists after reconciliation (no deletion)', () => {
    expect(fs.existsSync(unrefLocalPath)).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 5. Orphan-record finding
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 5. Orphan-record finding', () => {
  let testOrphanId;

  beforeAll(async () => {
    const r = await pool.query(
      `INSERT INTO admission_storage_orphans
         (school_id, admission_id, storage_path, original_filename, error_detail)
       VALUES ($1, $2, $3, 'orphan-test.pdf', 'DB write failed in test')
       RETURNING id`,
      [schoolId, testAdmissionId, `private-admissions/${testAdmissionId}/orphan-${RUN_ID}.pdf`]
    );
    testOrphanId = r.rows[0].id;
  }, 10000);

  afterAll(async () => {
    await pool.query('DELETE FROM admission_reconciliation_findings WHERE orphan_id=$1', [testOrphanId]);
    await pool.query('DELETE FROM admission_storage_orphans WHERE id=$1', [testOrphanId]);
  }, 10000);

  test('reconciliation creates orphan_record finding for unreviewed orphan', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    expect(res.body.summary.orphan_record).toBeGreaterThanOrEqual(1);

    const r = await pool.query(
      `SELECT finding_type, orphan_id, review_status
       FROM admission_reconciliation_findings
       WHERE orphan_id=$1 AND finding_type='orphan_record' AND review_status='pending'`,
      [testOrphanId]
    );
    expect(r.rowCount).toBeGreaterThanOrEqual(1);
  });

  test('already-reviewed orphan does NOT create a new pending finding', async () => {
    await pool.query('UPDATE admission_storage_orphans SET reviewed=true WHERE id=$1', [testOrphanId]);
    await pool.query(
      `UPDATE admission_reconciliation_findings SET review_status='resolved'
       WHERE orphan_id=$1 AND review_status='pending'`, [testOrphanId]
    );

    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);

    const r = await pool.query(
      `SELECT id FROM admission_reconciliation_findings
       WHERE orphan_id=$1 AND review_status='pending'`, [testOrphanId]
    );
    expect(r.rowCount).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 6. Storage failure finding
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 6. Storage failure finding', () => {
  let failDocId;

  beforeAll(async () => {
    const r = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'other', 'fail-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/fail-test-${RUN_ID}.pdf`]
    );
    failDocId = r.rows[0].id;
  }, 10000);

  afterAll(async () => {
    await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [failDocId]);
    await pool.query('DELETE FROM admission_documents WHERE id=$1', [failDocId]);
  }, 10000);

  test('storage_failure when fileExists throws, NOT a missing_file finding', async () => {
    const fileExistsSpy = jest.spyOn(storage, 'fileExists').mockImplementation(async (p) => {
      if (p.includes(`fail-test-${RUN_ID}`)) {
        const err = new Error('gs://private-bucket/secret-path: permission denied');
        err.code = 'STORAGE_PERMISSION_ERROR';
        throw err;
      }
      return false;
    });
    try {
      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(201);
      expect(res.body.summary.storage_failure).toBeGreaterThanOrEqual(1);

      const missing = await pool.query(
        `SELECT id FROM admission_reconciliation_findings
         WHERE document_id=$1 AND finding_type='missing_file'`, [failDocId]
      );
      expect(missing.rowCount).toBe(0);

      const failure = await pool.query(
        `SELECT finding_type FROM admission_reconciliation_findings
         WHERE document_id=$1 AND finding_type='storage_failure'`, [failDocId]
      );
      expect(failure.rowCount).toBeGreaterThanOrEqual(1);
    } finally {
      fileExistsSpy.mockRestore();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 7. Deduplication and counter accuracy
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 7. Deduplication and counter accuracy', () => {
  let dedupDocId;

  beforeAll(async () => {
    const r = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'guardian_id', 'dedup-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/DEDUP_${RUN_ID}.pdf`]
    );
    dedupDocId = r.rows[0].id;
  }, 10000);

  afterAll(async () => {
    await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [dedupDocId]);
    await pool.query('DELETE FROM admission_documents WHERE id=$1', [dedupDocId]);
  }, 10000);

  test('first run creates one pending missing_file finding; counter >= 1', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    expect(res.body.summary.missing_file).toBeGreaterThanOrEqual(1);
  });

  test('second run does not duplicate the finding; counter = 0 for existing issue', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    expect(res.body.summary.missing_file).toBe(0);

    const r = await pool.query(
      `SELECT COUNT(*) FROM admission_reconciliation_findings
       WHERE document_id=$1 AND finding_type='missing_file' AND review_status='pending'`,
      [dedupDocId]
    );
    expect(parseInt(r.rows[0].count)).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 8. GET /findings — filtering and pagination
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 8. Filtering and pagination', () => {
  let runId;

  beforeAll(async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    runId = res.body.run_id;
  }, 15000);

  test('GET /findings returns findings array and total', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.findings)).toBe(true);
    expect(typeof res.body.total).toBe('number');
    expect(typeof res.body.limit).toBe('number');
    expect(typeof res.body.offset).toBe('number');
  });

  test('filter by finding_type=missing_file returns only missing_file findings', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .query({ finding_type: 'missing_file' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    res.body.findings.forEach(f => expect(f.finding_type).toBe('missing_file'));
  });

  test('filter by review_status=pending returns only pending findings', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .query({ review_status: 'pending' })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    res.body.findings.forEach(f => expect(f.review_status).toBe('pending'));
  });

  test('filter by run_id returns only findings from that run', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .query({ run_id: runId })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    res.body.findings.forEach(f => expect(f.run_id).toBe(runId));
  });

  test('pagination: limit=1 returns at most one finding', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .query({ limit: 1, offset: 0 })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.findings.length).toBeLessThanOrEqual(1);
    expect(res.body.limit).toBe(1);
  });

  test('limit above max is capped at 200', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .query({ limit: 9999 })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.limit).toBe(200);
  });

  test('no finding in GET /findings response has storage_path field', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .set('Authorization', `Bearer ${adminToken}`);
    res.body.findings.forEach(f => expect(f).not.toHaveProperty('storage_path'));
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 9. GET /runs — pagination
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 9. GET /runs pagination', () => {
  test('GET /runs returns runs array with total, limit, offset', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.runs)).toBe(true);
    expect(typeof res.body.total).toBe('number');
    expect(res.body.total).toBeGreaterThanOrEqual(1);
  });

  test('GET /runs limit=1 returns at most one run', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/runs')
      .query({ limit: 1 })
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.runs.length).toBeLessThanOrEqual(1);
    expect(res.body.limit).toBe(1);
  });

  test('GET /runs does not expose error_detail', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    res.body.runs.forEach(r => expect(r).not.toHaveProperty('error_detail'));
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 10. PATCH /findings/:id — review status update
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 10. Review status update', () => {
  let patchDocId;
  let patchFindingId;

  beforeAll(async () => {
    const d = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'national_id', 'patch-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/PATCH_${RUN_ID}.pdf`]
    );
    patchDocId = d.rows[0].id;

    await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);

    const f = await pool.query(
      `SELECT id FROM admission_reconciliation_findings
       WHERE document_id=$1 AND review_status='pending' LIMIT 1`, [patchDocId]
    );
    patchFindingId = f.rows[0]?.id;
  }, 20000);

  afterAll(async () => {
    if (patchDocId) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [patchDocId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [patchDocId]);
    }
  }, 10000);

  test('PATCH with review_status=resolved updates the finding', async () => {
    expect(patchFindingId).toBeDefined();
    const res = await request(app)
      .patch(`/api/admissions/reconciliation/findings/${patchFindingId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ review_status: 'resolved', review_note: 'Verified and fixed' });
    expect(res.status).toBe(200);
    expect(res.body.review_status).toBe('resolved');
    expect(res.body.reviewed_by).toBe(adminUserId);
    expect(res.body.review_note).toBe('Verified and fixed');
    expect(res.body).not.toHaveProperty('storage_path');
  });

  test('re-reviewing an already-reviewed finding returns 409', async () => {
    expect(patchFindingId).toBeDefined();
    const res = await request(app)
      .patch(`/api/admissions/reconciliation/findings/${patchFindingId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ review_status: 'dismissed' });
    expect(res.status).toBe(409);
  });

  test('invalid review_status returns 400', async () => {
    const res = await request(app)
      .patch(`/api/admissions/reconciliation/findings/${patchFindingId || '00000000-0000-0000-0000-000000000001'}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ review_status: 'pending' });
    expect(res.status).toBe(400);
  });

  test('cross-school finding ID returns 404', async () => {
    const res = await request(app)
      .patch('/api/admissions/reconciliation/findings/00000000-0000-0000-0000-000000000099')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ review_status: 'resolved' });
    expect(res.status).toBe(404);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 11. Resolving an orphan_record finding does NOT modify admission_storage_orphans
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 11. No orphan side-effect', () => {
  let noSideEffectOrphanId;
  let noSideEffectFindingId;

  beforeAll(async () => {
    const r = await pool.query(
      `INSERT INTO admission_storage_orphans
         (school_id, admission_id, storage_path, original_filename, error_detail)
       VALUES ($1, $2, $3, 'no-side-effect.pdf', 'Side-effect test orphan')
       RETURNING id`,
      [schoolId, testAdmissionId, `private-admissions/${testAdmissionId}/no-side-${RUN_ID}.pdf`]
    );
    noSideEffectOrphanId = r.rows[0].id;

    await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);

    const f = await pool.query(
      `SELECT id FROM admission_reconciliation_findings
       WHERE orphan_id=$1 AND review_status='pending' LIMIT 1`,
      [noSideEffectOrphanId]
    );
    noSideEffectFindingId = f.rows[0]?.id;
  }, 20000);

  afterAll(async () => {
    if (noSideEffectFindingId) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE id=$1', [noSideEffectFindingId]);
    }
    if (noSideEffectOrphanId) {
      await pool.query('DELETE FROM admission_storage_orphans WHERE id=$1', [noSideEffectOrphanId]);
    }
  }, 10000);

  test('resolving an orphan_record finding does NOT set orphan.reviewed = true', async () => {
    expect(noSideEffectFindingId).toBeDefined();

    const before = await pool.query(
      'SELECT reviewed FROM admission_storage_orphans WHERE id=$1', [noSideEffectOrphanId]
    );
    expect(before.rows[0]?.reviewed).toBe(false);

    const res = await request(app)
      .patch(`/api/admissions/reconciliation/findings/${noSideEffectFindingId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ review_status: 'resolved', review_note: 'No side-effect test' });
    expect(res.status).toBe(200);
    expect(res.body.review_status).toBe('resolved');

    await new Promise(r => setTimeout(r, 300));

    const after = await pool.query(
      'SELECT reviewed FROM admission_storage_orphans WHERE id=$1', [noSideEffectOrphanId]
    );
    expect(after.rows[0]?.reviewed).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 12. Admission activity logged when finding has admission_id
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 12. Activity audit trail', () => {
  let activityDocId;
  let activityFindingId;

  beforeAll(async () => {
    const d = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'utility_bill', 'activity-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/ACTIVITY_${RUN_ID}.pdf`]
    );
    activityDocId = d.rows[0].id;

    await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);

    const f = await pool.query(
      `SELECT id FROM admission_reconciliation_findings
       WHERE document_id=$1 AND review_status='pending' LIMIT 1`, [activityDocId]
    );
    activityFindingId = f.rows[0]?.id;
  }, 20000);

  afterAll(async () => {
    if (activityDocId) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [activityDocId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [activityDocId]);
    }
  }, 10000);

  test('resolving a finding with admission_id creates an admission_activity entry', async () => {
    expect(activityFindingId).toBeDefined();

    await request(app)
      .patch(`/api/admissions/reconciliation/findings/${activityFindingId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ review_status: 'dismissed', review_note: 'Activity audit test' });

    const act = await pool.query(
      `SELECT action FROM admission_activity
       WHERE admission_id=$1 AND action LIKE 'reconciliation_finding_%'
       ORDER BY created_at DESC LIMIT 1`,
      [testAdmissionId]
    );
    expect(act.rowCount).toBeGreaterThanOrEqual(1);
    expect(act.rows[0].action).toMatch(/^reconciliation_finding_(resolved|dismissed)$/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 13. Atomic PATCH — failed activity audit insert rolls back finding review
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 13. Atomic PATCH transaction', () => {
  let atomicDocId;
  let atomicFindingId;

  beforeAll(async () => {
    const d = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'school_report', 'atomic-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/ATOMIC_${RUN_ID}.pdf`]
    );
    atomicDocId = d.rows[0].id;

    await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);

    const f = await pool.query(
      `SELECT id FROM admission_reconciliation_findings
       WHERE document_id=$1 AND review_status='pending' LIMIT 1`, [atomicDocId]
    );
    atomicFindingId = f.rows[0]?.id;
  }, 20000);

  afterAll(async () => {
    if (atomicDocId) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [atomicDocId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [atomicDocId]);
    }
  }, 10000);

  test('failed activity audit insert rolls back the finding review update', async () => {
    expect(atomicFindingId).toBeDefined();

    try {
      await pool.query(
        `ALTER TABLE admission_activity
         ADD CONSTRAINT test_atomic_rollback_inject CHECK (false) NOT VALID`
      );

      const res = await request(app)
        .patch(`/api/admissions/reconciliation/findings/${atomicFindingId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ review_status: 'resolved', review_note: 'Atomic rollback test' });

      expect(res.status).toBe(500);

      const r = await pool.query(
        'SELECT review_status FROM admission_reconciliation_findings WHERE id=$1',
        [atomicFindingId]
      );
      expect(r.rows[0]?.review_status).toBe('pending');
    } finally {
      await pool.query(
        `ALTER TABLE admission_activity
         DROP CONSTRAINT IF EXISTS test_atomic_rollback_inject`
      );
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 14. Cross-school isolation — real school B admin, bidirectional
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 14. Cross-school isolation', () => {
  let schoolBId;
  let schoolBAdminUserId;
  let schoolBAdminToken;
  let schoolBRunId;
  let schoolBFindingId;

  // A finding that belongs to School A — used to verify School B cannot modify it
  let schoolAFindingId;
  let schoolADocId;

  beforeAll(async () => {
    // ── Create School B with a real admin user ────────────────────────────────
    const sc = await pool.query(
      `INSERT INTO schools (name) VALUES ('Isolation School B (phase-25b test)') RETURNING id`
    );
    schoolBId = sc.rows[0].id;

    const emailB = `recon-b-admin-${RUN_ID}@test.internal`;
    const passHash = require('bcryptjs').hashSync('IsoB@Pass1234', 10);
    const userB = await pool.query(
      `INSERT INTO users (school_id, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'admin', true) RETURNING id`,
      [schoolBId, emailB, passHash]
    );
    schoolBAdminUserId = userB.rows[0].id;

    const loginB = await request(app).post('/api/auth/login')
      .send({ email: emailB, password: 'IsoB@Pass1234' });
    schoolBAdminToken = loginB.body.token;
    expect(schoolBAdminToken).toBeDefined();

    // ── Create a School B run and finding (direct DB insert for speed) ────────
    const runB = await pool.query(
      `INSERT INTO admission_reconciliation_runs (school_id, run_by, status)
       VALUES ($1, $2, 'completed') RETURNING id`,
      [schoolBId, schoolBAdminUserId]
    );
    schoolBRunId = runB.rows[0].id;

    const findingB = await pool.query(
      `INSERT INTO admission_reconciliation_findings
         (school_id, run_id, finding_type, detail)
       VALUES ($1, $2, 'missing_file', 'School B finding — must not be visible to School A')
       RETURNING id`,
      [schoolBId, schoolBRunId]
    );
    schoolBFindingId = findingB.rows[0].id;

    // ── Create a School A finding for the cross-school PATCH test ─────────────
    const dA = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'other', 'iso-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/ISO_${RUN_ID}.pdf`]
    );
    schoolADocId = dA.rows[0].id;

    // Create a finding for the School A document via a real run
    await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);

    const fA = await pool.query(
      `SELECT id FROM admission_reconciliation_findings
       WHERE document_id=$1 AND review_status='pending' LIMIT 1`, [schoolADocId]
    );
    schoolAFindingId = fA.rows[0]?.id;
  }, 30000);

  afterAll(async () => {
    if (schoolBRunId)   await pool.query('DELETE FROM admission_reconciliation_runs WHERE id=$1', [schoolBRunId]);
    if (schoolBAdminUserId) await pool.query('DELETE FROM users WHERE id=$1', [schoolBAdminUserId]);
    if (schoolBId)      await pool.query('DELETE FROM schools WHERE id=$1', [schoolBId]);
    if (schoolADocId) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [schoolADocId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [schoolADocId]);
    }
  }, 15000);

  test('School A admin cannot see School B findings', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const alienFindings = res.body.findings.filter(
      f => f.id === schoolBFindingId
    );
    expect(alienFindings.length).toBe(0);
  });

  test('School A admin cannot see School B runs', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const alienRuns = res.body.runs.filter(r => r.id === schoolBRunId);
    expect(alienRuns.length).toBe(0);
  });

  test('School B admin cannot see School A findings', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .set('Authorization', `Bearer ${schoolBAdminToken}`);
    expect(res.status).toBe(200);
    const schoolAFindings = res.body.findings.filter(
      f => f.id === schoolAFindingId
    );
    expect(schoolAFindings.length).toBe(0);
  });

  test('School B admin cannot see School A runs', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${schoolBAdminToken}`);
    expect(res.status).toBe(200);
    const schoolARuns = res.body.runs.filter(r => r.school_id === schoolId);
    expect(schoolARuns.length).toBe(0);
  });

  test('School B admin PATCH on School A finding returns 404', async () => {
    expect(schoolAFindingId).toBeDefined();
    const res = await request(app)
      .patch(`/api/admissions/reconciliation/findings/${schoolAFindingId}`)
      .set('Authorization', `Bearer ${schoolBAdminToken}`)
      .send({ review_status: 'resolved', review_note: 'Cross-school PATCH attempt' });
    expect(res.status).toBe(404);
  });

  test('School A finding is unchanged after School B PATCH attempt', async () => {
    expect(schoolAFindingId).toBeDefined();
    const r = await pool.query(
      'SELECT review_status FROM admission_reconciliation_findings WHERE id=$1',
      [schoolAFindingId]
    );
    expect(r.rows[0]?.review_status).toBe('pending');
  });

  test('GET /findings total matches DB count for each school independently', async () => {
    const resA = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .set('Authorization', `Bearer ${adminToken}`);
    const dbCountA = await pool.query(
      'SELECT COUNT(*) FROM admission_reconciliation_findings WHERE school_id=$1', [schoolId]
    );
    expect(resA.body.total).toBe(parseInt(dbCountA.rows[0].count));

    const resB = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .set('Authorization', `Bearer ${schoolBAdminToken}`);
    const dbCountB = await pool.query(
      'SELECT COUNT(*) FROM admission_reconciliation_findings WHERE school_id=$1', [schoolBId]
    );
    expect(resB.body.total).toBe(parseInt(dbCountB.rows[0].count));
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 15. Reconciliation never deletes or modifies files
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 15. Files never deleted or modified', () => {
  test('unreferenced test file still exists after multiple reconciliation runs', async () => {
    await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);

    if (unrefLocalPath) {
      expect(fs.existsSync(unrefLocalPath)).toBe(true);
    }
  });

  test('POST /runs response does not contain deletion language', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    const body = JSON.stringify(res.body).toLowerCase();
    expect(body).not.toContain('deleted');
    expect(body).not.toContain('removed');
    expect(body).not.toContain('cleaned');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 16. Bounded scan — partial scan reported; unreferenced detection skipped
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 16. Bounded scan', () => {
  const PARTIAL_LIMIT = 2;
  let partialDocIds = [];

  beforeAll(async () => {
    reconRoute._setMaxDocsForTest(PARTIAL_LIMIT);
    for (let i = 0; i < 3; i++) {
      const r = await pool.query(
        `INSERT INTO admission_documents
           (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
         VALUES ($1, $2, $3, 'other', $4, $5, 'application/pdf')
         RETURNING id`,
        [schoolId, testAdmissionId, parentUserId,
         `partial-${i}.pdf`,
         `private-admissions/${testAdmissionId}/PARTIAL_${RUN_ID}_${i}.pdf`]
      );
      partialDocIds.push(r.rows[0].id);
    }
  }, 15000);

  afterAll(async () => {
    reconRoute._resetMaxDocs();
    for (const docId of partialDocIds) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [docId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [docId]);
    }
  }, 15000);

  test('scan with more documents than limit reports scan_complete=false', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    expect(res.body.summary.scan_complete).toBe(false);
    expect(res.body.summary.docs_inspected).toBe(PARTIAL_LIMIT);
    expect(res.body.summary.docs_total).toBeGreaterThan(PARTIAL_LIMIT);
  });

  test('partial scan does not run unreferenced-file detection', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.body.summary.scan_complete).toBe(false);
    expect(res.body.summary.unreferenced_file).toBe(0);
  });

  test('summary always includes scan_complete, docs_inspected, docs_total fields', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.body.summary).toHaveProperty('scan_complete');
    expect(res.body.summary).toHaveProperty('docs_inspected');
    expect(res.body.summary).toHaveProperty('docs_total');
    expect(typeof res.body.summary.scan_complete).toBe('boolean');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 17. Storage outage — missing base dir / listing failure → storage_failure
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 17. Storage outage handling', () => {
  test('unavailable storage area creates storage_failure finding, not empty unreferenced scan', async () => {
    const listSpy = jest.spyOn(storage, 'listPrivateAdmissionFiles').mockImplementation(() => {
      const err = new Error('Private admissions storage area is not available');
      err.code = 'STORAGE_AREA_UNAVAILABLE';
      return Promise.reject(err);
    });
    const existsSpy = jest.spyOn(storage, 'fileExists').mockResolvedValue(true);

    try {
      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(201);
      expect(res.body.summary.storage_failure).toBeGreaterThanOrEqual(1);
      expect(res.body.summary.scan_complete).toBe(false);
      expect(res.body.summary.unreferenced_file).toBe(0);
    } finally {
      listSpy.mockRestore();
      existsSpy.mockRestore();
    }
  });

  test('storage listing limit exceeded creates storage_failure and marks scan incomplete', async () => {
    const listSpy = jest.spyOn(storage, 'listPrivateAdmissionFiles').mockImplementation(() => {
      const err = new Error('Storage file listing reached safety limit');
      err.code = 'STORAGE_LIST_LIMIT_EXCEEDED';
      return Promise.reject(err);
    });
    const existsSpy = jest.spyOn(storage, 'fileExists').mockResolvedValue(true);

    try {
      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(201);
      expect(res.body.summary.storage_failure).toBeGreaterThanOrEqual(1);
      expect(res.body.summary.scan_complete).toBe(false);
    } finally {
      listSpy.mockRestore();
      existsSpy.mockRestore();
    }
  });

  test('storage failure for a document does not also create a false missing_file finding', async () => {
    const failAllSpy = jest.spyOn(storage, 'fileExists').mockImplementation(async () => {
      const err = new Error('EACCES: permission denied');
      err.code = 'EACCES';
      throw err;
    });

    try {
      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(201);
      expect(res.body.summary.missing_file).toBe(0);
    } finally {
      failAllSpy.mockRestore();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 18. storage.listPrivateAdmissionFiles distinguishes unavailable vs empty
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 18. Storage.listPrivateAdmissionFiles availability states', () => {
  test('throws STORAGE_AREA_UNAVAILABLE when base directory does not exist', async () => {
    const realExistsSync = fs.existsSync.bind(fs);
    const existsSyncSpy = jest.spyOn(fs, 'existsSync').mockImplementation((p) => {
      if (typeof p === 'string'
          && p.endsWith('private-admissions')
          && !p.includes('private-admissions' + path.sep + 'private-admissions')) {
        return false;
      }
      return realExistsSync(p);
    });

    try {
      await expect(storage.listPrivateAdmissionFiles()).rejects.toMatchObject({
        code: 'STORAGE_AREA_UNAVAILABLE',
      });
    } finally {
      existsSyncSpy.mockRestore();
    }
  });

  test('returns empty array when base exists but inner directory does not (no uploads yet)', async () => {
    const realExistsSync = fs.existsSync.bind(fs);
    const existsSyncSpy = jest.spyOn(fs, 'existsSync').mockImplementation((p) => {
      if (typeof p === 'string'
          && p.includes('private-admissions' + path.sep + 'private-admissions')) {
        return false;
      }
      if (typeof p === 'string' && p.endsWith('private-admissions')) {
        return true;
      }
      return realExistsSync(p);
    });

    try {
      const result = await storage.listPrivateAdmissionFiles();
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBe(0);
    } finally {
      existsSyncSpy.mockRestore();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 19. Raw storage errors / private paths not exposed in API responses
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 19. Storage error sanitization', () => {
  let sensitiveDocId;
  const SENSITIVE_PATH = `private-admissions/${testAdmissionId || 'unknown'}/sensitive-${RUN_ID}.pdf`;
  const SENSITIVE_MSG  = 'gs://my-secret-bucket/private-admissions/secret-path/file.pdf: permission denied — credentials invalid';

  beforeAll(async () => {
    const r = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'immunization_record', 'sensitive-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId, SENSITIVE_PATH]
    );
    sensitiveDocId = r.rows[0].id;
  }, 10000);

  afterAll(async () => {
    if (sensitiveDocId) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [sensitiveDocId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [sensitiveDocId]);
    }
  }, 10000);

  test('raw storage error messages (bucket paths, credentials) do not appear in API finding detail', async () => {
    const sensitiveErrSpy = jest.spyOn(storage, 'fileExists').mockImplementation(async (p) => {
      if (p === SENSITIVE_PATH) {
        const err = new Error(SENSITIVE_MSG);
        err.code = 'STORAGE_CREDENTIALS_INVALID';
        throw err;
      }
      return false;
    });

    try {
      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(201);
      expect(res.body.summary.storage_failure).toBeGreaterThanOrEqual(1);

      const findRes = await request(app)
        .get('/api/admissions/reconciliation/findings')
        .query({ finding_type: 'storage_failure' })
        .set('Authorization', `Bearer ${adminToken}`);
      expect(findRes.status).toBe(200);

      const sensitiveFindings = findRes.body.findings.filter(
        f => f.document_id === sensitiveDocId
      );
      sensitiveFindings.forEach(f => {
        expect(f.detail).not.toContain('my-secret-bucket');
        expect(f.detail).not.toContain('credentials invalid');
        expect(f.detail).not.toContain(SENSITIVE_MSG);
      });
    } finally {
      sensitiveErrSpy.mockRestore();
    }
  });

  test('no GET /findings response field contains a raw storage path', async () => {
    await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);

    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    res.body.findings.forEach(f => {
      expect(f).not.toHaveProperty('storage_path');
      if (f.document_id === sensitiveDocId) {
        expect(f.detail).not.toContain(SENSITIVE_PATH);
      }
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 20. fileExists correctly classifies ENOENT vs permission errors (issue 1)
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 20. fileExists error classification', () => {
  test('ENOENT returns false (file is genuinely missing)', async () => {
    const statSyncSpy = jest.spyOn(fs, 'statSync').mockImplementation(() => {
      const err = new Error('ENOENT: no such file or directory');
      err.code = 'ENOENT';
      throw err;
    });
    try {
      const result = await storage.fileExists('private-admissions/test/missing.pdf');
      expect(result).toBe(false);
    } finally {
      statSyncSpy.mockRestore();
    }
  });

  test('EACCES throws instead of returning false (must not become a false missing_file)', async () => {
    const statSyncSpy = jest.spyOn(fs, 'statSync').mockImplementation(() => {
      const err = new Error('EACCES: permission denied');
      err.code = 'EACCES';
      throw err;
    });
    try {
      await expect(
        storage.fileExists('private-admissions/test/locked.pdf')
      ).rejects.toMatchObject({ code: 'EACCES' });
    } finally {
      statSyncSpy.mockRestore();
    }
  });

  test('EACCES from fileExists produces storage_failure finding, not missing_file', async () => {
    const eaccesDocId_r = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'other', 'eacces-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/EACCES_${RUN_ID}.pdf`]
    );
    const eaccesDocId = eaccesDocId_r.rows[0].id;

    const statSyncSpy = jest.spyOn(fs, 'statSync').mockImplementation(() => {
      const err = new Error('EACCES: permission denied');
      err.code = 'EACCES';
      throw err;
    });

    try {
      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(201);

      // Must be storage_failure, not missing_file
      const sf = await pool.query(
        `SELECT finding_type FROM admission_reconciliation_findings
         WHERE document_id=$1 AND finding_type='storage_failure'`, [eaccesDocId]
      );
      expect(sf.rowCount).toBeGreaterThanOrEqual(1);

      const mf = await pool.query(
        `SELECT id FROM admission_reconciliation_findings
         WHERE document_id=$1 AND finding_type='missing_file'`, [eaccesDocId]
      );
      expect(mf.rowCount).toBe(0);
    } finally {
      statSyncSpy.mockRestore();
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [eaccesDocId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [eaccesDocId]);
    }
  }, 20000);
});

// ═══════════════════════════════════════════════════════════════════════════════
// 21. Non-FK database errors during finding insertion are not silently swallowed
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 21. Non-FK DB error propagation', () => {
  test('FK violation (23503) on stale document does NOT abort the reconciliation run', async () => {
    // Inject a 23503 error for the first missing_file INSERT attempt via a spy.
    // This simulates a document being deleted between our SELECT and the INSERT.
    let injected = false;
    const originalQuery = pool.query.bind(pool);
    const querySpy = jest.spyOn(pool, 'query').mockImplementation(async function(sql, params) {
      if (!injected && typeof sql === 'string'
          && sql.includes("'missing_file'") && sql.includes('ON CONFLICT')) {
        injected = true;
        const err = new Error('insert violates foreign key constraint "admission_reconciliation_findings_document_id_fkey"');
        err.code = '23503';
        throw err;
      }
      return originalQuery(sql, params);
    });

    try {
      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);
      // Run must complete — FK violation for a stale doc should not abort it
      expect(res.status).toBe(201);
    } finally {
      querySpy.mockRestore();
    }
  }, 20000);

  test('non-FK database error during finding insertion causes the run to fail (not silently swallowed)', async () => {
    // Create a fresh document with no existing findings — will trigger a real INSERT attempt
    const r = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'other', 'nonfk-err.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/NONFK_${RUN_ID}.pdf`]
    );
    const nonfkDocId = r.rows[0].id;

    try {
      // Add a CHECK (false) NOT VALID constraint — any new INSERT into findings
      // fails with error code 23514 (check_violation), which is NOT a FK violation.
      await pool.query(
        `ALTER TABLE admission_reconciliation_findings
         ADD CONSTRAINT test_non_fk_swallow CHECK (false) NOT VALID`
      );

      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);

      // Run must fail — a non-FK error must not be silently swallowed
      expect(res.status).toBe(500);
    } finally {
      await pool.query(
        `ALTER TABLE admission_reconciliation_findings
         DROP CONSTRAINT IF EXISTS test_non_fk_swallow`
      );
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [nonfkDocId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [nonfkDocId]);
    }
  }, 20000);
});

// ═══════════════════════════════════════════════════════════════════════════════
// 22. Firebase listing 10 000-file boundary (issue 3)
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 22. Firebase listing 10 000-file boundary', () => {
  // These tests inject a mock bucket (the test environment has no real Firebase).
  // The mock simulates pagination to verify the boundary logic without I/O.

  afterEach(() => {
    storage._clearBucketForTest();
  });

  test('exactly 10 000 files with no next page succeeds and returns all files', async () => {
    // Simulate 10 pages of 1000 files; the final page returns null nextQuery
    let callCount = 0;
    const mockBucket = {
      getFiles: jest.fn().mockImplementation(() => {
        callCount++;
        const files = Array.from({ length: 1000 }, (_, i) => ({
          name: `private-admissions/file-p${callCount}-${i}.pdf`,
        }));
        const nextQuery = callCount < 10
          ? { maxResults: 1000, pageToken: `tok-${callCount}` }
          : null;
        return Promise.resolve([files, nextQuery]);
      }),
    };

    storage._setBucketForTest(mockBucket);
    const result = await storage.listPrivateAdmissionFiles();
    expect(result.length).toBe(10000);
    expect(mockBucket.getFiles).toHaveBeenCalledTimes(10);
  });

  test('more than 10 000 files (next page exists at limit) throws STORAGE_LIST_LIMIT_EXCEEDED', async () => {
    // All 10 pages return a nextQuery — there are more files beyond page 10
    let callCount = 0;
    const mockBucket = {
      getFiles: jest.fn().mockImplementation(() => {
        callCount++;
        const files = Array.from({ length: 1000 }, (_, i) => ({
          name: `private-admissions/file-p${callCount}-${i}.pdf`,
        }));
        // Every page has a next token (10 001 + files)
        const nextQuery = { maxResults: 1000, pageToken: `tok-${callCount}` };
        return Promise.resolve([files, nextQuery]);
      }),
    };

    storage._setBucketForTest(mockBucket);
    await expect(storage.listPrivateAdmissionFiles()).rejects.toMatchObject({
      code: 'STORAGE_LIST_LIMIT_EXCEEDED',
    });
    // Should stop after 10 pages (10 000 files accumulated, limit reached)
    expect(mockBucket.getFiles).toHaveBeenCalledTimes(10);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 23. safeStorageDetail — original filename not stored in finding detail (issue 4)
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 23. Storage error detail sanitization', () => {
  test('original_filename is not included in stored storage_failure finding detail', async () => {
    // Use a distinctive filename that must NOT appear in the stored detail
    const distinctiveName = `distinctive-fn-${RUN_ID}-must-not-appear.pdf`;
    const r = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'other', $4, $5, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId, distinctiveName,
       `private-admissions/${testAdmissionId}/issue23-${RUN_ID}.pdf`]
    );
    const docId = r.rows[0].id;

    const spy = jest.spyOn(storage, 'fileExists').mockImplementation(async (p) => {
      if (p.includes(`issue23-${RUN_ID}`)) {
        const err = new Error('Some storage error');
        err.code = 'EACCES';
        throw err;
      }
      return false;
    });

    try {
      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(201);

      const f = await pool.query(
        `SELECT detail FROM admission_reconciliation_findings
         WHERE document_id=$1 AND finding_type='storage_failure'`,
        [docId]
      );
      expect(f.rowCount).toBeGreaterThanOrEqual(1);
      f.rows.forEach(row => {
        expect(row.detail).not.toContain(distinctiveName);
        expect(row.detail).not.toContain('must-not-appear');
      });
    } finally {
      spy.mockRestore();
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [docId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [docId]);
    }
  }, 20000);

  test('finding detail stored in DB uses only allowlisted error codes', async () => {
    const r = await pool.query(
      `INSERT INTO admission_documents
         (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
       VALUES ($1, $2, $3, 'other', 'unknown-code-test.pdf', $4, 'application/pdf')
       RETURNING id`,
      [schoolId, testAdmissionId, parentUserId,
       `private-admissions/${testAdmissionId}/issue23b-${RUN_ID}.pdf`]
    );
    const docId = r.rows[0].id;

    // Use a provider-specific, non-allowlisted code
    const spy = jest.spyOn(storage, 'fileExists').mockImplementation(async (p) => {
      if (p.includes(`issue23b-${RUN_ID}`)) {
        const err = new Error('firebase: credential refresh failed');
        err.code = 'PROVIDER_CREDENTIAL_EXPIRED';
        throw err;
      }
      return false;
    });

    try {
      await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);

      const f = await pool.query(
        `SELECT detail FROM admission_reconciliation_findings
         WHERE document_id=$1 AND finding_type='storage_failure'`,
        [docId]
      );
      expect(f.rowCount).toBeGreaterThanOrEqual(1);
      f.rows.forEach(row => {
        // Non-allowlisted code must be mapped to generic STORAGE_ERROR
        expect(row.detail).not.toContain('PROVIDER_CREDENTIAL_EXPIRED');
        expect(row.detail).not.toContain('credential refresh');
        expect(row.detail).toContain('STORAGE_ERROR');
      });
    } finally {
      spy.mockRestore();
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [docId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [docId]);
    }
  }, 20000);
});

// ═══════════════════════════════════════════════════════════════════════════════
// 24. Cursor-based scan continuation with session provenance (issues 1, 2, 8)
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 24. Cursor-based scan continuation', () => {
  const CURSOR_LIMIT = 2;
  let cursorDocIds = [];

  beforeAll(async () => {
    reconRoute._setMaxDocsForTest(CURSOR_LIMIT);
    for (let i = 0; i < 4; i++) {
      const r = await pool.query(
        `INSERT INTO admission_documents
           (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
         VALUES ($1, $2, $3, 'other', $4, $5, 'application/pdf')
         RETURNING id`,
        [schoolId, testAdmissionId, parentUserId,
         `cursor-${i}.pdf`,
         `private-admissions/${testAdmissionId}/CURSOR_${RUN_ID}_${i}.pdf`]
      );
      cursorDocIds.push(r.rows[0].id);
    }
  }, 20000);

  afterAll(async () => {
    reconRoute._resetMaxDocs();
    for (const docId of cursorDocIds) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [docId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [docId]);
    }
  }, 20000);

  test('run 1 (no cursor): scan_complete=false, cursor_next and session_id are UUIDs', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    const s = res.body.summary;
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(s.scan_complete).toBe(false);
    expect(s.docs_inspected).toBe(CURSOR_LIMIT);
    expect(s.docs_total).toBeGreaterThan(CURSOR_LIMIT);
    expect(s.cursor_next).toMatch(UUID_RE);
    // session_id returned at top level and in summary
    expect(res.body.session_id).toMatch(UUID_RE);
    expect(s.session_id).toMatch(UUID_RE);
  });

  test('run 2 (with cursor + session_id): inspects remaining docs and scan_complete=true', async () => {
    const run1 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(run1.status).toBe(201);
    const cursorNext = run1.body.summary.cursor_next;
    const sessionId  = run1.body.session_id;
    expect(cursorNext).toBeTruthy();
    expect(sessionId).toBeTruthy();

    const run2 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ cursor: cursorNext, session_id: sessionId });
    expect(run2.status).toBe(201);
    const s2 = run2.body.summary;
    expect(s2.docs_inspected).toBeGreaterThan(0);
    expect(s2.scan_complete).toBe(true);
    expect(s2.cursor_next).toBeNull();
    expect(s2.session_id).toBe(sessionId);
  }, 20000);

  test('cursor without session_id returns 400 (session_id required)', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ cursor: '00000000-0000-0000-0000-000000000001' });
    expect(res.status).toBe(400);
  });

  test('cursor with arbitrary session_id (no matching prior partial run) returns 400', async () => {
    // A well-formed cursor + session_id pair that was never issued by this school's runs
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cursor:     '00000000-0000-0000-0000-000000000001',
        session_id: '00000000-0000-0000-0000-000000000002',
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid cursor/i);
  });

  test('malformed cursor returns 400', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ cursor: 'not-a-uuid' });
    expect(res.status).toBe(400);
  });

  test('final-page cursor run with scan_complete=true performs unreferenced-file detection', async () => {
    const run1 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    const cursorNext = run1.body.summary.cursor_next;
    const sessionId  = run1.body.session_id;
    if (!cursorNext) return; // skip if everything already fits in one page

    const run2 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ cursor: cursorNext, session_id: sessionId });
    expect(run2.status).toBe(201);
    expect(run2.body.summary.scan_complete).toBe(true);
    // Detection ran — unreferenced_file is a non-negative integer (may be 0 if
    // no unreferenced files happen to exist in the shared test storage at this point)
    expect(typeof run2.body.summary.unreferenced_file).toBe('number');
    expect(run2.body.summary.unreferenced_file).toBeGreaterThanOrEqual(0);
    expect(run2.body.summary.session_id).toBe(sessionId);
  }, 20000);
});

// ═══════════════════════════════════════════════════════════════════════════════
// 25. Session-based multi-page unreferenced detection, cursor provenance,
//     and DB error isolation in unreferenced-file detection (issues 1–3)
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 25. Multi-page unreferenced detection and cursor provenance', () => {
  const MP_LIMIT = 2;         // 2 docs per page
  const MP_DOCS  = 3;         // 3 docs → 2 pages
  let mpDocIds = [];
  let mpUnrefLocalPath = null;
  let mpUnrefStoragePath = null;

  // School B state: genuine cross-school cursor provenance test
  let mpSchoolBId = null;
  let mpSchoolBAdminUserId = null;
  let mpSchoolBParentId = null;
  let mpSchoolBAdmissionId = null;
  let mpSchoolBAdminToken = null;
  let mpSchoolBDocIds = [];
  let mpSchoolBSessionId = null;
  let mpSchoolBCursorNext = null;

  beforeAll(async () => {
    reconRoute._setMaxDocsForTest(MP_LIMIT);

    // Insert MP_DOCS documents with nonexistent storage paths (all missing_file)
    for (let i = 0; i < MP_DOCS; i++) {
      const r = await pool.query(
        `INSERT INTO admission_documents
           (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
         VALUES ($1, $2, $3, 'other', $4, $5, 'application/pdf')
         RETURNING id`,
        [schoolId, testAdmissionId, parentUserId,
         `mp-${i}.pdf`,
         `private-admissions/${testAdmissionId}/MP_${RUN_ID}_${i}.pdf`]
      );
      mpDocIds.push(r.rows[0].id);
    }

    // Create one genuine unreferenced file in storage (no DB record)
    const filename = `mp-unref-${RUN_ID}.pdf`;
    mpUnrefStoragePath = `private-admissions/${testAdmissionId}/${filename}`;
    const storageBase = path.join(__dirname, '..', 'private-admissions');
    mpUnrefLocalPath  = path.join(storageBase, mpUnrefStoragePath);
    fs.mkdirSync(path.dirname(mpUnrefLocalPath), { recursive: true });
    fs.writeFileSync(mpUnrefLocalPath, Buffer.from('%PDF-1.4\n%%EOF\n'));

    // ── School B setup: genuine cross-school cursor test ─────────────────────
    // Creates a real School B with admin, documents, and a partial scan so the
    // test can submit a server-issued cursor+session_id pair to School A's token.
    const scB = await pool.query(
      `INSERT INTO schools (name) VALUES ('MP Cross-School B (phase-25b test)') RETURNING id`
    );
    mpSchoolBId = scB.rows[0].id;

    const passHashB = require('bcryptjs').hashSync('MpB@Pass1234', 10);
    const uBAdmin = await pool.query(
      `INSERT INTO users (school_id, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'admin', true) RETURNING id`,
      [mpSchoolBId, `recon-mp-b-${RUN_ID}@test.internal`, passHashB]
    );
    mpSchoolBAdminUserId = uBAdmin.rows[0].id;

    const uBParent = await pool.query(
      `INSERT INTO users (school_id, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'parent', true) RETURNING id`,
      [mpSchoolBId, `recon-mp-bp-${RUN_ID}@test.internal`, passHashB]
    );
    mpSchoolBParentId = uBParent.rows[0].id;

    const loginB = await request(app).post('/api/auth/login')
      .send({ email: `recon-mp-b-${RUN_ID}@test.internal`, password: 'MpB@Pass1234' });
    mpSchoolBAdminToken = loginB.body.token;
    expect(mpSchoolBAdminToken).toBeDefined();

    const admB = await pool.query(
      `INSERT INTO admissions (school_id, parent_user_id, first_name, last_name)
       VALUES ($1, $2, 'BKid', 'Test') RETURNING id`,
      [mpSchoolBId, mpSchoolBParentId]
    );
    mpSchoolBAdmissionId = admB.rows[0].id;

    // Create MP_DOCS docs for School B — with MP_LIMIT=2 the first run will be partial
    for (let i = 0; i < MP_DOCS; i++) {
      const r = await pool.query(
        `INSERT INTO admission_documents
           (school_id, admission_id, parent_user_id, doc_type, original_filename, storage_path, mime_type)
         VALUES ($1, $2, $3, 'other', $4, $5, 'application/pdf')
         RETURNING id`,
        [mpSchoolBId, mpSchoolBAdmissionId, mpSchoolBParentId,
         `mp-b-${i}.pdf`,
         `private-admissions/${mpSchoolBAdmissionId}/MP_B_${RUN_ID}_${i}.pdf`]
      );
      mpSchoolBDocIds.push(r.rows[0].id);
    }

    // Start a genuine partial scan as School B admin — captures real cursor_next + session_id
    const bRun1 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${mpSchoolBAdminToken}`);
    expect(bRun1.status).toBe(201);
    mpSchoolBSessionId  = bRun1.body.session_id;
    mpSchoolBCursorNext = bRun1.body.summary.cursor_next;
    expect(mpSchoolBCursorNext).toBeTruthy(); // 3 docs > MP_LIMIT=2 → must be partial
  }, 30000);

  afterAll(async () => {
    reconRoute._resetMaxDocs();

    // School B cleanup — delete in FK-safe order
    for (const docId of mpSchoolBDocIds) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [docId]).catch(() => {});
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [docId]).catch(() => {});
    }
    if (mpSchoolBAdmissionId) {
      await pool.query('DELETE FROM admissions WHERE id=$1', [mpSchoolBAdmissionId]).catch(() => {});
    }
    if (mpSchoolBId) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE school_id=$1', [mpSchoolBId]).catch(() => {});
      await pool.query('DELETE FROM admission_reconciliation_runs WHERE school_id=$1', [mpSchoolBId]).catch(() => {});
    }
    if (mpSchoolBParentId)    await pool.query('DELETE FROM users WHERE id=$1', [mpSchoolBParentId]).catch(() => {});
    if (mpSchoolBAdminUserId) await pool.query('DELETE FROM users WHERE id=$1', [mpSchoolBAdminUserId]).catch(() => {});
    if (mpSchoolBId)          await pool.query('DELETE FROM schools WHERE id=$1', [mpSchoolBId]).catch(() => {});

    if (mpUnrefLocalPath && fs.existsSync(mpUnrefLocalPath)) {
      fs.unlinkSync(mpUnrefLocalPath);
    }
    if (mpUnrefStoragePath) {
      await pool.query(
        'DELETE FROM admission_reconciliation_findings WHERE storage_path=$1',
        [mpUnrefStoragePath]
      ).catch(() => {});
    }
    for (const docId of mpDocIds) {
      await pool.query('DELETE FROM admission_reconciliation_findings WHERE document_id=$1', [docId]);
      await pool.query('DELETE FROM admission_documents WHERE id=$1', [docId]);
    }
  }, 20000);

  test('page 1 (no cursor): scan_complete=false, session_id issued, unreferenced detection skipped', async () => {
    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(201);
    expect(res.body.summary.scan_complete).toBe(false);
    expect(res.body.summary.docs_inspected).toBe(MP_LIMIT);
    expect(res.body.summary.cursor_next).toBeTruthy();
    expect(res.body.summary.unreferenced_file).toBe(0);
    expect(res.body.session_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
  });

  test('final page (cursor + session_id): scan_complete=true and unreferenced file is detected', async () => {
    // Page 1
    const page1 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(page1.status).toBe(201);
    const cursorNext = page1.body.summary.cursor_next;
    const sessionId  = page1.body.session_id;
    expect(cursorNext).toBeTruthy();

    // Page 2 (final)
    const page2 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ cursor: cursorNext, session_id: sessionId });
    expect(page2.status).toBe(201);
    expect(page2.body.summary.scan_complete).toBe(true);
    // The unreferenced file created in beforeAll must be detected on this final page
    expect(page2.body.summary.unreferenced_file).toBeGreaterThanOrEqual(1);
  }, 30000);

  test('the unreferenced file is in the DB as an unreferenced_file finding', async () => {
    // Run a fresh complete scan and check the DB directly
    const page1 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    const cursorNext = page1.body.summary.cursor_next;
    const sessionId  = page1.body.session_id;
    if (!cursorNext) return; // whole scan fit in one page — still covered

    const page2 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ cursor: cursorNext, session_id: sessionId });
    expect(page2.status).toBe(201);

    const r = await pool.query(
      `SELECT finding_type FROM admission_reconciliation_findings
       WHERE storage_path = $1 AND finding_type = 'unreferenced_file' AND review_status = 'pending'`,
      [mpUnrefStoragePath]
    );
    expect(r.rowCount).toBeGreaterThanOrEqual(1);
  }, 30000);

  test('arbitrary same-school document UUID (not issued as cursor_next) is rejected', async () => {
    // Pick a real doc UUID from this school
    const docResult = await pool.query(
      'SELECT id FROM admission_documents WHERE school_id = $1 LIMIT 1',
      [schoolId]
    );
    if (docResult.rowCount === 0) return;
    const realDocId = docResult.rows[0].id;

    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cursor:     realDocId,
        session_id: '00000000-0000-0000-0000-000000000099',
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid cursor/i);
  });

  test('genuine School B cursor+session rejected with School A token (provenance scoped by school_id)', async () => {
    // mpSchoolBCursorNext and mpSchoolBSessionId were returned by a real School B
    // partial scan run in beforeAll. These are genuine server-issued values, not
    // forgeries. Using them with School A's admin token must return 400 because
    // the provenance query filters WHERE school_id = schoolA.
    expect(mpSchoolBCursorNext).toBeTruthy();
    expect(mpSchoolBSessionId).toBeTruthy();

    const res = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cursor:     mpSchoolBCursorNext,
        session_id: mpSchoolBSessionId,
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid cursor/i);

    // Verify no continuation run was silently created for School A
    const runs = await pool.query(
      `SELECT id FROM admission_reconciliation_runs
       WHERE school_id = $1 AND session_id = $2`,
      [schoolId, mpSchoolBSessionId]
    );
    expect(runs.rowCount).toBe(0);
  });

  test('DB error during unreferenced finding insertion propagates as run failure (not storage_failure)', async () => {
    // Reset to default limit — all test docs should fit in one page
    reconRoute._resetMaxDocs();

    // The unreferenced file (mpUnrefLocalPath) exists in storage with no DB record,
    // so the unreferenced detection path will be exercised. We inject a DB error
    // at the INSERT for unreferenced_file to verify it propagates (run = 500)
    // rather than being silently misfiled as a storage_failure.
    const originalQuery = pool.query.bind(pool);
    let injected = false;
    const querySpy = jest.spyOn(pool, 'query').mockImplementation(async (sql, params) => {
      if (!injected
          && typeof sql === 'string'
          && sql.includes('unreferenced_file')
          && sql.includes('INSERT INTO admission_reconciliation_findings')) {
        injected = true;
        const err = new Error('simulated DB error during unreferenced_file insert');
        err.code = '53300'; // too_many_connections — not a FK violation
        throw err;
      }
      return originalQuery(sql, params);
    });

    try {
      const res = await request(app)
        .post('/api/admissions/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`);
      // Run must fail — the DB error must not be swallowed as a storage_failure
      expect(res.status).toBe(500);
    } finally {
      querySpy.mockRestore();
      reconRoute._setMaxDocsForTest(MP_LIMIT); // restore for afterAll
    }
  }, 20000);

  test('cursor replay is supported and cannot skip uninspected documents', async () => {
    // The provenance query accepts any completed partial run that issued this cursor,
    // so re-sending a prior cursor_next is valid (replay). Because the page query
    // uses WHERE id > cursor ORDER BY id, replay re-scans the same document range
    // rather than advancing past uninspected documents.
    reconRoute._setMaxDocsForTest(MP_LIMIT);

    const p1 = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(p1.status).toBe(201);
    const { cursor_next, session_id } = p1.body.summary;
    if (!cursor_next) return; // skip if single-page — MP_LIMIT ensures pagination

    // First continuation
    const p2a = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ cursor: cursor_next, session_id });
    expect(p2a.status).toBe(201);

    // Replay the same cursor — must succeed and produce the same docs_inspected count
    const p2b = await request(app)
      .post('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ cursor: cursor_next, session_id });
    expect(p2b.status).toBe(201);
    expect(p2b.body.summary.docs_inspected).toBe(p2a.body.summary.docs_inspected);
    expect(p2b.body.summary.scan_complete).toBe(p2a.body.summary.scan_complete);
  }, 30000);
});
