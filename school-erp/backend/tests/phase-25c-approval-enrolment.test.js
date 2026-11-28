/**
 * Phase 2.5C — Approval-to-Enrolment Automation
 *
 * Tests:
 *  Block 1  — PATCH /stage blocks enrolled directly
 *  Block 2  — Approval without class: stage = enrolment_pending
 *  Block 3  — Approval with class: validation, stage = enrolled, rollback
 *  Block 4  — Parent portal verification (inactive, wrong-school, valid)
 *  Block 5  — POST /:id/enrol: validation, success, duplicates, concurrency
 *  Block 6  — Concurrent approval: only one student created
 *  Block 7  — Parent Portal compatibility
 */

const request = require('supertest');
const { app, loginAsAdmin, waitForMigrations } = require('./helpers');
const pool = require('../src/config/database');

// ── Constants ─────────────────────────────────────────────────────────────────

const RUN_ID     = Date.now();
const SCHOOL_ID  = '11111111-1111-1111-1111-111111111111'; // seeded
const YEAR_ID    = '33333333-3333-3333-3333-333333333333'; // seeded current year
const TERM_ID    = '44444444-4444-4444-4444-444444444444'; // seeded current term

// ── State ─────────────────────────────────────────────────────────────────────

let adminToken;

// School B (for cross-school tests)
let schoolBId, schoolBAdminId, schoolBAdminToken, classBId;

// School NoYear (no current academic year — for missing-year tests)
let noYearSchoolId, noYearAdminId, noYearAdminToken, noYearClassId;

// Classes and years for School A
let classCurrentYearId;   // class with academic_year_id = YEAR_ID
let classNoYearId;        // class with no academic_year_id (also school A)
let otherYearId;          // non-current academic year for school A
let otherTermId;          // a term for otherYear
let classOtherYearId;     // class with academic_year_id = otherYearId

// Parent users for portal verification
let activeParentUserId;         // role='parent', is_active=true, school_id=SCHOOL_ID
let inactiveParentUserId;       // role='parent', is_active=false, school_id=SCHOOL_ID
let wrongSchoolParentUserId;    // role='parent', is_active=true, school_id=schoolBId

// Track all admission IDs created for cleanup
const createdAdmissionIds = [];
const createdStudentIds   = [];

// ── Helpers ───────────────────────────────────────────────────────────────────

async function createAdmission(opts = {}) {
  const r = await pool.query(
    `INSERT INTO admissions (school_id, first_name, last_name, stage, parent_user_id)
     VALUES ($1, 'C25C', 'Applicant', 'submitted', $2) RETURNING *`,
    [opts.schoolId || SCHOOL_ID, opts.parentUserId || null]
  );
  createdAdmissionIds.push(r.rows[0].id);
  return r.rows[0];
}

async function approveAdmission(admissionId, token) {
  const r = await request(app)
    .put(`/api/admissions/${admissionId}/status`)
    .set('Authorization', `Bearer ${token}`)
    .send({ status: 'approved' });
  if (r.body.student?.id) createdStudentIds.push(r.body.student.id);
  if (r.body.student_id) createdStudentIds.push(r.body.student_id);
  return r;
}

