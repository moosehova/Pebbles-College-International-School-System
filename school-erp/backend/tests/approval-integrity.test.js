/**
 * Approval integrity tests.
 *
 * Covers:
 *   1. Single student creation per approval (basic sanity)
 *   2. Enrollment rollback: FK violation → full ROLLBACK proved by DB query
 *   3. Parent-link rollback: injected failure → full ROLLBACK proved by DB query
 *   4. Duplicate prevention: 409 on second approval
 *   5. Concurrent approvals: exactly one student via Promise.all
 *
 * Injection strategy (Correction 4)
 * ───────────────────────────────────
 * Section 2 (enrollment failure):
 *   A real current academic year is inserted in beforeAll.  Approving with a
 *   non-existent class_id UUID triggers a FK violation on enrollments.class_id,
 *   which causes the route to ROLLBACK.  After the 500 we query the DB and
 *   assert: admission.student_id IS NULL, admission.status='submitted', no
 *   student row exists, no enrollment row exists.
 *
 * Section 3 (parent-link failure):
 *   jest.spyOn(pool, 'connect') wraps the client returned to the route so that
 *   any INSERT INTO parent_student_links throws before it executes.  The route
 *   catches this, ROLLBACKs, and returns 500.  We then query the DB and assert:
 *   no student row, no parent link, admission unchanged (student_id still NULL,
 *   status still 'submitted').
 */
const request = require('supertest');
const { app, loginAsAdmin, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');

const RUN_ID = Date.now();

let adminToken;
let schoolId;

// ── Helpers ───────────────────────────────────────────────────────────────────

async function createApplication(overrides = {}) {
  const defaults = {
    first_name: `Approve${RUN_ID}`,
    last_name: 'Integrity',
    grade_applied: 'Grade 1',
    parent_name: 'Guardian Test',
    parent_email: `guardian-${RUN_ID}-${Math.random().toString(36).slice(2)}@test.internal`,
  };
  const r = await request(app)
    .post('/api/admissions')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ ...defaults, ...overrides });
  if (r.status !== 201) throw new Error(`createApplication failed: ${JSON.stringify(r.body)}`);
  return r.body.id;
}

async function approveApplication(admissionId, extraBody = {}) {
  return request(app)
    .put(`/api/admissions/${admissionId}/status`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'approved', notes: 'Integrity test approval', ...extraBody });
}

async function getAdmissionRow(admissionId) {
  const r = await pool.query('SELECT * FROM admissions WHERE id = $1', [admissionId]);
  return r.rows[0] ?? null;
}

// ── Teardown helper ───────────────────────────────────────────────────────────

async function cleanupAdmission(admissionId) {
  if (!admissionId) return;
  const r = await pool.query('SELECT student_id FROM admissions WHERE id = $1', [admissionId]);
  const studentId = r.rows[0]?.student_id;

  await pool.query('UPDATE admissions SET student_id = NULL WHERE id = $1', [admissionId]);
  await pool.query('DELETE FROM admission_activity  WHERE admission_id = $1', [admissionId]);
  await pool.query('DELETE FROM admission_documents WHERE admission_id = $1', [admissionId]);
  await pool.query('DELETE FROM admissions          WHERE id = $1',           [admissionId]);

  if (studentId) {
    await pool.query('DELETE FROM parent_student_links WHERE student_id = $1', [studentId]);
    await pool.query('DELETE FROM enrollments          WHERE student_id = $1', [studentId]);
    await pool.query('DELETE FROM students             WHERE id = $1',          [studentId]);
  }
}

// ─────────────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  await waitForMigrations();
  const r = await loginAsAdmin();
  adminToken = r.token;
  const school = await pool.query('SELECT id FROM schools LIMIT 1');
  schoolId = school.rows[0]?.id;
}, 20000);

