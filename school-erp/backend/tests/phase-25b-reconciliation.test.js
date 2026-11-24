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
 * 14.  Cross-school isolation — school B findings invisible to school A
 * 15.  Reconciliation never deletes or modifies files
 * 16.  Bounded scan — partial scan reported; unreferenced detection skipped
 * 17.  Storage outage — missing base dir / listing failure → storage_failure
 * 18.  storage.listPrivateAdmissionFiles distinguishes unavailable vs empty
 * 19.  Raw storage errors / private paths not exposed in API responses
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
    expect(finding).toBeDefined(); // fail loudly if fixture finding missing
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

      // The failing document must NOT also produce a missing_file finding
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
    // ON CONFLICT DO NOTHING → 0 new rows inserted for the same pending finding
    expect(res.body.summary.missing_file).toBe(0);

    // But the DB still has exactly one pending finding for this document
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
    expect(patchFindingId).toBeDefined(); // fail loudly if fixture missing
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
      .send({ review_status: 'pending' }); // 'pending' is not an allowed update value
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
    expect(noSideEffectFindingId).toBeDefined(); // fail loudly if fixture missing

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

    // Allow any fire-and-forget writes to settle (there should be none for orphan)
    await new Promise(r => setTimeout(r, 300));

    // Orphan row must STILL be unreviewed — reconciliation does not modify it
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
    expect(activityFindingId).toBeDefined(); // fail loudly if fixture missing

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
    expect(atomicFindingId).toBeDefined(); // fail loudly if fixture missing

    // Add a temporary CHECK (false) constraint so any INSERT into
    // admission_activity fails with a constraint violation.  PostgreSQL DDL
    // is transactional; the constraint is dropped in the finally clause even
    // if the assertion itself fails.  No mocking required.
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

      // Transaction must have rolled back — finding is still pending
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
// 14. Cross-school isolation
// ═══════════════════════════════════════════════════════════════════════════════
describe('Phase 2.5B — 14. Cross-school isolation', () => {
  let alienSchoolId, alienRunId;

  beforeAll(async () => {
    const sc = await pool.query(
      `INSERT INTO schools (name) VALUES ('Alien Recon School (phase-25b test)') RETURNING id`
    );
    alienSchoolId = sc.rows[0].id;

    const run = await pool.query(
      `INSERT INTO admission_reconciliation_runs (school_id, run_by, status)
       VALUES ($1, $2, 'completed') RETURNING id`,
      [alienSchoolId, adminUserId]
    );
    alienRunId = run.rows[0].id;

    await pool.query(
      `INSERT INTO admission_reconciliation_findings
         (school_id, run_id, finding_type, detail)
       VALUES ($1, $2, 'missing_file', 'Alien school finding — must not be visible to other schools')`,
      [alienSchoolId, alienRunId]
    );
  }, 15000);

  afterAll(async () => {
    if (alienRunId) await pool.query('DELETE FROM admission_reconciliation_runs WHERE id=$1', [alienRunId]);
    if (alienSchoolId) await pool.query('DELETE FROM schools WHERE id=$1', [alienSchoolId]);
  }, 10000);

  test('GET /findings for school A does not include school B findings', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/findings')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const alienFindings = res.body.findings.filter(
      f => f.detail && f.detail.includes('Alien school finding')
    );
    expect(alienFindings.length).toBe(0);
  });

  test('GET /runs for school A does not include school B runs', async () => {
    const res = await request(app)
      .get('/api/admissions/reconciliation/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const dbCount = await pool.query(
      'SELECT COUNT(*) FROM admission_reconciliation_runs WHERE school_id=$1', [schoolId]
    );
    expect(res.body.total).toBe(parseInt(dbCount.rows[0].count));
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
    // Reduce limit to 2 and insert 3 documents so the scan is forced partial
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
    // unreferenced_file must be 0 because we skipped that detection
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
      expect(res.body.summary.unreferenced_file).toBe(0); // no false unreferenced findings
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
      // Return false for the base private-admissions directory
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
      // If a finding was created, its detail must not contain the raw error message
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