// ── Setup ─────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  await waitForMigrations();
  adminToken = (await loginAsAdmin()).token;

  // ── School B ────────────────────────────────────────────────────────────────
  const schoolBRow = await pool.query(
    `INSERT INTO schools (name, email) VALUES ('C25C School B ${RUN_ID}', 'c25c-b-${RUN_ID}@test.internal') RETURNING id`
  );
  schoolBId = schoolBRow.rows[0].id;

  const schoolBAdminRow = await pool.query(
    `INSERT INTO users (school_id, email, password_hash, role, is_active)
     VALUES ($1, 'c25c-b-admin-${RUN_ID}@test.internal',
             '$2a$10$4wnjsSyad52UbYbVsqewQugN7l6EbVsHn2PtTJHdqAFjkIprMnRSW',
             'admin', true) RETURNING id`,
    [schoolBId]
  );
  schoolBAdminId = schoolBAdminRow.rows[0].id;

  const schoolBLogin = await request(app).post('/api/auth/login').send({
    email: `c25c-b-admin-${RUN_ID}@test.internal`,
    password: 'Admin@1234',
  });
  schoolBAdminToken = schoolBLogin.body.token;

  const classBRow = await pool.query(
    `INSERT INTO classes (school_id, name) VALUES ($1, 'B-Class-${RUN_ID}') RETURNING id`,
    [schoolBId]
  );
  classBId = classBRow.rows[0].id;

  // ── School NoYear (no current academic year) ─────────────────────────────────
  const noYearSchoolRow = await pool.query(
    `INSERT INTO schools (name, email) VALUES ('C25C NoYear ${RUN_ID}', 'c25c-ny-${RUN_ID}@test.internal') RETURNING id`
  );
  noYearSchoolId = noYearSchoolRow.rows[0].id;

  const noYearAdminRow = await pool.query(
    `INSERT INTO users (school_id, email, password_hash, role, is_active)
     VALUES ($1, 'c25c-ny-admin-${RUN_ID}@test.internal',
             '$2a$10$4wnjsSyad52UbYbVsqewQugN7l6EbVsHn2PtTJHdqAFjkIprMnRSW',
             'admin', true) RETURNING id`,
    [noYearSchoolId]
  );
  noYearAdminId = noYearAdminRow.rows[0].id;

  const noYearLogin = await request(app).post('/api/auth/login').send({
    email: `c25c-ny-admin-${RUN_ID}@test.internal`,
    password: 'Admin@1234',
  });
  noYearAdminToken = noYearLogin.body.token;

  const noYearClassRow = await pool.query(
    `INSERT INTO classes (school_id, name) VALUES ($1, 'NY-Class-${RUN_ID}') RETURNING id`,
    [noYearSchoolId]
  );
  noYearClassId = noYearClassRow.rows[0].id;

  // ── School A: extra classes and years ───────────────────────────────────────
  const classCurrentRow = await pool.query(
    `INSERT INTO classes (school_id, name, academic_year_id) VALUES ($1, 'C25C-Current-${RUN_ID}', $2) RETURNING id`,
    [SCHOOL_ID, YEAR_ID]
  );
  classCurrentYearId = classCurrentRow.rows[0].id;

  const classNoYearRow = await pool.query(
    `INSERT INTO classes (school_id, name) VALUES ($1, 'C25C-NoYear-${RUN_ID}') RETURNING id`,
    [SCHOOL_ID]
  );
  classNoYearId = classNoYearRow.rows[0].id;

  const otherYearRow = await pool.query(
    `INSERT INTO academic_years (school_id, name, start_date, end_date, is_current)
     VALUES ($1, 'C25C-OtherYear-${RUN_ID}', '2025-01-01', '2025-12-31', false) RETURNING id`,
    [SCHOOL_ID]
  );
  otherYearId = otherYearRow.rows[0].id;

  const otherTermRow = await pool.query(
    `INSERT INTO terms (academic_year_id, name, start_date, end_date, is_current)
     VALUES ($1, 'C25C-OtherTerm-${RUN_ID}', '2025-01-01', '2025-04-30', false) RETURNING id`,
    [otherYearId]
  );
  otherTermId = otherTermRow.rows[0].id;

  const classOtherYearRow = await pool.query(
    `INSERT INTO classes (school_id, name, academic_year_id) VALUES ($1, 'C25C-OtherYear-${RUN_ID}', $2) RETURNING id`,
    [SCHOOL_ID, otherYearId]
  );
  classOtherYearId = classOtherYearRow.rows[0].id;

  // ── Parent users for portal tests ───────────────────────────────────────────
  const activeParentRow = await pool.query(
    `INSERT INTO users (school_id, email, password_hash, role, is_active)
     VALUES ($1, 'c25c-parent-active-${RUN_ID}@test.internal',
             '$2b$10$cEnMpzq8WFifqJqABhiLse6X7rPKXMiWqPzSr7QklXqnb3cEF/MkO',
             'parent', true) RETURNING id`,
    [SCHOOL_ID]
  );
  activeParentUserId = activeParentRow.rows[0].id;
  await pool.query(
    `INSERT INTO parents (school_id, user_id, first_name, last_name)
     VALUES ($1, $2, 'ActiveParent', 'C25C')`,
    [SCHOOL_ID, activeParentUserId]
  );

  const inactiveParentRow = await pool.query(
    `INSERT INTO users (school_id, email, password_hash, role, is_active)
     VALUES ($1, 'c25c-parent-inactive-${RUN_ID}@test.internal',
             '$2b$10$cEnMpzq8WFifqJqABhiLse6X7rPKXMiWqPzSr7QklXqnb3cEF/MkO',
             'parent', false) RETURNING id`,
    [SCHOOL_ID]
  );
  inactiveParentUserId = inactiveParentRow.rows[0].id;

  const wrongSchoolParentRow = await pool.query(
    `INSERT INTO users (school_id, email, password_hash, role, is_active)
     VALUES ($1, 'c25c-parent-wrong-${RUN_ID}@test.internal',
             '$2b$10$cEnMpzq8WFifqJqABhiLse6X7rPKXMiWqPzSr7QklXqnb3cEF/MkO',
             'parent', true) RETURNING id`,
    [schoolBId]
  );
  wrongSchoolParentUserId = wrongSchoolParentRow.rows[0].id;
}, 30000);

// ── Teardown ──────────────────────────────────────────────────────────────────

