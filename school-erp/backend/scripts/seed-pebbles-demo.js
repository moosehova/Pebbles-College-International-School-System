// Deterministic, idempotent demo dataset for Pebbles College International
// School only — NOT a generic multi-school seed. Safe to run repeatedly:
// it checks for its own marker student before doing anything, and every
// row it inserts uses a natural key (student_number, staff_number, email,
// or a UNIQUE DB constraint) so re-running never duplicates data.
//
// Separate from tests/globalSetup.js and the golden-path smoke test — this
// data is meant to be KEPT for presentations, not created-then-deleted.
//
// Usage: npm run seed:pebbles-demo   (from backend/)
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../src/config/database');
const { getStatutoryConfig, computePayrollItem } = require('../src/utils/payrollEngine');
const {
  mulberry32, HOUSES, GRADE_NAMES, SUBJECTS, HOME_ROOMS, SPECIAL_ROOMS, STAFF_POSITIONS,
  fullName, randomNrc, randomPhone, pick, chance, randInt,
} = require('./pebblesDemoData');

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const PRINCIPAL_USER_ID = '22222222-2222-2222-2222-222222222222'; // existing admin@pebblescollege.edu.zm
const AY2026_ID = '33333333-3333-3333-3333-333333333333'; // existing, is_current
const TERM2_2026_ID = '44444444-4444-4444-4444-444444444444'; // existing, is_current
const MARKER_STUDENT_NUMBER = 'STU-2024-D0001';

const rng = mulberry32(20260811); // fixed seed — reproducible dataset
const counts = {
  gradeLevels: 0, academicYears: 0, terms: 0, subjects: 0, staff: 0, staffUsers: 0,
  classes: 0, students: 0, enrollments: 0, guardians: 0, guardianLogins: 0, admissions: 0,
  feeStructures: 0, invoices: 0, payments: 0, assessments: 0, grades: 0,
  timetableSlots: 0, attendance: 0, payrollItems: 0,
  vehicles: 0, routes: 0, stops: 0, transportAssignments: 0,
  notices: 0, calendarEvents: 0,
  books: 0, loans: 0,
};

async function passwordHash(pw) { return bcrypt.hash(pw, 10); }

async function main() {
  const already = await pool.query('SELECT 1 FROM students WHERE student_number = $1', [MARKER_STUDENT_NUMBER]);
  if (already.rows[0]) {
    console.log('[seed] Pebbles demo dataset already present — skipping (safe re-run). Run `npm run reset:pebbles-demo` first if you want to regenerate it.');
    await printCurrentCounts();
    await pool.end();
    return;
  }

  console.log('[seed] Seeding Pebbles College demo dataset...');

  const gradeLevelIds = await seedGradeLevels();
  const { years, terms } = await seedAcademicStructure();
  const subjectIds = await seedSubjects();
  const { teachers, allStaff } = await seedStaff(subjectIds);
  const demoUserIds = await seedDemoPersonaUsers();
  const classesByYear = await seedClasses(years, gradeLevelIds, teachers);
  const students = await seedStudentsAndEnrollments(years, terms, gradeLevelIds, classesByYear);
  const guardianCount = await seedGuardiansAndLinks(students);
  await linkPortalPersonas();
  await seedAdmissions(students, gradeLevelIds);
  const feeByGrade = await seedFeeStructures(gradeLevelIds, terms[2026][1]);
  await seedFeesAndPayments(students, terms[2026][1], feeByGrade);
  const timetable = await seedTimetable(classesByYear[2026], subjectIds, teachers);
  await seedAssessmentsAndGrades(classesByYear[2026], timetable, terms[2026][1], students);
  await seedAttendance(students, classesByYear[2026], terms[2026][1]);
  await seedPayroll(allStaff);
  await seedLeave(allStaff);
  await seedStaffAttendance(allStaff);
  await seedLibrary(students);
  await seedTransport(students);
  await seedNoticesAndEvents();

  console.log('\n[seed] Done. Row counts created this run:');
  console.log(counts);
  console.log(`\n[seed] Guardians with portal logins: ${guardianCount}`);
  console.log('[seed] Demo persona accounts ready: super_admin, principal, registrar, teacher, finance, parent, student, driver, librarian.');
  await pool.end();
}

async function printCurrentCounts() {
  const q = async (sql) => (await pool.query(sql)).rows[0].count;
  console.log({
    students: await q(`SELECT COUNT(*) FROM students WHERE school_id='${SCHOOL_ID}'`),
    staff: await q(`SELECT COUNT(*) FROM staff WHERE school_id='${SCHOOL_ID}'`),
    classes: await q(`SELECT COUNT(*) FROM classes WHERE school_id='${SCHOOL_ID}'`),
    admissions: await q(`SELECT COUNT(*) FROM admissions WHERE school_id='${SCHOOL_ID}'`),
    invoices: await q(`SELECT COUNT(*) FROM fee_invoices fi JOIN students s ON s.id=fi.student_id WHERE s.school_id='${SCHOOL_ID}'`),
    attendance: await q(`SELECT COUNT(*) FROM attendance_records ar JOIN students s ON s.id=ar.student_id WHERE s.school_id='${SCHOOL_ID}'`),
  });
}

// ── PHASE 1: Grade levels ────────────────────────────
async function seedGradeLevels() {
  const ids = {};
  for (let i = 0; i < GRADE_NAMES.length; i++) {
    const name = GRADE_NAMES[i];
    const existing = await pool.query('SELECT id FROM grade_levels WHERE school_id=$1 AND name=$2', [SCHOOL_ID, name]);
    if (existing.rows[0]) { ids[i] = existing.rows[0].id; continue; }
    const r = await pool.query('INSERT INTO grade_levels (school_id, name, sort_order) VALUES ($1,$2,$3) RETURNING id', [SCHOOL_ID, name, i]);
    ids[i] = r.rows[0].id;
    counts.gradeLevels++;
  }
  console.log(`[seed] Grade levels ready (${GRADE_NAMES.length}), ${counts.gradeLevels} newly created`);
  return ids; // keyed by 0-based grade index
}

// ── PHASE 2: Academic years + terms ──────────────────
async function seedAcademicStructure() {
  const years = { 2026: AY2026_ID };
  const yearDefs = [
    { year: 2024, start: '2024-01-15', end: '2024-11-29' },
    { year: 2025, start: '2025-01-13', end: '2025-11-28' },
  ];
  for (const y of yearDefs) {
    const existing = await pool.query('SELECT id FROM academic_years WHERE school_id=$1 AND name=$2', [SCHOOL_ID, String(y.year)]);
    if (existing.rows[0]) { years[y.year] = existing.rows[0].id; continue; }
    const r = await pool.query(
      'INSERT INTO academic_years (school_id, name, start_date, end_date, is_current) VALUES ($1,$2,$3,$4,false) RETURNING id',
      [SCHOOL_ID, String(y.year), y.start, y.end]
    );
    years[y.year] = r.rows[0].id;
    counts.academicYears++;
  }

  // terms[year][termNumber] = term_id
  const terms = { 2024: {}, 2025: {}, 2026: {} };
  const termDefs = {
    2024: [
      [1, '2024-01-15', '2024-04-19'], [2, '2024-05-06', '2024-08-09'], [3, '2024-09-02', '2024-11-29'],
    ],
    2025: [
      [1, '2025-01-13', '2025-04-17'], [2, '2025-05-05', '2025-08-08'], [3, '2025-09-01', '2025-11-28'],
    ],
    2026: [
      [1, '2026-01-13', '2026-05-01'], [3, '2026-08-11', '2026-11-28'],
    ],
  };
  for (const [year, defs] of Object.entries(termDefs)) {
    for (const [num, start, end] of defs) {
      const name = `Term ${num}`;
      const existing = await pool.query('SELECT id FROM terms WHERE academic_year_id=$1 AND name=$2', [years[year], name]);
      if (existing.rows[0]) { terms[year][num] = existing.rows[0].id; continue; }
      const r = await pool.query(
        'INSERT INTO terms (academic_year_id, name, start_date, end_date, is_current) VALUES ($1,$2,$3,$4,false) RETURNING id',
        [years[year], name, start, end]
      );
      terms[year][num] = r.rows[0].id;
      counts.terms++;
    }
  }
  terms[2026][2] = TERM2_2026_ID; // existing, current

  console.log(`[seed] Academic years + terms ready, ${counts.academicYears} years / ${counts.terms} terms newly created`);
  return { years, terms };
}