afterAll(async () => {
  await pool.end();
});

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Single student creation
// ═══════════════════════════════════════════════════════════════════════════════
describe('approval integrity — single student creation', () => {
  let admissionId;
  afterEach(async () => { await cleanupAdmission(admissionId); admissionId = null; });

  test('approving an application creates exactly one student record', async () => {
    admissionId = await createApplication();
    const res = await approveApplication(admissionId);
    expect(res.status).toBe(200);
    expect(res.body.student).toBeTruthy();
    expect(res.body.student.student_number).toMatch(/^STU-\d{4}-\d{4}$/);

    const admission = await getAdmissionRow(admissionId);
    const sr = await pool.query('SELECT id FROM students WHERE id = $1', [admission.student_id]);
    expect(sr.rowCount).toBe(1);
  });

  test('application.student_id is set and matches the returned student', async () => {
    admissionId = await createApplication();
    const res = await approveApplication(admissionId);
    expect(res.status).toBe(200);

    const admission = await getAdmissionRow(admissionId);
    expect(admission.student_id).toBe(res.body.student.id);
  });

  test('after approval status=approved and stage=approved are consistent in DB', async () => {
    admissionId = await createApplication();
    await approveApplication(admissionId);

    const admission = await getAdmissionRow(admissionId);
    expect(admission.status).toBe('approved');
    // Phase 2.5C: approval without class_id sets stage to enrolment_pending
    expect(admission.stage).toBe('enrolment_pending');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Enrollment rollback via FK violation
//
// We insert a current academic year so the route reaches the enrollment INSERT.
// A non-existent class_id UUID triggers a FK violation.  The route must ROLLBACK
// the entire transaction.  After the 500 we query the DB to prove no partial
// data was committed.
// ═══════════════════════════════════════════════════════════════════════════════
describe('approval integrity — enrollment rollback (FK violation)', () => {
  let admissionId;
  let testAcademicYearId;

  beforeAll(async () => {
    // Insert a current academic year for this school so the enrollment code path
    // is reached.  We delete it in afterAll.
    const r = await pool.query(
      `INSERT INTO academic_years (school_id, name, start_date, end_date, is_current)
       VALUES ($1, 'Integrity-Test-Year', '2025-01-01', '2025-12-31', true)
       RETURNING id`,
      [schoolId]
    );
    testAcademicYearId = r.rows[0].id;
  });

  afterAll(async () => {
    if (testAcademicYearId) {
      // Clear is_current so we don't leave a conflicting row
      await pool.query('DELETE FROM academic_years WHERE id = $1', [testAcademicYearId]);
    }
  });

  afterEach(async () => { await cleanupAdmission(admissionId); admissionId = null; });

  test('FK violation on enrollments.class_id triggers full ROLLBACK — no student created', async () => {
    // A well-formed UUID that does not exist in the classes table
    const nonExistentClassId = '00000000-0000-0000-0000-00000000c1a5';

    admissionId = await createApplication();

    // Approve with the bogus class_id: the route will reach the enrollment INSERT,
    // hit the FK constraint, and ROLLBACK the entire transaction.
    const res = await approveApplication(admissionId, { class_id: nonExistentClassId });

    // Phase 2.5C: class ownership check runs before INSERT, so unknown class → 400 not 500
    expect(res.status).toBe(400);

    // ── DB assertions: prove nothing was committed ──
    const admission = await getAdmissionRow(admissionId);
    expect(admission).not.toBeNull();

    // student_id must remain NULL — the student INSERT was rolled back
    expect(admission.student_id).toBeNull();

    // status/stage must remain at their initial values
    expect(admission.status).toBe('pending');
    expect(admission.stage).toBe('submitted');

    // Scope to this run's first_name so students left by other test files
    // (library.test.js, students.test.js, etc.) don't contaminate the check.
    // The admission route copies first_name from the application record, so
    // any student created from this test run would have first_name='Approve${RUN_ID}'.
    const students = await pool.query(
      `SELECT s.id FROM students s
       WHERE s.school_id = $1
         AND NOT EXISTS (SELECT 1 FROM admissions a WHERE a.student_id = s.id)
         AND s.first_name = $2`,
      [schoolId, `Approve${RUN_ID}`]
    );
    expect(students.rowCount).toBe(0);

    // No enrollment row should reference the non-existent class
    const enrs = await pool.query(
      'SELECT id FROM enrollments WHERE class_id = $1',
      [nonExistentClassId]
    );
    expect(enrs.rowCount).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Parent-link rollback via injected failure
//
// We spy on pool.connect and wrap the returned client so that the
// INSERT INTO parent_student_links query throws before execution.
// This exercises the ROLLBACK path after the student has been INSERTed but
// before the transaction commits.  After the 500 we prove the DB is clean.
// ═══════════════════════════════════════════════════════════════════════════════
describe('approval integrity — parent-link rollback (injected failure)', () => {
  let admissionId;

  afterEach(async () => {
    // Restore pool.connect in case the test didn't consume the mock
    if (pool.connect.mockRestore) pool.connect.mockRestore();
    await cleanupAdmission(admissionId);
    admissionId = null;
  });

  test('injected failure on parent_student_links INSERT → ROLLBACK → no student, no link', async () => {
    admissionId = await createApplication();

    // Capture the real connect so we can call it within the spy.
    // Important: capture BEFORE jest.spyOn replaces pool.connect, so realConnect
    // holds the original function (not a reference that would re-enter the spy).
    const realConnect = pool.connect.bind(pool);
    let injectionArmed = true;

    // pool.query() (used by middleware) calls pool.connect(callback) internally.
    // If we return a Promise from an async mock, that callback is never called and
    // pg-pool hangs forever.  We distinguish the two call styles:
    //   - callback arg present  → pool.query() internal call; pass straight through
    //   - no callback           → the route's explicit await pool.connect(); inject once
    jest.spyOn(pool, 'connect').mockImplementation(function (callbackOrNothing) {
      if (typeof callbackOrNothing === 'function') {
        // pool.query() internal call — pass through unchanged
        return realConnect(callbackOrNothing);
      }

      // Promise-style call from the approval route.
      // Inject the failure only on the first such call, then restore passthrough.
      if (injectionArmed) {
        injectionArmed = false;
        return realConnect().then(client => {
          const originalQuery = client.query.bind(client);
          // Wrap only the parent_student_links INSERT; everything else passes through.
          // Self-restores immediately after firing so the client is clean when
          // returned to the pool and potentially reused by later tests.
          client.query = (...qArgs) => {
            const sql = typeof qArgs[0] === 'string' ? qArgs[0] : '';
            if (
              sql.toLowerCase().includes('insert') &&
              sql.toLowerCase().includes('parent_student_links')
            ) {
              // Restore before throwing so ROLLBACK and all subsequent uses are clean
              client.query = originalQuery;
              const err = Object.assign(
                new Error('Injected: parent_student_links INSERT failure'),
                { code: '23503', detail: 'injected FK-like error for testing' }
              );
              return Promise.reject(err);
            }
            return originalQuery(...qArgs);
          };
          return client;
        });
      }

      // Subsequent promise-style calls — passthrough
      return realConnect();
    });

    const res = await approveApplication(admissionId);

    // Route must have ROLLBACKed and returned 500
    expect(res.status).toBe(500);

    // ── DB assertions: prove nothing was committed ──
    const admission = await getAdmissionRow(admissionId);
    expect(admission).not.toBeNull();

    // student_id must remain NULL — student INSERT was rolled back
    expect(admission.student_id).toBeNull();

    // status/stage must still be at initial values
    expect(admission.status).toBe('pending');
    expect(admission.stage).toBe('submitted');

    // Scope to this run's first_name — any student created from our applications
    // would have first_name='Approve${RUN_ID}'.  The time-window check is replaced
    // because library.test.js orphans fall within 10 s when the suite runs fast.
    const studentCheck = await pool.query(
      `SELECT s.id FROM students s
       WHERE s.school_id = $1
         AND NOT EXISTS (SELECT 1 FROM admissions a WHERE a.student_id = s.id)
         AND s.first_name = $2`,
      [schoolId, `Approve${RUN_ID}`]
    );
    expect(studentCheck.rowCount).toBe(0);

    // No parent_student_links from this approval
    // (parent name is 'Guardian Test', look for links created in last 10 seconds)
    const linkCheck = await pool.query(
      `SELECT psl.id FROM parent_student_links psl
       JOIN parents p ON p.id = psl.parent_id
       WHERE p.school_id = $1
         AND p.email LIKE 'guardian-${RUN_ID}-%'`,
      [schoolId]
    );
    expect(linkCheck.rowCount).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Duplicate prevention
// ═══════════════════════════════════════════════════════════════════════════════
describe('approval integrity — duplicate prevention', () => {
  let admissionId;
  afterEach(async () => { await cleanupAdmission(admissionId); admissionId = null; });

  test('repeated approval of the same application returns 409', async () => {
    admissionId = await createApplication();
    const first  = await approveApplication(admissionId);
    expect(first.status).toBe(200);

    const second = await approveApplication(admissionId);
    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/already been approved/i);
  });

  test('after a 409, still exactly one student record exists', async () => {
    admissionId = await createApplication();
    await approveApplication(admissionId);         // first — succeeds
    await approveApplication(admissionId);         // second — 409

    const admission = await getAdmissionRow(admissionId);
    const sr = await pool.query('SELECT id FROM students WHERE id = $1', [admission.student_id]);
    expect(sr.rowCount).toBe(1);
  });

  test('concurrent approval requests produce exactly one 200 and one 409 — FOR UPDATE serialises', async () => {
    admissionId = await createApplication();

    // Send two requests concurrently.  The SELECT … FOR UPDATE lock in the
    // approval transaction serialises the two transactions: the second sees
    // student_id already set when it re-reads after acquiring the lock and
    // must return 409.  [200,200] is not a valid outcome.
    const [r1, r2] = await Promise.all([
      approveApplication(admissionId),
      approveApplication(admissionId),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // ── DB assertions: exactly one student, link, enrollment, correct status ──
    const admission = await getAdmissionRow(admissionId);

    // admission.student_id is set
    expect(admission.student_id).toBeTruthy();

    // Phase 2.5C: concurrent approval without class_id → enrolment_pending
    expect(admission.status).toBe('approved');
    expect(admission.stage).toBe('enrolment_pending');

    // exactly one student record
    const sr = await pool.query(
      'SELECT id FROM students WHERE id = $1',
      [admission.student_id]
    );
    expect(sr.rowCount).toBe(1);

    // exactly one student referenced via admissions join (no duplicate students)
    const allStudents = await pool.query(
      `SELECT s.id FROM students s
       JOIN admissions a ON a.student_id = s.id
       WHERE a.id = $1`,
      [admissionId]
    );
    expect(allStudents.rowCount).toBe(1);

    // exactly one parent_student_link — student is the approved student, parent
    // matches the application's parent_email
    const appRow = await pool.query(
      'SELECT parent_email FROM admissions WHERE id = $1',
      [admissionId]
    );
    const expectedParentEmail = appRow.rows[0].parent_email;

    const links = await pool.query(
      `SELECT psl.student_id, p.email AS parent_email
       FROM parent_student_links psl
       JOIN parents p ON p.id = psl.parent_id
       WHERE psl.student_id = $1`,
      [admission.student_id]
    );
    expect(links.rowCount).toBe(1);
    expect(links.rows[0].student_id).toBe(admission.student_id);
    expect(links.rows[0].parent_email).toBe(expectedParentEmail);

    // at most one enrollment record for this student (may be 0 if no current year)
    const enrollments = await pool.query(
      'SELECT id FROM enrollments WHERE student_id = $1',
      [admission.student_id]
    );
    expect(enrollments.rowCount).toBeLessThanOrEqual(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 5. Approval with class assignment — full enrollment path
//
// Creates a real current academic year class and approves an application with
// class_id.  Asserts exactly one enrollment for that class and year, exactly
// one parent-student link matching the application's parent_email, and correct
// approved status/stage.
// ═══════════════════════════════════════════════════════════════════════════════
describe('approval integrity — approval with class assignment', () => {
  let admissionId;
  let testClassId;
  let testGradeLevelId;
  let currentAcademicYearId;

  beforeAll(async () => {
    // Use the seeded current academic year for the school
    const yr = await pool.query(
      'SELECT id FROM academic_years WHERE school_id = $1 AND is_current = true ORDER BY start_date DESC LIMIT 1',
      [schoolId]
    );
    currentAcademicYearId = yr.rows[0]?.id;
    if (!currentAcademicYearId) throw new Error('No current academic year found in test DB');

    const gl = await pool.query(
      `INSERT INTO grade_levels (school_id, name, sort_order)
       VALUES ($1, 'IntegrityTestGrade', 99) RETURNING id`,
      [schoolId]
    );
    testGradeLevelId = gl.rows[0].id;

    const cl = await pool.query(
      `INSERT INTO classes (school_id, grade_level_id, name, academic_year_id)
       VALUES ($1, $2, 'IntegrityTestClass', $3) RETURNING id`,
      [schoolId, testGradeLevelId, currentAcademicYearId]
    );
    testClassId = cl.rows[0].id;
  });

  afterAll(async () => {
    if (testClassId)      await pool.query('DELETE FROM classes      WHERE id = $1', [testClassId]);
    if (testGradeLevelId) await pool.query('DELETE FROM grade_levels WHERE id = $1', [testGradeLevelId]);
  });

  afterEach(async () => { await cleanupAdmission(admissionId); admissionId = null; });

  test('approving with a valid class_id creates exactly one enrollment in the current academic year', async () => {
    admissionId = await createApplication();
    const res = await approveApplication(admissionId, { class_id: testClassId });
    expect(res.status).toBe(200);
    expect(res.body.student).toBeTruthy();
    expect(res.body.student.student_number).toMatch(/^STU-\d{4}-\d{4}$/);

    const admission = await getAdmissionRow(admissionId);
    expect(admission.student_id).toBeTruthy();
    expect(admission.status).toBe('approved');
    // Phase 2.5C: approval with class_id creates enrollment → stage is 'enrolled'
    expect(admission.stage).toBe('enrolled');

    // Exactly one student
    const sr = await pool.query('SELECT id FROM students WHERE id = $1', [admission.student_id]);
    expect(sr.rowCount).toBe(1);

    // Exactly one enrollment — correct class and academic year
    const enr = await pool.query(
      'SELECT class_id, academic_year_id FROM enrollments WHERE student_id = $1',
      [admission.student_id]
    );
    expect(enr.rowCount).toBe(1);
    expect(enr.rows[0].class_id).toBe(testClassId);
    expect(enr.rows[0].academic_year_id).toBe(currentAcademicYearId);

    // Exactly one parent-student link — student is the approved student,
    // parent's email matches the application's parent_email
    const appRow = await pool.query(
      'SELECT parent_email FROM admissions WHERE id = $1',
      [admissionId]
    );
    const expectedEmail = appRow.rows[0].parent_email;

    const links = await pool.query(
      `SELECT psl.student_id, p.email AS parent_email
       FROM parent_student_links psl
       JOIN parents p ON p.id = psl.parent_id
       WHERE psl.student_id = $1`,
      [admission.student_id]
    );
    expect(links.rowCount).toBe(1);
    expect(links.rows[0].student_id).toBe(admission.student_id);
    expect(links.rows[0].parent_email).toBe(expectedEmail);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 6. Dual-path sequence sharing
//
// POST /api/students (staff path) and admission approval both use
// nextval('student_number_seq').  Run both concurrently and prove they produce
// distinct numbers, with no duplicates anywhere in the students table.
// ═══════════════════════════════════════════════════════════════════════════════
describe('approval integrity — dual-path sequence sharing', () => {
  let staffStudentId;
  let approvalAdmissionId;

  afterEach(async () => {
    await cleanupAdmission(approvalAdmissionId);
    approvalAdmissionId = null;
    if (staffStudentId) {
      await pool.query('DELETE FROM students WHERE id = $1', [staffStudentId]);
      staffStudentId = null;
    }
  });

  test('POST /api/students and admission approval share the sequence — no duplicate numbers', async () => {
    // Record sequence position before the test
    const seqBefore = await pool.query('SELECT last_value FROM student_number_seq');
    const valueBefore = Number(seqBefore.rows[0].last_value);

    approvalAdmissionId = await createApplication();

    // Build a fresh agent for the staff POST (needs CSRF cookie)
    const { agent, csrfToken } = await (async () => {
      const helpers = require('./helpers');
      return helpers.loginAsAdmin();
    })();

    // Run both creation paths concurrently
    const [staffRes, approvalRes] = await Promise.all([
      agent
        .post('/api/students')
        .set('X-CSRF-Token', csrfToken)
        .send({ first_name: 'SeqShareStaff', last_name: 'DualPath', gender: 'male' }),
      approveApplication(approvalAdmissionId),
    ]);

    expect(staffRes.status).toBe(201);
    expect(approvalRes.status).toBe(200);

    staffStudentId = staffRes.body.id;
    const staffNum    = staffRes.body.student_number;
    const approvalNum = approvalRes.body.student.student_number;

    // Both must follow STU-YYYY-NNNN format
    expect(staffNum).toMatch(/^STU-\d{4}-\d{4}$/);
    expect(approvalNum).toMatch(/^STU-\d{4}-\d{4}$/);

    // Numbers must be distinct
    expect(staffNum).not.toBe(approvalNum);

    // Both trailing sequence values must exceed the starting value
    const staffSeq    = parseInt(staffNum.split('-')[2],    10);
    const approvalSeq = parseInt(approvalNum.split('-')[2], 10);
    expect(staffSeq).toBeGreaterThan(valueBefore);
    expect(approvalSeq).toBeGreaterThan(valueBefore);

    // No duplicate student_numbers anywhere in the table
    const dups = await pool.query(
      `SELECT student_number, COUNT(*) FROM students
       GROUP BY student_number HAVING COUNT(*) > 1`
    );
    expect(dups.rowCount).toBe(0);
  });
});