afterAll(async () => {
  if (createdAdmissionIds.length || createdStudentIds.length) {
    const ids = createdAdmissionIds;
    // Delete enrollments before classes (FK: enrollments.class_id → classes)
    if (createdStudentIds.length) {
      await pool.query('DELETE FROM enrollments        WHERE student_id = ANY($1)', [createdStudentIds]);
      await pool.query('DELETE FROM parent_student_links WHERE student_id = ANY($1)', [createdStudentIds]);
    }
    if (ids.length) {
      await pool.query('DELETE FROM admission_activity  WHERE admission_id = ANY($1)', [ids]);
      await pool.query('DELETE FROM admissions          WHERE id = ANY($1)', [ids]);
    }
    if (createdStudentIds.length) {
      await pool.query('DELETE FROM students            WHERE id = ANY($1)', [createdStudentIds]);
    }
  }

  // School A extras — delete enrollments first (FK: enrollments.class_id → classes)
  if (createdStudentIds.length && classCurrentYearId) {
    // already deleted above; this is a belt-and-suspenders pass
    await pool.query('DELETE FROM enrollments WHERE class_id = ANY($1)', [[classCurrentYearId, classNoYearId, classOtherYearId]]).catch(() => {});
  }
  if (classCurrentYearId) await pool.query('DELETE FROM classes WHERE id = ANY($1)', [[classCurrentYearId, classNoYearId, classOtherYearId]]);
  if (otherTermId)         await pool.query('DELETE FROM terms WHERE id=$1', [otherTermId]);
  if (otherYearId)         await pool.query('DELETE FROM academic_years WHERE id=$1', [otherYearId]);

  // Parent users
  const parentIds = [activeParentUserId, inactiveParentUserId, wrongSchoolParentUserId].filter(Boolean);
  if (parentIds.length) {
    await pool.query('DELETE FROM parents WHERE user_id = ANY($1)', [parentIds]);
    await pool.query('DELETE FROM users   WHERE id = ANY($1)', [parentIds]);
  }

  // School B
  if (classBId)       await pool.query('DELETE FROM classes WHERE id=$1', [classBId]);
  if (schoolBAdminId) await pool.query('DELETE FROM users   WHERE id=$1', [schoolBAdminId]);
  if (schoolBId)      await pool.query('DELETE FROM schools WHERE id=$1', [schoolBId]);

  // School NoYear
  if (noYearClassId)  await pool.query('DELETE FROM classes WHERE id=$1', [noYearClassId]);
  if (noYearAdminId)  await pool.query('DELETE FROM users   WHERE id=$1', [noYearAdminId]);
  if (noYearSchoolId) await pool.query('DELETE FROM schools WHERE id=$1', [noYearSchoolId]);

  await pool.end();
}, 20000);