// ── PHASE 3: Subjects ─────────────────────────────────
async function seedSubjects() {
  const ids = {};
  for (const s of SUBJECTS) {
    const existing = await pool.query('SELECT id FROM subjects WHERE school_id=$1 AND code=$2', [SCHOOL_ID, s.code]);
    if (existing.rows[0]) { ids[s.code] = existing.rows[0].id; continue; }
    const r = await pool.query('INSERT INTO subjects (school_id, name, code, department) VALUES ($1,$2,$3,$4) RETURNING id', [SCHOOL_ID, s.name, s.code, s.department]);
    ids[s.code] = r.rows[0].id;
    counts.subjects++;
  }
  console.log(`[seed] Subjects ready (${SUBJECTS.length}), ${counts.subjects} newly created`);
  return ids;
}

// ── PHASE 4: Staff (teachers + support), each teacher gets 1-2 subjects ──
async function seedStaff(subjectIds) {
  const sharedHash = await passwordHash('Teacher@1234');
  const teachers = []; // { staffId, userId, subjectCodes: [] }
  const allStaff = [];
  const subjectCodes = SUBJECTS.map(s => s.code);

  // Deputy Head Teacher — staff record only, no separate login (Principal covers admin access)
  {
    const { first, last } = fullName(rng, 'female');
    const staffNumber = 'STF-D0000';
    const id = await findOrCreateStaff(staffNumber, {
      first_name: first, last_name: last, gender: 'female', position: 'Deputy Head Teacher', department: 'Administration',
      employment_type: 'permanent', basic_salary: 14500,
    });
    allStaff.push(id);
  }

  const TEACHER_COUNT = 22;
  for (let i = 1; i <= TEACHER_COUNT; i++) {
    const gender = chance(rng, 0.55) ? 'female' : 'male';
    const { first, last } = fullName(rng, gender);
    const staffNumber = `STF-D${String(i).padStart(4, '0')}`;
    const mySubjects = [subjectCodes[(i - 1) % subjectCodes.length]];
    if (chance(rng, 0.4)) mySubjects.push(subjectCodes[(i + 3) % subjectCodes.length]);

    const isFeaturedDemo = i === 1; // the "Teacher" quick-login persona
    const email = isFeaturedDemo ? 'teacher@pebblescollege.edu.zm' : `${first.toLowerCase()}.${last.toLowerCase()}${i}@pebblescollege.edu.zm`;

    const staffId = await findOrCreateStaff(staffNumber, {
      first_name: first, last_name: last, gender, position: chance(rng, 0.15) ? 'HOD' : 'Subject Teacher', department: SUBJECTS.find(s => s.code === mySubjects[0]).department,
      employment_type: chance(rng, 0.85) ? 'permanent' : 'contract', basic_salary: randInt(rng, 7500, 12500),
    });
    let userId = await findOrCreateUser(email, sharedHash, 'teacher');
    await pool.query('UPDATE staff SET user_id=$1 WHERE id=$2 AND user_id IS NULL', [userId, staffId]);

    teachers.push({ staffId, userId, subjectCodes: mySubjects, first, last });
    allStaff.push(staffId);
  }

  // Finance Officer (portal login, admin role — needs fee/payroll access)
  {
    const { first, last } = fullName(rng, 'male');
    const staffId = await findOrCreateStaff('STF-D0100', {
      first_name: first, last_name: last, gender: 'male', position: 'Finance Officer', department: 'Finance',
      employment_type: 'permanent', basic_salary: 11000,
    });
    const userId = await findOrCreateUser('finance@pebblescollege.edu.zm', await passwordHash('Finance@1234'), 'admin');
    await pool.query('UPDATE staff SET user_id=$1 WHERE id=$2 AND user_id IS NULL', [userId, staffId]);
    allStaff.push(staffId);
  }
  // Accounts clerk (no login)
  {
    const { first, last } = fullName(rng, 'female');
    const staffId = await findOrCreateStaff('STF-D0101', {
      first_name: first, last_name: last, gender: 'female', position: 'Accounts Clerk', department: 'Finance',
      employment_type: 'permanent', basic_salary: 6200,
    });
    allStaff.push(staffId);
  }
  // Registrar. This used to only ATTACH to a pre-existing reception@ login and
  // silently skip if it was absent — fine locally, but on a fresh deploy the
  // account never got created, so the Registrar demo button 404'd. Every demo
  // persona is now created by this script rather than assumed.
  {
    const { first, last } = fullName(rng, 'female');
    const staffId = await findOrCreateStaff('STF-D0102', {
      first_name: first, last_name: last, gender: 'female', position: 'Registrar', department: 'Admissions',
      employment_type: 'permanent', basic_salary: 7800,
    });
    const userId = await findOrCreateUser('reception@pebblescollege.edu.zm', await passwordHash('Reception@1234'), 'receptionist');
    await pool.query('UPDATE staff SET user_id=$1 WHERE id=$2 AND user_id IS NULL', [userId, staffId]);
    allStaff.push(staffId);
  }
  // Librarian (portal login — Library module)
  {
    const { first, last } = fullName(rng, 'female');
    const staffId = await findOrCreateStaff('STF-D0103', {
      first_name: first, last_name: last, gender: 'female', position: 'Librarian', department: 'Library',
      employment_type: 'permanent', basic_salary: 6800,
    });
    const userId = await findOrCreateUser('librarian@pebblescollege.edu.zm', await passwordHash('Librarian@1234'), 'librarian');
    await pool.query('UPDATE staff SET user_id=$1 WHERE id=$2 AND user_id IS NULL', [userId, staffId]);
    allStaff.push(staffId);
  }
  // Support staff — no logins
  const supportRoles = [
    { position: 'Groundskeeper', department: 'Facilities' },
    { position: 'Security Officer', department: 'Facilities' },
    { position: 'Security Officer', department: 'Facilities' },
    { position: 'Cleaner', department: 'Facilities' },
  ];
  for (let i = 0; i < supportRoles.length; i++) {
    const gender = chance(rng, 0.3) ? 'female' : 'male';
    const { first, last } = fullName(rng, gender);
    const staffId = await findOrCreateStaff(`STF-D02${i}0`, {
      first_name: first, last_name: last, gender, position: supportRoles[i].position, department: supportRoles[i].department,
      employment_type: 'permanent', basic_salary: randInt(rng, 3200, 4500),
    });
    allStaff.push(staffId);
  }

  console.log(`[seed] Staff ready, ${counts.staff} newly created (${teachers.length} teachers with subject assignments)`);
  return { teachers, allStaff };
}

async function findOrCreateStaff(staffNumber, fields) {
  const existing = await pool.query('SELECT id FROM staff WHERE staff_number=$1', [staffNumber]);
  if (existing.rows[0]) return existing.rows[0].id;
  const phone = randomPhone(rng);
  const photo_url = `https://i.pravatar.cc/80?u=${staffNumber}`;
  const r = await pool.query(`
    INSERT INTO staff (school_id, staff_number, first_name, last_name, gender, position, department, employment_date, employment_type, basic_salary, nrc_number, phone, photo_url, is_active)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true) RETURNING id
  `, [SCHOOL_ID, staffNumber, fields.first_name, fields.last_name, fields.gender, fields.position, fields.department,
      `${2020 + randInt(rng, 0, 5)}-0${randInt(rng, 1, 8)}-1${randInt(rng, 0, 9)}`, fields.employment_type, fields.basic_salary, randomNrc(rng), phone, photo_url]);
  counts.staff++;
  return r.rows[0].id;
}

async function findOrCreateUser(email, passwordHashVal, role) {
  const existing = await pool.query('SELECT id FROM users WHERE email=$1', [email]);
  if (existing.rows[0]) return existing.rows[0].id;
  const r = await pool.query('INSERT INTO users (school_id, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id', [SCHOOL_ID, email, passwordHashVal, role]);
  counts.staffUsers++;
  return r.rows[0].id;
}

// ── PHASE 5: New named demo personas (super admin) ───
async function seedDemoPersonaUsers() {
  await findOrCreateUser('superadmin@pebblescollege.edu.zm', await passwordHash('SuperAdmin@1234'), 'super_admin');
  // Driver login for the transport manifest. No staff record on purpose —
  // drivers are managed through the transport module, not HR payroll.
  await findOrCreateUser('peter.driver@pebblescollege.edu.zm', await passwordHash('Driver@1234'), 'driver');
  console.log('[seed] Demo persona users ready (super admin, driver)');
  return {};
}