// ═══════════════════════════════════════════════════════════════════════════════
// Block 1 — PATCH /stage must not set enrolled directly
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 1 — PATCH /stage blocks enrolled directly', () => {
  let admId;
  beforeAll(async () => { const a = await createAdmission(); admId = a.id; });

  test('setting stage=enrolled via PATCH returns 400', async () => {
    const res = await request(app)
      .patch(`/api/admissions/${admId}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'enrolled' });
    expect(res.status).toBe(400);
  });

  test('setting stage=under_review via PATCH succeeds', async () => {
    const res = await request(app)
      .patch(`/api/admissions/${admId}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'under_review' });
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('under_review');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 2 — Approval without class placement
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 2 — Approval without class placement', () => {
  let admId;
  beforeAll(async () => { const a = await createAdmission(); admId = a.id; });

  test('approving without class_id sets stage to enrolment_pending', async () => {
    const res = await approveAdmission(admId, adminToken);
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('enrolment_pending');
    expect(res.body.student_id).toBeTruthy();
  });

  test('second approval attempt returns 409 (idempotency guard)', async () => {
    const res = await approveAdmission(admId, adminToken);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already been approved/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 3 — Approval with class placement
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 3 — Approval with class: validation, stage=enrolled, rollback', () => {
  test('approving with valid class sets stage to enrolled and creates enrollment', async () => {
    const adm = await createAdmission();
    const res = await request(app)
      .put(`/api/admissions/${adm.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', class_id: classCurrentYearId });
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('enrolled');
    expect(res.body.student_id).toBeTruthy();

    const enr = await pool.query(
      'SELECT id FROM enrollments WHERE student_id=$1 AND class_id=$2 AND academic_year_id=$3',
      [res.body.student_id, classCurrentYearId, YEAR_ID]
    );
    expect(enr.rowCount).toBe(1);
  });

  test('wrong-school class returns 400 and rolls back student creation', async () => {
    const adm = await createAdmission();
    const res = await request(app)
      .put(`/api/admissions/${adm.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', class_id: classBId });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/class not found/i);

    const check = await pool.query('SELECT student_id FROM admissions WHERE id=$1', [adm.id]);
    expect(check.rows[0].student_id).toBeNull();
  });

  test('class-academic-year mismatch returns 400 and rolls back student creation', async () => {
    const adm = await createAdmission();
    const res = await request(app)
      .put(`/api/admissions/${adm.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', class_id: classOtherYearId });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/academic year/i);

    const check = await pool.query('SELECT student_id FROM admissions WHERE id=$1', [adm.id]);
    expect(check.rows[0].student_id).toBeNull();
  });

  test('missing current academic year returns 400 and rolls back student creation', async () => {
    // noYearSchoolId has no academic years at all
    const adm = await createAdmission({ schoolId: noYearSchoolId });
    const res = await request(app)
      .put(`/api/admissions/${adm.id}/status`)
      .set('Authorization', `Bearer ${noYearAdminToken}`)
      .send({ status: 'approved', class_id: noYearClassId });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no current academic year/i);

    const check = await pool.query('SELECT student_id FROM admissions WHERE id=$1', [adm.id]);
    expect(check.rows[0].student_id).toBeNull();
  });

  test('class with no academic_year_id enrols using current year', async () => {
    const adm = await createAdmission();
    const res = await request(app)
      .put(`/api/admissions/${adm.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', class_id: classNoYearId });
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('enrolled');

    const enr = await pool.query(
      'SELECT id FROM enrollments WHERE student_id=$1 AND academic_year_id=$2',
      [res.body.student_id, YEAR_ID]
    );
    expect(enr.rowCount).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 4 — Parent portal verification
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 4 — Parent portal verification', () => {
  test('inactive parent logs portal_access_check_failed; approval still succeeds', async () => {
    const adm = await createAdmission({ parentUserId: inactiveParentUserId });
    const res = await approveAdmission(adm.id, adminToken);
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('enrolment_pending');

    const activity = await pool.query(
      `SELECT action FROM admission_activity
       WHERE admission_id=$1 AND action='portal_access_check_failed'`,
      [adm.id]
    );
    expect(activity.rowCount).toBe(1);
  });

  test('wrong-school parent logs portal_access_check_failed; approval still succeeds', async () => {
    const adm = await createAdmission({ parentUserId: wrongSchoolParentUserId });
    const res = await approveAdmission(adm.id, adminToken);
    expect(res.status).toBe(200);

    const activity = await pool.query(
      `SELECT action FROM admission_activity
       WHERE admission_id=$1 AND action='portal_access_check_failed'`,
      [adm.id]
    );
    expect(activity.rowCount).toBe(1);
  });

  test('valid portal parent does not log portal_access_check_failed', async () => {
    const adm = await createAdmission({ parentUserId: activeParentUserId });
    const res = await approveAdmission(adm.id, adminToken);
    expect(res.status).toBe(200);

    const activity = await pool.query(
      `SELECT action FROM admission_activity
       WHERE admission_id=$1 AND action='portal_access_check_failed'`,
      [adm.id]
    );
    expect(activity.rowCount).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 5 — POST /:id/enrol
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 5 — POST /:id/enrol', () => {
  // Fresh enrolment_pending admission for each test that needs one
  async function makeEnrolmentPending() {
    const adm = await createAdmission();
    const r = await approveAdmission(adm.id, adminToken);
    return { admId: adm.id, studentId: r.body.student_id };
  }

  test('successful later enrolment transitions to enrolled (201)', async () => {
    const { admId, studentId } = await makeEnrolmentPending();
    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classCurrentYearId });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe('enrolled');
    expect(res.body.enrollment_id).toBeTruthy();

    const enr = await pool.query(
      'SELECT id FROM enrollments WHERE student_id=$1 AND class_id=$2',
      [studentId, classCurrentYearId]
    );
    expect(enr.rowCount).toBe(1);
  });

  test('wrong-school class returns 400', async () => {
    const { admId } = await makeEnrolmentPending();
    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classBId });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/class not found/i);
  });

  test('class-academic-year mismatch returns 400', async () => {
    const { admId } = await makeEnrolmentPending();
    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classOtherYearId });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/academic year/i);
  });

  test('invalid term/year combination returns 400', async () => {
    const { admId } = await makeEnrolmentPending();
    // otherTermId belongs to otherYearId, not YEAR_ID
    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classCurrentYearId, term_id: otherTermId });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/term/i);
  });

  test('missing current academic year returns 400 (no academic_year_id provided)', async () => {
    // Create enrolment_pending admission for noYearSchool via direct insert
    const stuRow = await pool.query(
      `INSERT INTO students (school_id, first_name, last_name, student_number)
       VALUES ($1, 'C25C', 'NoYear', 'C25CNOY${RUN_ID}') RETURNING id`,
      [noYearSchoolId]
    );
    const stuId = stuRow.rows[0].id;
    createdStudentIds.push(stuId);

    const admRow = await pool.query(
      `INSERT INTO admissions (school_id, first_name, last_name, status, stage, student_id)
       VALUES ($1, 'C25C', 'NoYear', 'approved', 'enrolment_pending', $2) RETURNING id`,
      [noYearSchoolId, stuId]
    );
    createdAdmissionIds.push(admRow.rows[0].id);
    const admId = admRow.rows[0].id;

    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${noYearAdminToken}`)
      .send({ class_id: noYearClassId });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no current academic year/i);
  });

  test('already enrolled returns 409', async () => {
    const { admId } = await makeEnrolmentPending();
    // First enrolment succeeds
    await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classCurrentYearId });
    // Second enrolment attempt: stage is now 'enrolled'
    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classCurrentYearId });
    expect(res.status).toBe(409);
  });

  test('concurrent enrolment: only one succeeds, one 409', async () => {
    const { admId, studentId } = await makeEnrolmentPending();
    const [r1, r2] = await Promise.all([
      request(app).post(`/api/admissions/${admId}/enrol`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ class_id: classCurrentYearId }),
      request(app).post(`/api/admissions/${admId}/enrol`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ class_id: classCurrentYearId }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const enrCount = await pool.query(
      'SELECT id FROM enrollments WHERE student_id=$1 AND class_id=$2',
      [studentId, classCurrentYearId]
    );
    expect(enrCount.rowCount).toBe(1);
  });

  test('enrol with explicit valid academic_year_id and term_id succeeds', async () => {
    const { admId, studentId } = await makeEnrolmentPending();
    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classCurrentYearId, academic_year_id: YEAR_ID, term_id: TERM_ID });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe('enrolled');

    const enr = await pool.query(
      'SELECT term_id FROM enrollments WHERE student_id=$1 AND class_id=$2',
      [studentId, classCurrentYearId]
    );
    expect(enr.rows[0].term_id).toBe(TERM_ID);
  });

  test('wrong-school academic_year_id returns 400', async () => {
    const { admId } = await makeEnrolmentPending();
    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classCurrentYearId, academic_year_id: otherYearId });
    // otherYearId belongs to school A — passes school ownership check
    // but classCurrentYearId.academic_year_id = YEAR_ID != otherYearId
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/academic year/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 6 — Concurrent approval: only one student created
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 6 — Concurrent approval', () => {
  test('concurrent approval: only one student record created, one returns 409', async () => {
    const adm = await createAdmission();

    const [r1, r2] = await Promise.all([
      approveAdmission(adm.id, adminToken),
      approveAdmission(adm.id, adminToken),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // Verify exactly one student_id on the admission
    const check = await pool.query('SELECT student_id FROM admissions WHERE id=$1', [adm.id]);
    expect(check.rows[0].student_id).toBeTruthy();

    // Verify student record exists
    const stu = await pool.query(
      'SELECT id FROM students WHERE id=$1', [check.rows[0].student_id]
    );
    expect(stu.rowCount).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 7 — Parent Portal compatibility
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 7 — Parent Portal compatibility', () => {
  test('existing portal parent user record is unchanged after approval', async () => {
    const adm = await createAdmission({ parentUserId: activeParentUserId });
    const res = await approveAdmission(adm.id, adminToken);
    expect(res.status).toBe(200);

    // users record must be intact
    const pu = await pool.query(
      'SELECT role, is_active FROM users WHERE id=$1', [activeParentUserId]
    );
    expect(pu.rows[0].role).toBe('parent');
    expect(pu.rows[0].is_active).toBe(true);

    // Student must be linked to the portal parent via parent_student_links
    const link = await pool.query(
      `SELECT psl.id
       FROM parent_student_links psl
       JOIN parents p ON p.id = psl.parent_id
       WHERE p.user_id = $1 AND psl.student_id = $2`,
      [activeParentUserId, res.body.student_id]
    );
    expect(link.rowCount).toBe(1);
  });

  test('no new user account created for contact-only guardian during approval', async () => {
    const adm = await createAdmission();
    // Manually set parent info (no parent_user_id)
    await pool.query(
      `UPDATE admissions SET parent_name='Guardian NoPortal', parent_email='gno-${RUN_ID}@test.internal' WHERE id=$1`,
      [adm.id]
    );

    const countBefore = await pool.query(
      `SELECT COUNT(*) FROM users WHERE email='gno-${RUN_ID}@test.internal'`
    );
    const res = await approveAdmission(adm.id, adminToken);
    expect(res.status).toBe(200);

    // No new user account created
    const countAfter = await pool.query(
      `SELECT COUNT(*) FROM users WHERE email='gno-${RUN_ID}@test.internal'`
    );
    expect(countAfter.rows[0].count).toBe(countBefore.rows[0].count);

    // A contact-only parents record IS created
    const parentRec = await pool.query(
      `SELECT id FROM parents WHERE email='gno-${RUN_ID}@test.internal' AND school_id=$1`,
      [SCHOOL_ID]
    );
    expect(parentRec.rowCount).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 8 — State-aware PATCH /stage validation
//
// Enrolled admissions are terminal. The 'approved' and 'enrolment_pending' stages
// require status=approved + an existing student record — PATCH cannot manufacture
// these states without going through the approval workflow.
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 8 — State-aware PATCH /stage validation', () => {
  test('enrolled admission cannot be moved backwards — returns 409', async () => {
    const adm = await createAdmission();
    // Approve with class → stage=enrolled
    const appRes = await request(app)
      .put(`/api/admissions/${adm.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', class_id: classCurrentYearId });
    expect(appRes.status).toBe(200);
    expect(appRes.body.stage).toBe('enrolled');

    // Any PATCH now returns 409
    const res = await request(app)
      .patch(`/api/admissions/${adm.id}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'under_review' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/enrolled/i);

    // DB stage is still enrolled
    const check = await pool.query('SELECT stage FROM admissions WHERE id=$1', [adm.id]);
    expect(check.rows[0].stage).toBe('enrolled');
  });

  test('pending/submitted admission cannot be set to approved stage via PATCH — returns 409', async () => {
    const adm = await createAdmission(); // status=pending, no student
    const res = await request(app)
      .patch(`/api/admissions/${adm.id}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'approved' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/approved/i);
  });

  test('pending/submitted admission cannot be set to enrolment_pending via PATCH — returns 409', async () => {
    const adm = await createAdmission(); // status=pending, no student
    const res = await request(app)
      .patch(`/api/admissions/${adm.id}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'enrolment_pending' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/enrolment_pending/i);
  });

  test('approved admission with student can be set to approved stage via PATCH — returns 200', async () => {
    const adm = await createAdmission();
    const appRes = await approveAdmission(adm.id, adminToken); // sets status=approved, creates student
    expect(appRes.status).toBe(200);
    expect(appRes.body.stage).toBe('enrolment_pending');

    // PATCH back to approved is now allowed (status=approved, student exists)
    const res = await request(app)
      .patch(`/api/admissions/${adm.id}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'approved' });
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('approved');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 9 — POST /enrol: admission status must be 'approved'
//
// Guards against direct DB manipulation that sets stage to 'enrolment_pending'
// on a rejected or pending admission. Even with a valid stage, status must be
// 'approved' before enrolment is permitted.
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 9 — POST /enrol: status check', () => {
  test('rejected admission with manipulated stage=enrolment_pending cannot be enrolled — returns 409', async () => {
    // Create student directly
    const stuRow = await pool.query(
      `INSERT INTO students (school_id, first_name, last_name, student_number)
       VALUES ($1, 'C25C', 'RejectedStu', 'C25CREJ${RUN_ID}') RETURNING id`,
      [SCHOOL_ID]
    );
    createdStudentIds.push(stuRow.rows[0].id);
    const stuId = stuRow.rows[0].id;

    // Insert admission with status=rejected but stage manipulated to enrolment_pending
    const admRow = await pool.query(
      `INSERT INTO admissions (school_id, first_name, last_name, status, stage, student_id)
       VALUES ($1, 'C25C', 'RejectedStu', 'rejected', 'enrolment_pending', $2) RETURNING id`,
      [SCHOOL_ID, stuId]
    );
    createdAdmissionIds.push(admRow.rows[0].id);
    const admId = admRow.rows[0].id;

    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classCurrentYearId });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/status.*approved/i);

    // Admission is unchanged
    const check = await pool.query('SELECT stage FROM admissions WHERE id=$1', [admId]);
    expect(check.rows[0].stage).toBe('enrolment_pending');
    // No enrollment was created
    const enr = await pool.query('SELECT id FROM enrollments WHERE student_id=$1', [stuId]);
    expect(enr.rowCount).toBe(0);
  });

  test('pending admission with enrolment_pending stage and student cannot be enrolled — returns 409', async () => {
    const stuRow = await pool.query(
      `INSERT INTO students (school_id, first_name, last_name, student_number)
       VALUES ($1, 'C25C', 'PendingStu', 'C25CPND${RUN_ID}') RETURNING id`,
      [SCHOOL_ID]
    );
    createdStudentIds.push(stuRow.rows[0].id);
    const stuId = stuRow.rows[0].id;

    const admRow = await pool.query(
      `INSERT INTO admissions (school_id, first_name, last_name, status, stage, student_id)
       VALUES ($1, 'C25C', 'PendingStu', 'pending', 'enrolment_pending', $2) RETURNING id`,
      [SCHOOL_ID, stuId]
    );
    createdAdmissionIds.push(admRow.rows[0].id);

    const res = await request(app)
      .post(`/api/admissions/${admRow.rows[0].id}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classCurrentYearId });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/status.*approved/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 10 — POST /enrol: student tenant integrity
//
// A student record whose school_id does not match the authenticated school must
// be rejected — this guards against cross-school relationships from data
// inconsistency or manipulation.
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 10 — POST /enrol: cross-school student integrity', () => {
  test('enrol when student.school_id is a different school returns 409', async () => {
    // Create a valid enrolment_pending admission and student
    const adm = await createAdmission();
    const appRes = await approveAdmission(adm.id, adminToken);
    expect(appRes.status).toBe(200);
    const studentId = appRes.body.student_id;

    // Move the student to School B to simulate cross-school inconsistency
    await pool.query('UPDATE students SET school_id=$1 WHERE id=$2', [schoolBId, studentId]);

    const res = await request(app)
      .post(`/api/admissions/${adm.id}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classCurrentYearId });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/student.*school/i);

    // Restore school_id so cleanup works cleanly
    await pool.query('UPDATE students SET school_id=$1 WHERE id=$2', [SCHOOL_ID, studentId]);

    // Admission stage must be unchanged
    const check = await pool.query('SELECT stage FROM admissions WHERE id=$1', [adm.id]);
    expect(check.rows[0].stage).toBe('enrolment_pending');
    // No enrollment was created
    const enr = await pool.query('SELECT id FROM enrollments WHERE student_id=$1', [studentId]);
    expect(enr.rowCount).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 11 — DB state verification after rejected enrol requests