// ── PHASE 5b: Student & parent portal personas ────────
// Runs after students and guardians exist, because these two logins are only
// useful when attached to a real student record — an unlinked student login
// lands on an empty portal. Kept idempotent like everything else here.
async function linkPortalPersonas() {
  const student = (await pool.query(
    `SELECT id, first_name, last_name FROM students
     WHERE school_id=$1 AND student_number LIKE 'STU-2026-D%' AND user_id IS NULL
     ORDER BY student_number LIMIT 1`, [SCHOOL_ID])).rows[0];
  if (student) {
    const userId = await findOrCreateUser('chipo@pebblescollege.edu.zm', await passwordHash('Student@1234'), 'student');
    await pool.query('UPDATE students SET user_id=$1 WHERE id=$2 AND user_id IS NULL', [userId, student.id]);
    console.log(`[seed] Student portal persona linked to ${student.first_name} ${student.last_name}`);
  }

  const parent = (await pool.query(
    `SELECT p.id, p.first_name, p.last_name FROM parents p
     WHERE p.school_id=$1 AND p.user_id IS NOT NULL
     ORDER BY p.created_at LIMIT 1`, [SCHOOL_ID])).rows[0];
  if (parent) {
    const userId = await findOrCreateUser('parent@pebblescollege.edu.zm', await passwordHash('Parent@1234'), 'parent');
    // Point the demo parent login at a guardian who already has children linked,
    // so the portal shows real students instead of an empty list.
    await pool.query('UPDATE parents SET user_id=$1 WHERE id=$2', [userId, parent.id]);
    console.log(`[seed] Parent portal persona linked to ${parent.first_name} ${parent.last_name}`);
  }
}

// ── PHASE 6: Classes per year ─────────────────────────
async function seedClasses(years, gradeLevelIds, teachers) {
  const classesByYear = { 2024: {}, 2025: {}, 2026: {} };
  for (const year of [2024, 2025, 2026]) {
    for (let g = 0; g < GRADE_NAMES.length; g++) {
      const name = `${g + 1}A`;
      const existing = await pool.query(
        'SELECT id FROM classes WHERE school_id=$1 AND academic_year_id=$2 AND grade_level_id=$3 AND name=$4',
        [SCHOOL_ID, years[year], gradeLevelIds[g], name]
      );
      let classId;
      if (existing.rows[0]) {
        classId = existing.rows[0].id;
      } else {
        const formTeacher = year === 2026 ? pick(rng, teachers) : null;
        const r = await pool.query(
          'INSERT INTO classes (school_id, grade_level_id, name, academic_year_id, capacity, form_teacher_id) VALUES ($1,$2,$3,$4,40,$5) RETURNING id',
          [SCHOOL_ID, gradeLevelIds[g], name, years[year], formTeacher ? formTeacher.staffId : null]
        );
        classId = r.rows[0].id;
        counts.classes++;
      }
      classesByYear[year][g] = classId;
    }
  }
  console.log(`[seed] Classes ready (${GRADE_NAMES.length} grades x 3 years), ${counts.classes} newly created`);
  return classesByYear;
}

// ── PHASE 7: Students + multi-year enrollment/progression ──
async function seedStudentsAndEnrollments(years, terms, gradeLevelIds, classesByYear) {
  const students = []; // { id, cohortStartYear, house, finalGrade, status }
  let seq2024 = 0, seq2025 = 0, seq2026 = 0;

  async function makeStudent(cohortYear, startGradeIdx, exitFate) {
    const gender = chance(rng, 0.5) ? 'male' : 'female';
    const { first, last } = fullName(rng, gender);
    let studentNumber, seqNum;
    if (cohortYear === 2024) { seq2024++; seqNum = seq2024; studentNumber = `STU-2024-D${String(seqNum).padStart(4, '0')}`; }
    else if (cohortYear === 2025) { seq2025++; seqNum = seq2025; studentNumber = `STU-2025-D${String(seqNum).padStart(4, '0')}`; }
    else { seq2026++; seqNum = seq2026; studentNumber = `STU-2026-D${String(seqNum).padStart(4, '0')}`; }

    const ageAtCohortStart = 4 + startGradeIdx; // ELC=4, Year 1=5, ..., Year 7=11
    const birthYear = cohortYear - ageAtCohortStart;
    const dob = `${birthYear}-${String(randInt(rng, 1, 12)).padStart(2, '0')}-${String(randInt(rng, 1, 27)).padStart(2, '0')}`;
    const house = pick(rng, HOUSES);
    const admissionDate = `${cohortYear}-${String(randInt(rng, 1, 12)).padStart(2, '0')}-${String(randInt(rng, 1, 27)).padStart(2, '0')}`;

    const existing = await pool.query('SELECT id FROM students WHERE student_number=$1', [studentNumber]);
    let studentId;
    if (existing.rows[0]) {
      studentId = existing.rows[0].id;
    } else {
      const r = await pool.query(`
        INSERT INTO students (school_id, student_number, first_name, last_name, gender, date_of_birth, admission_date, is_active, house)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id
      `, [SCHOOL_ID, studentNumber, first, last, gender, dob, admissionDate, exitFate === 'active', house]);
      studentId = r.rows[0].id;
      counts.students++;
    }

    // Build the year-by-year progression this student actually experiences
    let gradeIdx = startGradeIdx;
    const yearsAttended = [];
    for (const y of [2024, 2025, 2026]) {
      if (y < cohortYear) continue;
      if (gradeIdx > 7) break; // beyond Year 7 — left the school
      const isLastYear = (y === 2026 && exitFate === 'active') ? false
        : (exitFate !== 'active' && y === exitFate.leaveYear);
      yearsAttended.push({ year: y, gradeIdx, status: isLastYear ? exitFate.status : (y === 2026 ? 'active' : 'completed') });
      if (isLastYear) break;
      gradeIdx++;
    }

    for (const ya of yearsAttended) {
      const classId = classesByYear[ya.year][Math.min(ya.gradeIdx, 7)];
      if (!classId) continue;
      const termId = ya.year === 2026 ? terms[2026][2] : terms[ya.year][1];
      const ayId = years[ya.year];
      await pool.query(`
        INSERT INTO enrollments (student_id, class_id, academic_year_id, term_id, status)
        VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (student_id, class_id, academic_year_id) DO NOTHING
      `, [studentId, classId, ayId, termId, ya.status]);
      counts.enrollments++;
    }

    const lastEntry = yearsAttended[yearsAttended.length - 1];
    const stillActive2026 = lastEntry && lastEntry.year === 2026 && lastEntry.status === 'active';
    if (!stillActive2026) {
      await pool.query('UPDATE students SET is_active=false, archived_at=NOW() WHERE id=$1 AND is_active=true', [studentId]);
    }

    students.push({ id: studentId, studentNumber, first, last, gender, cohortYear, house, active2026: stillActive2026, currentGradeIdx: lastEntry ? Math.min(lastEntry.gradeIdx, 7) : startGradeIdx });
  }

  // Cohort A: started 2024 (~90). Students spanning all 8 levels (ELC–Year 7).
  // Some start at Year 6/7 so they naturally complete before 2026.
  for (let i = 0; i < 90; i++) {
    const startGrade = randInt(rng, 0, 7);
    const leaves = chance(rng, 0.12);
    const exitFate = leaves
      ? { leaveYear: pick(rng, [2024, 2025]), status: pick(rng, ['withdrawn', 'transferred']) }
      : 'active';
    await makeStudent(2024, startGrade, exitFate);
  }
  // Cohort B: joined 2025 (~65)
  for (let i = 0; i < 65; i++) {
    const startGrade = randInt(rng, 0, 6);
    const leaves = chance(rng, 0.10);
    const exitFate = leaves ? { leaveYear: 2025, status: pick(rng, ['withdrawn', 'transferred']) } : 'active';
    await makeStudent(2025, startGrade, exitFate);
  }
  // Cohort C: joined 2026 (~65), fresh admissions this year
  for (let i = 0; i < 65; i++) {
    const startGrade = randInt(rng, 0, 7);
    await makeStudent(2026, startGrade, 'active');
  }

  const graduated = 90 + 65 + 65 - students.filter(s => s.active2026).length;
  console.log(`[seed] Students ready: ${counts.students} newly created, ${students.filter(s => s.active2026).length} active in 2026, ${counts.enrollments} enrollment records`);
  return students;
}

// ── PHASE 8: Guardians + parent-student links ─────────
async function seedGuardiansAndLinks(students) {
  const sharedHash = await passwordHash('Parent@1234');
  let loginCount = 0;
  let familyPool = []; // occasionally reuse a guardian for siblings

  for (let i = 0; i < students.length; i++) {
    const s = students[i];
    let parentId;
    const reuseSibling = familyPool.length > 0 && chance(rng, 0.18);
    if (reuseSibling) {
      parentId = pick(rng, familyPool);
    } else {
      const gender = chance(rng, 0.5) ? 'male' : 'female';
      const { first, last } = fullName(rng, gender);
      const email = `${first.toLowerCase()}.${last.toLowerCase()}.${s.studentNumber.slice(-4)}@pebblesparents.zm`;
      const givePortalLogin = loginCount < 55 && chance(rng, 0.3);

      let userId = null;
      if (givePortalLogin) {
        userId = await findOrCreateUser(email, sharedHash, 'parent');
        loginCount++;
      }
      const existing = await pool.query('SELECT id FROM parents WHERE school_id=$1 AND email=$2', [SCHOOL_ID, email]);
      if (existing.rows[0]) {
        parentId = existing.rows[0].id;
      } else {
        const r = await pool.query(`
          INSERT INTO parents (user_id, school_id, first_name, last_name, phone, email, relationship)
          VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id
        `, [userId, SCHOOL_ID, first, last, randomPhone(rng), email, pick(rng, ['mother', 'father', 'guardian'])]);
        parentId = r.rows[0].id;
        counts.guardians++;
      }
      familyPool.push(parentId);
      if (familyPool.length > 8) familyPool.shift();
    }

    await pool.query(`
      INSERT INTO parent_student_links (parent_id, student_id, relationship, is_primary)
      VALUES ($1,$2,$3,true) ON CONFLICT (parent_id, student_id) DO NOTHING
    `, [parentId, s.id, pick(rng, ['mother', 'father', 'guardian'])]);
  }
  counts.guardianLogins = loginCount;
  console.log(`[seed] Guardians ready, ${counts.guardians} newly created (${loginCount} with portal logins)`);
  return loginCount;
}

// ── PHASE 9: Admissions ───────────────────────────────
async function seedAdmissions(students, gradeLevelIds) {
  // Historical admissions tied to real students who were actually admitted
  for (const s of students) {
    const existing = await pool.query('SELECT 1 FROM admissions WHERE student_id=$1', [s.id]);
    if (existing.rows[0]) continue;
    const gradeApplied = GRADE_NAMES[Math.min(s.currentGradeIdx, 11)];
    await pool.query(`
      INSERT INTO admissions (school_id, first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school, documents_complete, status, applied_at, reviewed_by, reviewed_at, student_id)
      VALUES ($1,$2,$3,(SELECT date_of_birth FROM students WHERE id=$4),$5,$6,$7,$8,$9,$10,true,'approved',$11::timestamp,$12,$11::timestamp,$4)
    `, [SCHOOL_ID, s.first, s.last, s.id, s.gender, gradeApplied, `${s.last} Family`, randomPhone(rng), null, chance(rng, 0.4) ? 'Previously home-schooled' : null,
        `${s.cohortYear}-0${randInt(rng, 1, 9)}-1${randInt(rng, 0, 9)} 09:00:00`, PRINCIPAL_USER_ID]);
    counts.admissions++;
  }

  // Extra "in-flight" applications with no resulting student — makes the
  // Admissions dashboard look active with recent, unresolved cases.
  const statuses = ['pending', 'pending', 'approved', 'rejected', 'waitlisted'];
  for (let i = 0; i < 22; i++) {
    const gender = chance(rng, 0.5) ? 'male' : 'female';
    const { first, last } = fullName(rng, gender);
    const status = pick(rng, statuses);
    const daysAgo = randInt(rng, 1, 75);
    await pool.query(`
      INSERT INTO admissions (school_id, first_name, last_name, date_of_birth, gender, grade_applied, parent_name, parent_phone, parent_email, previous_school, documents_complete, status, applied_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, NOW() - ($13::text || ' days')::interval)
    `, [SCHOOL_ID, first, last, `${2026 - randInt(rng, 5, 13)}-0${randInt(rng, 1, 9)}-1${randInt(rng, 0, 9)}`, gender,
        pick(rng, GRADE_NAMES), `${last} Family`, randomPhone(rng), `${first.toLowerCase()}.${last.toLowerCase()}@gmail.com`,
        chance(rng, 0.3) ? pick(rng, ['Lusaka Primary School', 'St. Mary\'s Academy', 'Kabulonga Girls', 'Rhodes Park School']) : null,
        chance(rng, 0.7), status, daysAgo]);
    counts.admissions++;
  }
  console.log(`[seed] Admissions ready, ${counts.admissions} newly created`);
}

// ── PHASE 10: Fee structures ───────────────────────────
async function seedFeeStructures(gradeLevelIds, term2026Id) {
  const feeByGrade = {};
  for (let g = 0; g < GRADE_NAMES.length; g++) {
    const amount = 2400 + g * 130; // scales gently from lower to upper grades
    const existing = await pool.query(
      "SELECT id, amount FROM fee_structures WHERE school_id=$1 AND grade_level_id=$2 AND term_id=$3 AND fee_type='Tuition Fee'",
      [SCHOOL_ID, gradeLevelIds[g], term2026Id]
    );
    if (existing.rows[0]) { feeByGrade[g] = parseFloat(existing.rows[0].amount); continue; }
    await pool.query(`
      INSERT INTO fee_structures (school_id, grade_level_id, term_id, fee_type, amount, is_mandatory)
      VALUES ($1,$2,$3,'Tuition Fee',$4,true)
    `, [SCHOOL_ID, gradeLevelIds[g], term2026Id, amount]);
    feeByGrade[g] = amount;
    counts.feeStructures++;
  }
  console.log(`[seed] Fee structures ready, ${counts.feeStructures} newly created`);
  return feeByGrade;
}

// ── PHASE 11: Invoices + payments (reconciling) ────────
async function seedFeesAndPayments(students, term2026Id, feeByGrade) {
  const methods = ['Cash', 'Bank Transfer', 'MTN Mobile Money', 'Airtel Money'];
  let seq = 0;
  for (const s of students) {
    if (!s.active2026) continue;
    const existingInv = await pool.query("SELECT id FROM fee_invoices WHERE student_id=$1 AND term_id=$2 AND fee_type='Tuition Fee'", [s.id, term2026Id]);
    if (existingInv.rows[0]) continue;

    let amountDue = feeByGrade[s.currentGradeIdx];
    const hasScholarship = chance(rng, 0.1);
    if (hasScholarship) amountDue = Math.max(500, amountDue - randInt(rng, 500, 1500));

    const invRes = await pool.query(`
      INSERT INTO fee_invoices (student_id, term_id, fee_type, amount_due, amount_paid, due_date, status)
      VALUES ($1,$2,'Tuition Fee',$3,0,'2026-06-15','unpaid') RETURNING id
    `, [s.id, term2026Id, amountDue]);
    const invoiceId = invRes.rows[0].id;
    counts.invoices++;

    const outcome = rng();
    let amountPaid = 0;
    if (outcome < 0.55) amountPaid = amountDue; // paid in full
    else if (outcome < 0.80) amountPaid = Math.round(amountDue * (0.3 + rng() * 0.5) * 100) / 100; // partial
    // else: unpaid, amountPaid stays 0

    if (amountPaid > 0) {
      seq++;
      const status = amountPaid >= amountDue ? 'paid' : 'partial';
      await pool.query(`
        INSERT INTO fee_payments (invoice_id, student_id, amount, payment_method, reference_number, received_by, payment_date)
        VALUES ($1,$2,$3,$4,$5,$6, NOW() - ($7::text || ' days')::interval)
      `, [invoiceId, s.id, amountPaid, pick(rng, methods), `PBL-2026-${String(seq).padStart(4, '0')}`, PRINCIPAL_USER_ID, randInt(rng, 1, 60)]);
      await pool.query('UPDATE fee_invoices SET amount_paid=$1, status=$2 WHERE id=$3', [amountPaid, status, invoiceId]);
      counts.payments++;
    }
  }
  console.log(`[seed] Invoices/payments ready: ${counts.invoices} invoices, ${counts.payments} payments (all reconciled: paid <= due)`);
}

// ── PHASE 12: Timetable (2026, conflict-free) ──────────
const PERIODS = [
  ['07:30', '08:10'], ['08:10', '08:50'], ['08:50', '09:30'], ['09:50', '10:30'], ['10:30', '11:10'], ['11:10', '11:50'],
];