//
// After any failed POST /enrol, the admission stage must be unchanged and no
// enrollment record may have been created.
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 11 — DB state after rejected enrol requests', () => {
  test('failed enrol (wrong-school class) leaves admission stage and enrollment count unchanged', async () => {
    const { admId, studentId } = await (async () => {
      const adm = await createAdmission();
      const r = await approveAdmission(adm.id, adminToken);
      return { admId: adm.id, studentId: r.body.student_id };
    })();

    const before = await pool.query('SELECT stage FROM admissions WHERE id=$1', [admId]);
    const enrBefore = await pool.query('SELECT COUNT(*) FROM enrollments WHERE student_id=$1', [studentId]);

    const res = await request(app)
      .post(`/api/admissions/${admId}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classBId }); // wrong-school class
    expect(res.status).toBe(400);

    const after = await pool.query('SELECT stage FROM admissions WHERE id=$1', [admId]);
    const enrAfter = await pool.query('SELECT COUNT(*) FROM enrollments WHERE student_id=$1', [studentId]);

    expect(after.rows[0].stage).toBe(before.rows[0].stage);
    expect(enrAfter.rows[0].count).toBe(enrBefore.rows[0].count);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 12 — Academic-year compatibility: class with NULL academic_year_id
//
// A class with academic_year_id=NULL is intentionally not constrained to a
// specific year. POST /enrol assigns it to the resolved (or current) academic
// year without error. This documents the intended behaviour explicitly.
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 12 — Class with NULL academic_year_id uses resolved year (POST /enrol)', () => {
  test('POST /enrol with class with no academic_year_id enrols using current year', async () => {
    const adm = await createAdmission();
    const appRes = await approveAdmission(adm.id, adminToken);
    expect(appRes.status).toBe(200);
    const studentId = appRes.body.student_id;

    // classNoYearId has academic_year_id=NULL — should succeed using current year
    const res = await request(app)
      .post(`/api/admissions/${adm.id}/enrol`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ class_id: classNoYearId });
    expect(res.status).toBe(201);
    expect(res.body.stage).toBe('enrolled');

    const enr = await pool.query(
      'SELECT class_id, academic_year_id FROM enrollments WHERE student_id=$1',
      [studentId]
    );
    expect(enr.rowCount).toBe(1);
    expect(enr.rows[0].class_id).toBe(classNoYearId);
    expect(enr.rows[0].academic_year_id).toBe(YEAR_ID);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 13 — PUT /status: approved admission locked against reversal
//
// Once an admission is approved (status='approved'), changing it to rejected,
// waitlisted or pending must be refused. The student record, guardian link and
// any enrollment created at approval time must remain intact.
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 13 — PUT /status: approved admission locked against reversal', () => {
  let admId, studentId;

  beforeAll(async () => {
    // Use a portal parent so a guardian link is created on approval, giving us
    // something concrete to verify is not destroyed.
    const adm = await createAdmission({ parentUserId: activeParentUserId });
    const appRes = await approveAdmission(adm.id, adminToken);
    expect(appRes.status).toBe(200);
    admId = adm.id;
    studentId = appRes.body.student_id;
  });

  test('changing approved status to rejected returns 409', async () => {
    const res = await request(app)
      .put(`/api/admissions/${admId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'rejected' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/approved/i);
  });

  test('changing approved status to waitlisted returns 409', async () => {
    const res = await request(app)
      .put(`/api/admissions/${admId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'waitlisted' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/approved/i);
  });

  test('changing approved status to pending returns 409', async () => {
    const res = await request(app)
      .put(`/api/admissions/${admId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'pending' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/approved/i);
  });

  test('DB state is unchanged after each rejected reversal attempt', async () => {
    // Verify status/stage/student_id are intact
    const check = await pool.query(
      'SELECT status, stage, student_id FROM admissions WHERE id=$1',
      [admId]
    );
    expect(check.rows[0].status).toBe('approved');
    expect(check.rows[0].student_id).toBe(studentId);

    // Student record still exists
    const stu = await pool.query('SELECT id FROM students WHERE id=$1', [studentId]);
    expect(stu.rowCount).toBe(1);

    // Guardian link still exists
    const link = await pool.query(
      `SELECT psl.id FROM parent_student_links psl
       JOIN parents p ON p.id = psl.parent_id
       WHERE p.user_id=$1 AND psl.student_id=$2`,
      [activeParentUserId, studentId]
    );
    expect(link.rowCount).toBe(1);
  });

  test('valid approval workflows continue to work (re-approve attempt is still 409 idempotency)', async () => {
    const res = await request(app)
      .put(`/api/admissions/${admId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already been approved/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 14 — Enrolled admission is terminal for both endpoints
//
// An admission in stage='enrolled' must refuse all PUT /status and PATCH /stage
// requests. DB state must be unchanged after any such attempt.
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 14 — Enrolled admission is terminal', () => {
  let admId, studentId, enrollmentId;

  beforeAll(async () => {
    const adm = await createAdmission();
    // Approve with a class → stage transitions to 'enrolled' in one step
    const appRes = await request(app)
      .put(`/api/admissions/${adm.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', class_id: classCurrentYearId });
    expect(appRes.status).toBe(200);
    expect(appRes.body.stage).toBe('enrolled');
    admId = adm.id;
    studentId = appRes.body.student_id;
    if (appRes.body.student?.id) createdStudentIds.push(appRes.body.student.id);

    // Grab the enrollment record ID for later verification
    const enr = await pool.query(
      'SELECT id FROM enrollments WHERE student_id=$1',
      [studentId]
    );
    enrollmentId = enr.rows[0]?.id;
  });

  test('enrolled admission: PUT /status returns 409', async () => {
    const res = await request(app)
      .put(`/api/admissions/${admId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/enrolled/i);
  });

  test('enrolled admission: PUT /status with rejected returns 409', async () => {
    const res = await request(app)
      .put(`/api/admissions/${admId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'rejected' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/enrolled/i);
  });

  test('enrolled admission: PATCH /stage returns 409', async () => {
    const res = await request(app)
      .patch(`/api/admissions/${admId}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'under_review' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/enrolled/i);
  });

  test('DB state is unchanged after all rejected endpoint calls', async () => {
    const check = await pool.query(
      'SELECT status, stage FROM admissions WHERE id=$1',
      [admId]
    );
    expect(check.rows[0].status).toBe('approved');
    expect(check.rows[0].stage).toBe('enrolled');

    // Student record still exists
    const stu = await pool.query('SELECT id FROM students WHERE id=$1', [studentId]);
    expect(stu.rowCount).toBe(1);

    // Enrollment record still exists
    if (enrollmentId) {
      const enr = await pool.query('SELECT id FROM enrollments WHERE id=$1', [enrollmentId]);
      expect(enr.rowCount).toBe(1);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Block 15 — PATCH /stage locked for approved admissions
//
// When status='approved', only 'approved' and 'enrolment_pending' are valid
// target stages. Any pre-decision or rejection stage must return 409.
// ═══════════════════════════════════════════════════════════════════════════════

describe('Block 15 — PATCH /stage locked for approved admissions', () => {
  let admId;

  beforeAll(async () => {
    const adm = await createAdmission();
    const appRes = await approveAdmission(adm.id, adminToken); // sets status=approved, stage=enrolment_pending
    expect(appRes.status).toBe(200);
    admId = adm.id;
  });

  const contradictoryStages = [
    'submitted', 'under_review', 'rejected', 'waitlisted',
    'documents_required', 'assessment_scheduled', 'assessment_completed', 'decision_pending',
  ];

  for (const badStage of contradictoryStages) {
    test(`approved admission: PATCH /stage to "${badStage}" returns 409`, async () => {
      const res = await request(app)
        .patch(`/api/admissions/${admId}/stage`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ stage: badStage });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/approved/i);
    });
  }

  test('approved admission: PATCH /stage to "approved" returns 200', async () => {
    const res = await request(app)
      .patch(`/api/admissions/${admId}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'approved' });
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('approved');
  });

  test('approved admission: PATCH /stage to "enrolment_pending" returns 200', async () => {
    const res = await request(app)
      .patch(`/api/admissions/${admId}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'enrolment_pending' });
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('enrolment_pending');
  });

  test('DB stage is unchanged after rejected PATCH calls', async () => {
    const before = await pool.query(
      'SELECT status, stage FROM admissions WHERE id=$1',
      [admId]
    );

    // Attempt a contradictory stage change
    await request(app)
      .patch(`/api/admissions/${admId}/stage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ stage: 'submitted' });

    const after = await pool.query(
      'SELECT status, stage FROM admissions WHERE id=$1',
      [admId]
    );
    expect(after.rows[0].stage).toBe(before.rows[0].stage);
    expect(after.rows[0].status).toBe(before.rows[0].status);
  });
});