async function seedTimetable(classes2026, subjectIds, teachers) {
  const teacherBusy = {}; // `${day}-${period}-${teacherId}` -> true
  const sharedRoomBusy = {}; // `${day}-${period}-${room}` -> true, for the 4 shared special rooms only
  const timetable = {}; // classId -> [{subjectCode, staffId}]

  const alreadySeeded = await pool.query(`
    SELECT COUNT(*) FROM timetable_slots ts JOIN classes c ON c.id = ts.class_id WHERE c.academic_year_id = $1
  `, [AY2026_ID]);
  if (parseInt(alreadySeeded.rows[0].count) > 50) {
    console.log('[seed] Timetable already substantially seeded for 2026 — skipping to avoid clutter');
    return timetable;
  }

  // subjectCode -> [teacher, ...] who can teach it
  const teachersBySubject = {};
  for (const t of teachers) {
    for (const code of t.subjectCodes) {
      (teachersBySubject[code] = teachersBySubject[code] || []).push(t);
    }
  }
  const subjectCodesWithTeachers = Object.keys(teachersBySubject);

  // Each class gets its own fixed home room — guarantees zero room clashes
  // by construction, so all effort goes into the (real) teacher-clash check.
  for (const [gradeIdx, classId] of Object.entries(classes2026)) {
    timetable[classId] = [];
    const homeRoom = HOME_ROOMS[gradeIdx % HOME_ROOMS.length];

    for (let day = 1; day <= 5; day++) {
      // Shuffle subject order per day so a class isn't taught the same
      // subject in the same slot every day.
      const daySubjects = [...subjectCodesWithTeachers].sort(() => rng() - 0.5);

      for (let p = 0; p < PERIODS.length; p++) {
        // Try the shuffled subject starting at this period's slot; if every
        // teacher for that subject is already booked this exact day+period,
        // move to the next subject rather than force a double-booking.
        // Genuinely skip the period (leave it free) if nothing is available.
        let subjectCode = null, teacher = null;
        for (let attempt = 0; attempt < daySubjects.length; attempt++) {
          const candidateSubject = daySubjects[(p + attempt) % daySubjects.length];
          const free = teachersBySubject[candidateSubject].find(t => !teacherBusy[`${day}-${p}-${t.staffId}`]);
          if (free) { subjectCode = candidateSubject; teacher = free; break; }
        }
        if (!teacher) continue; // no free teacher for any subject this slot — leave it as a free period
        teacherBusy[`${day}-${p}-${teacher.staffId}`] = true;

        let room = subjectCode === 'PE' ? SPECIAL_ROOMS.PE : subjectCode === 'ICT' ? SPECIAL_ROOMS.ICT
          : (subjectCode === 'BIO' || subjectCode === 'CHEM' || subjectCode === 'PHY' || subjectCode === 'SCI') ? SPECIAL_ROOMS.SCIENCE
          : subjectCode === 'ART' ? SPECIAL_ROOMS.ART : homeRoom;
        if (room !== homeRoom) {
          const sharedKey = `${day}-${p}-${room}`;
          if (sharedRoomBusy[sharedKey]) room = homeRoom; // specialty room taken this period — fall back to the class's own room
          else sharedRoomBusy[sharedKey] = true;
        }

        await pool.query(`
          INSERT INTO timetable_slots (class_id, subject_id, staff_id, day_of_week, start_time, end_time, room, term_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        `, [classId, subjectIds[subjectCode], teacher.staffId, day, PERIODS[p][0], PERIODS[p][1], room, TERM2_2026_ID]);
        counts.timetableSlots++;
        timetable[classId].push({ subjectCode, staffId: teacher.staffId });
      }
    }
  }
  console.log(`[seed] Timetable ready, ${counts.timetableSlots} slots created across ${Object.keys(classes2026).length} classes, conflict-free`);
  return timetable;
}

// ── PHASE 13: Assessments + grades (2026 Term 2) ───────
async function seedAssessmentsAndGrades(classes2026, timetable, term2026Id, students) {
  const studentsByClass = {};
  for (const s of students) {
    if (!s.active2026) continue;
    const classId = classes2026[s.currentGradeIdx];
    if (!classId) continue;
    (studentsByClass[classId] = studentsByClass[classId] || []).push(s);
  }

  for (const [classId, slots] of Object.entries(timetable)) {
    if (!slots.length) continue;
    const uniquePairs = [...new Map(slots.map(s => [`${s.subjectCode}-${s.staffId}`, s])).values()].slice(0, 4);
    for (const pair of uniquePairs) {
      const subjectRes = await pool.query('SELECT id FROM subjects WHERE code=$1 AND school_id=$2', [pair.subjectCode, SCHOOL_ID]);
      const subjectId = subjectRes.rows[0]?.id;
      if (!subjectId) continue;

      for (const [title, type, weight, dayOffset] of [['Continuous Assessment Test', 'test', 40, 14], ['Term Exam', 'exam', 60, 45]]) {
        const existing = await pool.query('SELECT id FROM assessments WHERE class_id=$1 AND subject_id=$2 AND staff_id=$3 AND title=$4', [classId, subjectId, pair.staffId, title]);
        let assessmentId;
        if (existing.rows[0]) { assessmentId = existing.rows[0].id; }
        else {
          const r = await pool.query(`
            INSERT INTO assessments (class_id, subject_id, staff_id, term_id, title, type, max_score, weight, date)
            VALUES ($1,$2,$3,$4,$5,$6,100,$7,'2026-05-05'::date + ($8::text || ' days')::interval) RETURNING id
          `, [classId, subjectId, pair.staffId, term2026Id, title, type, weight, dayOffset]);
          assessmentId = r.rows[0].id;
          counts.assessments++;
        }

        const classStudents = studentsByClass[classId] || [];
        for (const s of classStudents) {
          const base = 55 + rng() * 30 + (rng() - 0.5) * 20; // realistic spread, roughly 35-95
          const score = Math.max(20, Math.min(100, Math.round(base)));
          await pool.query(`
            INSERT INTO grades (assessment_id, student_id, score, graded_by)
            VALUES ($1,$2,$3,$4) ON CONFLICT (assessment_id, student_id) DO NOTHING
          `, [assessmentId, s.id, score, PRINCIPAL_USER_ID]);
          counts.grades++;
        }
      }
    }
  }
  console.log(`[seed] Assessments ready: ${counts.assessments} assessments, ${counts.grades} grade entries`);
}

// ── PHASE 14: Attendance (last ~4.5 school weeks of Term 2) ──
async function seedAttendance(students, classes2026, term2026Id) {
  const termEnd = new Date('2026-08-07');
  const days = [];
  let cursor = new Date(termEnd);
  while (days.length < 22) {
    if (cursor.getDay() !== 0 && cursor.getDay() !== 6) days.unshift(new Date(cursor));
    cursor.setDate(cursor.getDate() - 1);
  }

  const activeStudents = students.filter(s => s.active2026);
  for (const s of activeStudents) {
    const classId = classes2026[s.currentGradeIdx];
    if (!classId) continue;
    const reliability = 0.75 + rng() * 0.23; // 0.75–0.98 personal attendance rate
    for (const day of days) {
      const r = rng();
      let status;
      if (r < reliability) status = 'present';
      else if (r < reliability + 0.06) status = 'late';
      else if (r < reliability + 0.08) status = 'excused';
      else status = 'absent';
      await pool.query(`
        INSERT INTO attendance_records (student_id, class_id, date, status, marked_by)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (student_id, date) DO NOTHING
      `, [s.id, classId, day.toISOString().split('T')[0], status, PRINCIPAL_USER_ID]);
      counts.attendance++;
    }
  }
  console.log(`[seed] Attendance ready: ${counts.attendance} records across ${days.length} school days for ${activeStudents.length} active students`);
}

// ── PHASE 15: Payroll (current month, real engine) ─────
async function seedPayroll(allStaffIds) {
  const now = new Date();
  const staffRes = await pool.query('SELECT * FROM staff WHERE id = ANY($1) AND is_active=true AND basic_salary IS NOT NULL', [allStaffIds]);
  if (!staffRes.rows.length) { console.log('[seed] No active staff — skipping payroll'); return; }

  // Seed the last 6 calendar months so the Payroll page is never empty regardless
  // of when this script runs. Earlier months = 'processed'; current = 'draft'.
  for (let offset = 5; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const month = d.getMonth() + 1;
    const year = d.getFullYear();
    const status = offset > 0 ? 'processed' : 'draft';

    const existing = await pool.query('SELECT id FROM payroll_runs WHERE school_id=$1 AND month=$2 AND year=$3', [SCHOOL_ID, month, year]);
    let runId;
    if (existing.rows[0]) {
      runId = existing.rows[0].id;
      const ct = await pool.query('SELECT COUNT(*) FROM payroll_items WHERE payroll_run_id=$1', [runId]);
      if (parseInt(ct.rows[0].count) > 0) continue;
    } else {
      const r = await pool.query(`
        INSERT INTO payroll_runs (school_id, month, year, status, processed_by, processed_at)
        VALUES ($1,$2,$3,$4,$5,NOW()) RETURNING id
      `, [SCHOOL_ID, month, year, status, PRINCIPAL_USER_ID]);
      runId = r.rows[0].id;
    }

    const config = await getStatutoryConfig(SCHOOL_ID, year);
    for (const staff of staffRes.rows) {
      const gross = parseFloat(staff.basic_salary);
      const { napsa_employee, napsa_employer, paye_tax, net_salary } = computePayrollItem(gross, config);
      await pool.query(`
        INSERT INTO payroll_items (payroll_run_id, staff_id, basic_salary, allowances, gross_salary, napsa_employee, napsa_employer, paye_tax, net_salary)
        VALUES ($1,$2,$3,0,$3,$4,$5,$6,$7)
      `, [runId, staff.id, gross, napsa_employee, napsa_employer, paye_tax, net_salary]);
      counts.payrollItems++;
    }
  }
  console.log(`[seed] Payroll: 6-month history ready, ${counts.payrollItems} payslip items`);
}

async function seedLeave(allStaffIds) {
  const TYPES = [
    { name: 'Annual Leave',        days_per_year: 24, is_paid: true },
    { name: 'Sick Leave',          days_per_year: 12, is_paid: true },
    { name: 'Maternity Leave',     days_per_year: 84, is_paid: true },
    { name: 'Paternity Leave',     days_per_year: 5,  is_paid: true },
    { name: 'Compassionate Leave', days_per_year: 5,  is_paid: true },
  ];
  const typeIds = {};
  for (const lt of TYPES) {
    const ex = await pool.query('SELECT id FROM leave_types WHERE school_id=$1 AND name=$2', [SCHOOL_ID, lt.name]);
    if (ex.rows[0]) { typeIds[lt.name] = ex.rows[0].id; continue; }
    const r = await pool.query('INSERT INTO leave_types (school_id,name,days_per_year,is_paid) VALUES ($1,$2,$3,$4) RETURNING id', [SCHOOL_ID, lt.name, lt.days_per_year, lt.is_paid]);
    typeIds[lt.name] = r.rows[0].id;
  }

  const existing = await pool.query('SELECT COUNT(*) FROM leave_requests lr JOIN staff s ON s.id=lr.staff_id WHERE s.school_id=$1', [SCHOOL_ID]);
  if (parseInt(existing.rows[0].count) > 0) { console.log('[seed] Leave requests already seeded — skipping'); return; }

  const staffRes = await pool.query('SELECT id FROM staff WHERE id = ANY($1) AND is_active=true', [allStaffIds]);
  const ids = staffRes.rows.map(r => r.id);
  if (ids.length < 5) return;

  const REQUESTS = [
    { i: 0, type: 'Annual Leave',        start: '2026-06-16', end: '2026-06-25', days: 8,  reason: 'Annual leave — family trip',         status: 'approved' },
    { i: 1, type: 'Sick Leave',          start: '2026-07-07', end: '2026-07-09', days: 3,  reason: 'Medical appointment and recovery',    status: 'approved' },
    { i: 5, type: 'Annual Leave',        start: '2026-05-12', end: '2026-05-23', days: 10, reason: 'Annual leave — home village',         status: 'approved' },
    { i: 2, type: 'Annual Leave',        start: '2026-08-18', end: '2026-08-22', days: 5,  reason: 'Annual leave',                        status: 'pending'  },
    { i: 3, type: 'Sick Leave',          start: '2026-08-11', end: '2026-08-12', days: 2,  reason: 'Unwell — fever and fatigue',          status: 'pending'  },
    { i: 4, type: 'Compassionate Leave', start: '2026-07-21', end: '2026-07-21', days: 1,  reason: 'Family bereavement',                  status: 'rejected' },
  ];
  for (const req of REQUESTS) {
    const staffId = ids[req.i % ids.length];
    const typeId = typeIds[req.type];
    if (!typeId) continue;
    if (req.status === 'approved') {
      await pool.query(`INSERT INTO leave_requests (staff_id,leave_type_id,start_date,end_date,days,reason,status,approved_by,approved_at) VALUES ($1,$2,$3,$4,$5,$6,'approved',$7,NOW())`, [staffId, typeId, req.start, req.end, req.days, req.reason, PRINCIPAL_USER_ID]);
    } else {
      await pool.query(`INSERT INTO leave_requests (staff_id,leave_type_id,start_date,end_date,days,reason,status) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [staffId, typeId, req.start, req.end, req.days, req.reason, req.status]);
    }
  }
  console.log(`[seed] Leave types (${TYPES.length}) and sample requests (${REQUESTS.length}) seeded`);
}

async function seedStaffAttendance(allStaffIds) {
  const existing = await pool.query('SELECT COUNT(*) FROM staff_attendance WHERE school_id=$1', [SCHOOL_ID]);
  if (parseInt(existing.rows[0].count) > 0) { console.log('[seed] Staff attendance already seeded — skipping'); return; }

  // Ensure the school has a geofence so the staff attendance UI isn't stuck on setup
  await pool.query('UPDATE schools SET latitude=-15.4167, longitude=28.2833, geofence_radius_m=500 WHERE id=$1 AND latitude IS NULL', [SCHOOL_ID]);

  const staffRes = await pool.query('SELECT id FROM staff WHERE id = ANY($1) AND is_active=true', [allStaffIds]);
  const ids = staffRes.rows.map(r => r.id);

  // Last 10 working days (Mon–Fri), excluding today (in progress)
  const days = [];
  const d = new Date(); d.setDate(d.getDate() - 1);
  while (days.length < 10) {
    const dow = d.getDay();
    if (dow !== 0 && dow !== 6) days.push(d.toISOString().split('T')[0]);
    d.setDate(d.getDate() - 1);
  }

  const SCHOOL_LAT = -15.4167, SCHOOL_LNG = 28.2833;
  let created = 0;
  for (const date of days) {
    for (let i = 0; i < ids.length; i++) {
      const h = (i * 31 + parseInt(date.replace(/-/g, '')) % 1000 * 7) % 100;
      if (h >= 85) continue; // ~15% absent
      const isLate = h % 5 === 0;
      const hour = isLate ? 8 : 7;
      const min = isLate ? 5 + (h % 25) : 15 + (h % 45);
      const checkInAt = `${date} ${String(hour).padStart(2,'0')}:${String(min).padStart(2,'0')}:00`;
      const status = isLate ? 'late' : 'present';
      const jLat = ((h % 10) - 5) * 0.00004;
      const jLng = ((h % 7) - 3) * 0.00004;
      await pool.query(`
        INSERT INTO staff_attendance (staff_id,school_id,date,check_in_at,check_in_lat,check_in_lng,check_in_distance_m,check_in_within_geofence,status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8)
      `, [ids[i], SCHOOL_ID, date, checkInAt, SCHOOL_LAT + jLat, SCHOOL_LNG + jLng, Math.round(Math.sqrt((jLat*111320)**2+(jLng*88500)**2)), status]);
      created++;
    }
  }
  console.log(`[seed] Staff attendance: ${created} check-in records across ${days.length} working days`);
}

// ── PHASE 16: Library (books catalog + sample loans) ──────────────────
async function seedLibrary(students) {
  const existing = await pool.query('SELECT COUNT(*) FROM books WHERE school_id=$1', [SCHOOL_ID]);
  if (parseInt(existing.rows[0].count) > 0) {
    console.log('[seed] Library already seeded — skipping');
    return;
  }

  // 20 books across 5 categories appropriate for a Zambian primary school
  const BOOKS = [
    //  [category,           title,                                              author,                        isbn,               total, available]
    ['Early Reader', 'My First ABC Book',                            'Pebbles College Press',       '978-99902-58-00-1',  4, 3],
    ['Early Reader', 'The Very Hungry Caterpillar',                  'Eric Carle',                  '978-0-399-22690-2',  3, 2],
    ['Early Reader', 'Pat the Bunny',                                'Dorothy Kunhardt',            '978-0-307-12009-5',  3, 3],
    ['Early Reader', 'Goodnight Moon',                               'Margaret Wise Brown',         '978-0-06-207525-2',  2, 2],
    ['Fiction',      'The Boy Who Harnessed the Wind',               'William Kamkwamba',           '978-0-06-173538-2',  2, 2],
    ['Fiction',      'Things Fall Apart',                            'Chinua Achebe',               '978-0-385-47454-2',  3, 1],
    ['Fiction',      "Charlotte's Web",                              'E.B. White',                  '978-0-06-196213-0',  2, 0],
    ['Fiction',      'Treasure Island',                              'Robert Louis Stevenson',      '978-0-14-062713-5',  2, 2],
    ['Fiction',      'Kwacha the Brave',                             'K. Mwale',                    '978-99902-58-10-0',  2, 2],
    ['Science',      'Science for Zambian Primary Schools — Book 1', 'Ministry of General Education','978-99902-00-11-2', 4, 3],
    ['Science',      'Science for Zambian Primary Schools — Book 2', 'Ministry of General Education','978-99902-00-12-9', 4, 4],
    ['Science',      'The DK Science Encyclopedia',                  'DK Publishing',               '978-1-4654-4527-2',  2, 2],
    ['Science',      'How Things Work',                              'David Macaulay',              '978-0-395-93847-8',  2, 2],
    ['Religious Studies', 'Holy Bible — New International Version',  'Zondervan',                   '978-0-310-43070-9',  6, 3],
    ['Religious Studies', 'Religious Education for Primary Schools — Grade 4', 'ZEPH',             '978-99902-01-40-7',  4, 4],
    ['Religious Studies', 'Stories from the Bible for Children',     'Compiled',                    '978-0-340-00000-0',  3, 3],
    ['Reference',    'Oxford Primary Dictionary',                    'Oxford University Press',     '978-0-19-848985-0',  5, 3],
    ['Reference',    'Junior Atlas of Zambia',                       'Government of Zambia',        '978-99902-00-30-3',  3, 3],
    ['Reference',    "DK Children's Encyclopedia",                   'DK Publishing',               '978-1-4654-7804-1',  2, 2],
    ['Reference',    'Zambia: Our Nation — Civic Education',         'Ministry of General Education','978-99902-01-55-1', 4, 4],
  ];

  const bookIds = [];
  for (const [category, title, author, isbn, total, available] of BOOKS) {
    const r = await pool.query(`
      INSERT INTO books (school_id, title, author, isbn, category, total_copies, available_copies)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id
    `, [SCHOOL_ID, title, author, isbn, category, total, available]);
    bookIds.push(r.rows[0].id);
    counts.books++;
  }

  // Loan records — indices reference BOOKS array above
  // available_copies above already accounts for active (un-returned) loans
  // Dates relative to demo seed date of 2026-08-12
  const active = students.filter(s => s.active2026);
  if (active.length < 10) { console.log('[seed] Not enough active students for library loans'); return; }

  const LOANS = [
    // [bookIdx, studentIdx, issuedDate, dueDate, returnedDate, status, fineAmt]
    // Active — due in future
    [16, 0, '2026-07-29', '2026-08-26', null, 'issued', 0],   // Oxford Dictionary
    [16, 1, '2026-07-29', '2026-08-26', null, 'issued', 0],   // Oxford Dictionary
    [1,  2, '2026-08-05', '2026-08-19', null, 'issued', 0],   // The Very Hungry Caterpillar
    [13, 3, '2026-07-29', '2026-08-26', null, 'issued', 0],   // Holy Bible
    [13, 4, '2026-08-05', '2026-08-19', null, 'issued', 0],   // Holy Bible
    [0,  5, '2026-08-05', '2026-08-26', null, 'issued', 0],   // My First ABC
    [6,  6, '2026-07-22', '2026-08-19', null, 'issued', 0],   // Charlotte's Web
    // Overdue (status is still 'issued', due_date in the past)
    [13, 7, '2026-07-07', '2026-07-21', null, 'issued', 0],   // Holy Bible — 22d overdue
    [5,  8, '2026-07-01', '2026-07-15', null, 'issued', 0],   // Things Fall Apart — 28d overdue
    [5,  9, '2026-07-07', '2026-07-21', null, 'issued', 0],   // Things Fall Apart — 22d overdue
    [9, 10, '2026-07-07', '2026-07-21', null, 'issued', 0],   // Science Book 1 — 22d overdue
    [6, 11, '2026-07-14', '2026-07-28', null, 'issued', 0],   // Charlotte's Web — 15d overdue
    // Returned — borrowing history
    [16, 12, '2026-06-10', '2026-06-24', '2026-06-22', 'returned', 0],
    [1,  13, '2026-06-01', '2026-06-15', '2026-06-14', 'returned', 0],
    [7,  14, '2026-06-15', '2026-06-29', '2026-06-27', 'returned', 0],
    [10,  0, '2026-05-20', '2026-06-03', '2026-06-10', 'returned', 14], // returned late, fine charged
    [6,  15, '2026-06-01', '2026-06-15', '2026-06-13', 'returned', 0],
  ];

  for (const [bIdx, sIdx, issued, due, returned, status, fine] of LOANS) {
    const bookId = bookIds[bIdx];
    const studentId = active[sIdx % active.length]?.id;
    if (!bookId || !studentId) continue;
    await pool.query(`
      INSERT INTO book_loans (book_id, student_id, issued_date, due_date, returned_date, status, fine_amount, issued_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    `, [bookId, studentId, issued, due, returned || null, status, fine, PRINCIPAL_USER_ID]);
    counts.loans++;
  }

  console.log(`[seed] Library: ${counts.books} books, ${counts.loans} loan records seeded`);
}

// ── PHASE 17: Transport (vehicles, routes, stops, student assignments) ──
async function seedTransport(students) {
  // Check if already seeded
  const existing = await pool.query('SELECT COUNT(*) FROM vehicles WHERE school_id=$1', [SCHOOL_ID]);
  if (parseInt(existing.rows[0].count) >= 2) {
    console.log('[seed] Transport already seeded — skipping');
    return;
  }

  // Resolve driver user ID so Bus 1 is drivable via the demo driver login
  const driverRes = await pool.query("SELECT id FROM users WHERE email='peter.driver@pebblescollege.edu.zm'");
  const driverUserId = driverRes.rows[0]?.id || null;

  // ── Vehicles (no unique DB constraint on plate_number, so check-before-insert) ──
  async function findOrCreateVehicle(plate, fields) {
    const ex = await pool.query('SELECT id FROM vehicles WHERE plate_number=$1 AND school_id=$2', [plate, SCHOOL_ID]);
    if (ex.rows[0]) return ex.rows[0].id;
    const r = await pool.query(`
      INSERT INTO vehicles (school_id, plate_number, capacity, driver_user_id, driver_name, driver_phone,
        insurance_expiry, road_tax_expiry, last_service_date, next_service_date)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id
    `, [SCHOOL_ID, plate, fields.capacity, fields.driverUserId || null, fields.driverName, fields.driverPhone,
        fields.insuranceExpiry, fields.roadTaxExpiry, fields.lastService, fields.nextService]);
    counts.vehicles++;
    return r.rows[0].id;
  }
  const bus1Id = await findOrCreateVehicle('ABB 1234 ZM', {
    capacity: 35, driverUserId: driverUserId, driverName: 'Peter Mwale', driverPhone: '+260977123456',
    insuranceExpiry: '2027-03-15', roadTaxExpiry: '2027-01-31', lastService: '2026-07-10', nextService: '2026-10-10',
  });
  const bus2Id = await findOrCreateVehicle('AAZ 8765 ZM', {
    capacity: 35, driverUserId: null, driverName: 'John Banda', driverPhone: '+260966345678',
    insuranceExpiry: '2027-06-30', roadTaxExpiry: '2027-03-28', lastService: '2026-06-15', nextService: '2026-09-15',
  });

  // ── Routes (no unique constraint, same pattern) ────────
  async function findOrCreateRoute(name, vehicleId, fee) {
    const ex = await pool.query('SELECT id FROM bus_routes WHERE name=$1 AND school_id=$2', [name, SCHOOL_ID]);
    if (ex.rows[0]) return ex.rows[0].id;
    const r = await pool.query(`
      INSERT INTO bus_routes (school_id, vehicle_id, name, monthly_fee) VALUES ($1,$2,$3,$4) RETURNING id
    `, [SCHOOL_ID, vehicleId, name, fee]);
    counts.routes++;
    return r.rows[0].id;
  }
  const routeAId = await findOrCreateRoute('Route A — Kabulonga', bus1Id, 350);
  const routeBId = await findOrCreateRoute('Route B — Chilenje & Makeni', bus2Id, 300);
  const routeCId = await findOrCreateRoute('Route C — Woodlands', null, 320);

  // ── Stops for Route A ─────────────────────────────────
  const stopsA = [
    { name: 'Kabulonga Shopping Complex', seq: 1, time: '06:40', lat: '-15.3908', lng: '28.3534' },
    { name: 'Ibex Hill Roundabout',        seq: 2, time: '06:50', lat: '-15.3721', lng: '28.3610' },
    { name: 'Chelstone Market',            seq: 3, time: '07:00', lat: '-15.3650', lng: '28.3480' },
    { name: 'Kamwala South',               seq: 4, time: '07:10', lat: '-15.4150', lng: '28.3200' },
  ];
  const stopsB = [
    { name: 'Chilenje South Market', seq: 1, time: '06:45', lat: '-15.4200', lng: '28.3000' },
    { name: 'Garden Compound',       seq: 2, time: '06:55', lat: '-15.4050', lng: '28.3100' },
    { name: 'Makeni Mall',           seq: 3, time: '07:05', lat: '-15.4380', lng: '28.2950' },
  ];
  const stopsC = [
    { name: 'Woodlands Extension', seq: 1, time: '06:35', lat: '-15.3800', lng: '28.2900' },
    { name: 'Woodlands Corner',    seq: 2, time: '06:45', lat: '-15.3750', lng: '28.2980' },
    { name: 'Roma Township',       seq: 3, time: '06:55', lat: '-15.3690', lng: '28.3050' },
    { name: 'Long Acres Roundabout', seq: 4, time: '07:05', lat: '-15.3620', lng: '28.3120' },
  ];

  const stopIdMap = {}; // routeId -> [stopId, ...]
  for (const [routeId, stops] of [[routeAId, stopsA], [routeBId, stopsB], [routeCId, stopsC]]) {
    const existingStops = await pool.query('SELECT COUNT(*) FROM route_stops WHERE route_id=$1', [routeId]);
    if (parseInt(existingStops.rows[0].count) > 0) { stopIdMap[routeId] = []; continue; }
    stopIdMap[routeId] = [];
    for (const s of stops) {
      const r = await pool.query(`
        INSERT INTO route_stops (route_id, name, latitude, longitude, sequence_order, pickup_time)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id
      `, [routeId, s.name, s.lat, s.lng, s.seq, s.time]);
      stopIdMap[routeId].push(r.rows[0].id);
      counts.stops++;
    }
  }

  // ── Student assignments ───────────────────────────────
  // Find the demo student (portal persona) — ensure they're on Route A
  const demoStudentRes = await pool.query(
    `SELECT s.id FROM students s
     JOIN users u ON u.id = s.user_id
     WHERE u.email = 'chipo@pebblescollege.edu.zm' AND s.school_id=$1 LIMIT 1`, [SCHOOL_ID]
  );
  const demoStudentId = demoStudentRes.rows[0]?.id;
  if (demoStudentId && stopIdMap[routeAId]?.[1]) {
    await pool.query(`
      INSERT INTO student_transport (student_id, route_id, stop_id, is_active)
      VALUES ($1,$2,$3,true) ON CONFLICT (student_id) DO NOTHING
    `, [demoStudentId, routeAId, stopIdMap[routeAId][1]]);
    counts.transportAssignments++;
  }

  // Distribute remaining active 2026 students across the three routes
  const activeStudents = students.filter(s => s.active2026 && s.id !== demoStudentId);
  const routePool = [
    { id: routeAId, stops: stopIdMap[routeAId] || [], quota: 10 },
    { id: routeBId, stops: stopIdMap[routeBId] || [], quota: 8 },
    { id: routeCId, stops: stopIdMap[routeCId] || [], quota: 9 },
  ];
  let studentIdx = 0;
  for (const route of routePool) {
    for (let q = 0; q < route.quota && studentIdx < activeStudents.length; q++, studentIdx++) {
      const s = activeStudents[studentIdx];
      const stopId = route.stops.length > 0 ? route.stops[q % route.stops.length] : null;
      await pool.query(`
        INSERT INTO student_transport (student_id, route_id, stop_id, is_active)
        VALUES ($1,$2,$3,true) ON CONFLICT (student_id) DO NOTHING
      `, [s.id, route.id, stopId]);
      counts.transportAssignments++;
    }
  }

  console.log(`[seed] Transport ready: ${counts.vehicles} vehicles, ${counts.routes} routes, ${counts.stops} stops, ${counts.transportAssignments} student assignments`);
}

// ── PHASE 17: Notices + Calendar Events (co-curricular life) ──
async function seedNoticesAndEvents() {
  const existingNotices = await pool.query("SELECT COUNT(*) FROM notices WHERE school_id=$1 AND body LIKE '%Pebbles%'", [SCHOOL_ID]);
  if (parseInt(existingNotices.rows[0].count) >= 5) {
    console.log('[seed] Notices/events already seeded — skipping');
    return;
  }

  const NOTICES = [
    {
      title: 'Annual Sports Day — 20 August 2026',
      body: 'Pebbles College Annual Athletics Day will be held on Wednesday 20 August 2026 at the school grounds. All students will compete in track, field, and relay events. Parents are warmly invited to cheer on their children. Please ensure students arrive by 07:00 in their house colours.',
      priority: 'high', audience: 'all',
    },
    {
      title: 'Swimming Gala — 25 August 2026',
      body: 'The Pebbles College Swimming Gala takes place on 25 August at Lusaka Sports Club pool. Year 3–7 students will compete. Consent forms and bus fees must be submitted by Friday 22 August.',
      priority: 'normal', audience: 'parents',
    },
    {
      title: 'Creative Arts Exhibition — 27–29 August 2026',
      body: 'Our students\' artwork, music performances, and drama pieces will be showcased in the Creative Arts Exhibition from 27 to 29 August. The exhibition is open to parents and visitors each afternoon from 14:00–17:00. Refreshments will be provided.',
      priority: 'normal', audience: 'all',
    },
    {
      title: 'Agriculture Day — Pebbles School Farm',
      body: 'All Year 4–7 students will visit the Pebbles school farm on 5 September for Agriculture Day. Students will participate in planting, harvesting, and soil science activities as part of our practical Agriculture Science curriculum.',
      priority: 'normal', audience: 'students',
    },
    {
      title: 'Computer Lab — New Equipment Installed',
      body: 'The Pebbles College ICT Lab has been upgraded with 20 new computers and faster internet access. Students in Computer Studies classes will begin using the new lab from Monday 18 August. Thank you to the Parent Board for their generous contribution.',
      priority: 'normal', audience: 'all',
    },
    {
      title: 'Parent–Teacher Conference — 12 September 2026',
      body: 'Term 2 Parent–Teacher Conferences will be held on Saturday 12 September from 08:00–13:00. Booking slips will be distributed through class teachers. Parents are encouraged to review their child\'s mid-term report before attending.',
      priority: 'high', audience: 'parents',
    },
    {
      title: 'School Choir — Music Competition Preparation',
      body: 'The Pebbles College Choir is preparing for the Zambia Schools Music Festival in October. Choir rehearsals are every Tuesday and Thursday at 13:00 in the Music Room. Students selected for the choir should confirm their participation by Friday.',
      priority: 'normal', audience: 'students',
    },
    {
      title: 'Educational Tour — Livingstone (15–18 September 2026)',
      body: 'Year 5, 6 and 7 students are invited on the annual school tour to Livingstone from 15 to 18 September. The tour includes Victoria Falls, Livingstone Museum, and Mosi-oa-Tunya National Park. Permission slips and deposits are due by 5 September.',
      priority: 'normal', audience: 'parents',
    },
  ];

  for (const n of NOTICES) {
    const existing = await pool.query('SELECT 1 FROM notices WHERE school_id=$1 AND title=$2', [SCHOOL_ID, n.title]);
    if (existing.rows[0]) continue;
    await pool.query(`
      INSERT INTO notices (school_id, title, body, priority, audience, posted_by)
      VALUES ($1,$2,$3,$4,$5,$6)
    `, [SCHOOL_ID, n.title, n.body, n.priority, n.audience, PRINCIPAL_USER_ID]);
    counts.notices++;
  }

  const EVENTS = [
    { title: 'Annual Sports Day', desc: 'Athletics Day — all houses compete in track, field, and relay events', date: '2026-08-20', end: null, type: 'sports', audience: 'all' },
    { title: 'Computer Club Showcase', desc: 'Students demonstrate ICT projects in the newly upgraded computer lab', date: '2026-08-22', end: null, type: 'event', audience: 'all' },
    { title: 'Swimming Gala', desc: 'Year 3–7 swim competition at Lusaka Sports Club', date: '2026-08-25', end: null, type: 'sports', audience: 'all' },
    { title: 'Creative Arts Exhibition', desc: 'Art, music, and drama showcase — open to parents 14:00–17:00', date: '2026-08-27', end: '2026-08-29', type: 'event', audience: 'all' },
    { title: 'School Choir Rehearsal', desc: 'Music Festival preparation — rehearsals every Tuesday & Thursday', date: '2026-09-02', end: null, type: 'event', audience: 'students' },
    { title: 'Agriculture Day — School Farm', desc: 'Practical farming activities for Year 4–7', date: '2026-09-05', end: null, type: 'event', audience: 'students' },
    { title: 'Parent–Teacher Conference', desc: 'Term 2 mid-term report review sessions', date: '2026-09-12', end: null, type: 'meeting', audience: 'all' },
    { title: 'Educational Tour — Livingstone', desc: 'Year 5–7 tour: Victoria Falls, Livingstone Museum, Mosi-oa-Tunya', date: '2026-09-15', end: '2026-09-18', type: 'event', audience: 'all' },
    { title: 'Zambia Schools Music Festival', desc: 'Pebbles College Choir representing at national level', date: '2026-10-10', end: null, type: 'event', audience: 'all' },
    { title: 'End of Term 2 Examinations', desc: 'Year 1–7 final term examinations begin', date: '2026-10-26', end: '2026-11-07', type: 'exam', audience: 'all' },
    { title: 'End of Term 2 — School Closes', desc: 'Last day of Term 2. Students collect report cards.', date: '2026-11-28', end: null, type: 'holiday', audience: 'all' },
  ];

  for (const e of EVENTS) {
    const existing = await pool.query('SELECT 1 FROM calendar_events WHERE school_id=$1 AND title=$2', [SCHOOL_ID, e.title]);
    if (existing.rows[0]) continue;
    await pool.query(`
      INSERT INTO calendar_events (school_id, title, description, event_date, end_date, type, audience, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    `, [SCHOOL_ID, e.title, e.desc, e.date, e.end, e.type, e.audience, PRINCIPAL_USER_ID]);
    counts.calendarEvents++;
  }

  console.log(`[seed] Notices and calendar events ready: ${counts.notices} notices, ${counts.calendarEvents} events`);
}

main().catch(err => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
