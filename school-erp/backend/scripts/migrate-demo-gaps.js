// Backfills demo data gaps on an already-seeded production database.
// Safe to run repeatedly — every operation is check-before-insert.
// Scoped entirely to school 11111111-…
//
// Fills:
//   1. Payroll runs + items for the last 6 calendar months
//   2. Standard leave types + sample leave requests
//   3. Staff attendance records for the last 10 working days
//   4. School geofence coordinates (required for staff attendance UI)
//   5. Library catalog + sample loans
//   6. Normalises legacy payment method strings to Lenco
require('dotenv').config();
const pool = require('../src/config/database');
const { getStatutoryConfig, computePayrollItem } = require('../src/utils/payrollEngine');

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const PRINCIPAL_USER_ID = '22222222-2222-2222-2222-222222222222';
const SCHOOL_LAT = -15.4167;
const SCHOOL_LNG = 28.2833;

function lastNWorkingDays(n) {
  const days = [];
  const d = new Date();
  d.setDate(d.getDate() - 1); // yesterday and before (today's check-ins may still be in progress)
  while (days.length < n) {
    if (d.getDay() !== 0 && d.getDay() !== 6) days.push(d.toISOString().split('T')[0]);
    d.setDate(d.getDate() - 1);
  }
  return days;
}

async function fixPayroll(staffRows) {
  console.log(`[migrate] Payroll: ${staffRows.length} active staff`);
  const now = new Date();
  let runsCreated = 0, itemsCreated = 0;

  for (let offset = 5; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const month = d.getMonth() + 1;
    const year = d.getFullYear();
    const status = offset > 0 ? 'processed' : 'draft';

    const existing = await pool.query(
      'SELECT id FROM payroll_runs WHERE school_id=$1 AND month=$2 AND year=$3',
      [SCHOOL_ID, month, year]
    );

    let runId;
    if (existing.rows[0]) {
      runId = existing.rows[0].id;
      const ct = await pool.query('SELECT COUNT(*) FROM payroll_items WHERE payroll_run_id=$1', [runId]);
      if (parseInt(ct.rows[0].count) > 0) {
        console.log(`[migrate]   ${month}/${year} already has items — skipping`);
        continue;
      }
      console.log(`[migrate]   ${month}/${year} run exists but 0 items — filling`);
    } else {
      const r = await pool.query(`
        INSERT INTO payroll_runs (school_id, month, year, status, processed_by, processed_at)
        VALUES ($1,$2,$3,$4,$5,NOW()) RETURNING id
      `, [SCHOOL_ID, month, year, status, PRINCIPAL_USER_ID]);
      runId = r.rows[0].id;
      runsCreated++;
      console.log(`[migrate]   Created ${status} run for ${month}/${year}`);
    }

    const config = await getStatutoryConfig(SCHOOL_ID, year);
    for (const staff of staffRows) {
      const gross = parseFloat(staff.basic_salary);
      const { napsa_employee, napsa_employer, paye_tax, net_salary } = computePayrollItem(gross, config);
      await pool.query(`
        INSERT INTO payroll_items
          (payroll_run_id, staff_id, basic_salary, allowances, gross_salary,
           napsa_employee, napsa_employer, paye_tax, net_salary)
        VALUES ($1,$2,$3,0,$3,$4,$5,$6,$7)
      `, [runId, staff.id, gross, napsa_employee, napsa_employer, paye_tax, net_salary]);
      itemsCreated++;
    }
    console.log(`[migrate]   ${month}/${year}: ${staffRows.length} payslips`);
  }
  console.log(`[migrate] Payroll done — ${runsCreated} new runs, ${itemsCreated} items`);
}

async function fixLeave() {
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
    if (ex.rows[0]) { typeIds[lt.name] = ex.rows[0].id; }
    else {
      const r = await pool.query(
        'INSERT INTO leave_types (school_id,name,days_per_year,is_paid) VALUES ($1,$2,$3,$4) RETURNING id',
        [SCHOOL_ID, lt.name, lt.days_per_year, lt.is_paid]
      );
      typeIds[lt.name] = r.rows[0].id;
      console.log(`[migrate] Created leave type: ${lt.name}`);
    }
  }

  const existingReqs = await pool.query(`
    SELECT COUNT(*) FROM leave_requests lr
    JOIN staff s ON s.id = lr.staff_id WHERE s.school_id = $1
  `, [SCHOOL_ID]);
  if (parseInt(existingReqs.rows[0].count) > 0) {
    console.log('[migrate] Leave requests already present — skipping');
    return;
  }

  // Pick 6 distinct staff members for the sample requests
  const staffRes = await pool.query(
    'SELECT id FROM staff WHERE school_id=$1 AND is_active=true ORDER BY staff_number LIMIT 8',
    [SCHOOL_ID]
  );
  const ids = staffRes.rows.map(r => r.id);
  if (ids.length < 5) { console.log('[migrate] Not enough staff for leave requests — skipping'); return; }

  const REQUESTS = [
    { i: 0, type: 'Annual Leave',        start: '2026-06-16', end: '2026-06-25', days: 8,  reason: 'Annual leave — family trip',       status: 'approved' },
    { i: 1, type: 'Sick Leave',          start: '2026-07-07', end: '2026-07-09', days: 3,  reason: 'Medical appointment and recovery', status: 'approved' },
    { i: 5, type: 'Annual Leave',        start: '2026-05-12', end: '2026-05-23', days: 10, reason: 'Annual leave — home village',       status: 'approved' },
    { i: 2, type: 'Annual Leave',        start: '2026-08-18', end: '2026-08-22', days: 5,  reason: 'Annual leave',                      status: 'pending'  },
    { i: 3, type: 'Sick Leave',          start: '2026-08-11', end: '2026-08-12', days: 2,  reason: 'Unwell — fever and fatigue',        status: 'pending'  },
    { i: 4, type: 'Compassionate Leave', start: '2026-07-21', end: '2026-07-21', days: 1,  reason: 'Family bereavement',                status: 'rejected' },
  ];

  for (const req of REQUESTS) {
    const staffId = ids[req.i % ids.length];
    const typeId = typeIds[req.type];
    if (!typeId) continue;
    if (req.status === 'approved') {
      await pool.query(`
        INSERT INTO leave_requests (staff_id,leave_type_id,start_date,end_date,days,reason,status,approved_by,approved_at)
        VALUES ($1,$2,$3,$4,$5,$6,'approved',$7,NOW())
      `, [staffId, typeId, req.start, req.end, req.days, req.reason, PRINCIPAL_USER_ID]);
    } else {
      await pool.query(`
        INSERT INTO leave_requests (staff_id,leave_type_id,start_date,end_date,days,reason,status)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
      `, [staffId, typeId, req.start, req.end, req.days, req.reason, req.status]);
    }
  }
  console.log(`[migrate] Leave: ${REQUESTS.length} sample requests seeded`);
}

async function fixStaffAttendance(staffRows) {
  // Ensure geofence coordinates are set (required for the attendance UI setup check)
  const geoRes = await pool.query('UPDATE schools SET latitude=$1, longitude=$2, geofence_radius_m=500 WHERE id=$3 AND latitude IS NULL RETURNING id', [SCHOOL_LAT, SCHOOL_LNG, SCHOOL_ID]);
  if (geoRes.rowCount) console.log('[migrate] Set school geofence coordinates');

  const days = lastNWorkingDays(10);
  let created = 0;

  for (const date of days) {
    const existing = await pool.query(
      'SELECT COUNT(*) FROM staff_attendance WHERE school_id=$1 AND date=$2',
      [SCHOOL_ID, date]
    );
    if (parseInt(existing.rows[0].count) > 0) continue; // real or previously seeded data

    for (let i = 0; i < staffRows.length; i++) {
      const h = (i * 31 + parseInt(date.replace(/-/g, '')) % 1000 * 7) % 100;
      if (h >= 85) continue; // ~15% absent per day
      const isLate = h % 5 === 0;
      const hour = isLate ? 8 : 7;
      const min = isLate ? 5 + (h % 25) : 15 + (h % 45);
      const checkInAt = `${date} ${String(hour).padStart(2,'0')}:${String(min).padStart(2,'0')}:00`;
      const status = isLate ? 'late' : 'present';
      const jLat = ((h % 10) - 5) * 0.00004;
      const jLng = ((h % 7)  - 3) * 0.00004;
      const distM = Math.round(Math.sqrt((jLat*111320)**2+(jLng*88500)**2));
      await pool.query(`
        INSERT INTO staff_attendance
          (staff_id, school_id, date, check_in_at, check_in_lat, check_in_lng,
           check_in_distance_m, check_in_within_geofence, status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8)
      `, [staffRows[i].id, SCHOOL_ID, date, checkInAt, SCHOOL_LAT+jLat, SCHOOL_LNG+jLng, distM, status]);
      created++;
    }
    console.log(`[migrate] Attendance seeded for ${date}`);
  }
  console.log(`[migrate] Staff attendance: ${created} check-in records across ${days.length} days`);
}

async function fixLibrary() {
  const existing = await pool.query('SELECT COUNT(*) FROM books WHERE school_id=$1', [SCHOOL_ID]);
  if (parseInt(existing.rows[0].count) > 0) {
    console.log('[migrate] Library already has books — skipping');
    return;
  }

  const BOOKS = [
    ['Early Reader', 'My First ABC Book',                            'Pebbles College Press',        '978-99902-58-00-1',  4, 3],
    ['Early Reader', 'The Very Hungry Caterpillar',                  'Eric Carle',                   '978-0-399-22690-2',  3, 2],
    ['Early Reader', 'Pat the Bunny',                                'Dorothy Kunhardt',             '978-0-307-12009-5',  3, 3],
    ['Early Reader', 'Goodnight Moon',                               'Margaret Wise Brown',          '978-0-06-207525-2',  2, 2],
    ['Fiction',      'The Boy Who Harnessed the Wind',               'William Kamkwamba',            '978-0-06-173538-2',  2, 2],
    ['Fiction',      'Things Fall Apart',                            'Chinua Achebe',                '978-0-385-47454-2',  3, 1],
    ['Fiction',      "Charlotte's Web",                              'E.B. White',                   '978-0-06-196213-0',  2, 0],
    ['Fiction',      'Treasure Island',                              'Robert Louis Stevenson',       '978-0-14-062713-5',  2, 2],
    ['Fiction',      'Kwacha the Brave',                             'K. Mwale',                     '978-99902-58-10-0',  2, 2],
    ['Science',      'Science for Zambian Primary Schools — Book 1', 'Ministry of General Education','978-99902-00-11-2',  4, 3],
    ['Science',      'Science for Zambian Primary Schools — Book 2', 'Ministry of General Education','978-99902-00-12-9',  4, 4],
    ['Science',      'The DK Science Encyclopedia',                  'DK Publishing',                '978-1-4654-4527-2',  2, 2],
    ['Science',      'How Things Work',                              'David Macaulay',               '978-0-395-93847-8',  2, 2],
    ['Religious Studies', 'Holy Bible — New International Version',  'Zondervan',                    '978-0-310-43070-9',  6, 3],
    ['Religious Studies', 'Religious Education for Primary Schools — Grade 4', 'ZEPH',              '978-99902-01-40-7',  4, 4],
    ['Religious Studies', 'Stories from the Bible for Children',     'Compiled',                     '978-0-340-00000-0',  3, 3],
    ['Reference',    'Oxford Primary Dictionary',                    'Oxford University Press',      '978-0-19-848985-0',  5, 3],
    ['Reference',    'Junior Atlas of Zambia',                       'Government of Zambia',         '978-99902-00-30-3',  3, 3],
    ['Reference',    "DK Children's Encyclopedia",                   'DK Publishing',                '978-1-4654-7804-1',  2, 2],
    ['Reference',    'Zambia: Our Nation — Civic Education',         'Ministry of General Education','978-99902-01-55-1',  4, 4],
  ];

  const bookIds = [];
  for (const [category, title, author, isbn, total, available] of BOOKS) {
    const r = await pool.query(`
      INSERT INTO books (school_id, title, author, isbn, category, total_copies, available_copies)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id
    `, [SCHOOL_ID, title, author, isbn, category, total, available]);
    bookIds.push(r.rows[0].id);
  }
  console.log(`[migrate] Library: ${BOOKS.length} books inserted`);

  const studentsRes = await pool.query(
    `SELECT s.id FROM students s
     JOIN enrollments e ON e.student_id = s.id
     JOIN academic_years ay ON ay.id = e.academic_year_id
     WHERE s.school_id = $1 AND ay.is_current = true AND e.status = 'active'
     ORDER BY s.student_number LIMIT 20`,
    [SCHOOL_ID]
  );
  const active = studentsRes.rows;
  if (active.length < 10) { console.log('[migrate] Not enough active students for library loans — skipping loans'); return; }

  const LOANS = [
    [16, 0, '2026-07-29', '2026-08-26', null, 'issued', 0],
    [16, 1, '2026-07-29', '2026-08-26', null, 'issued', 0],
    [1,  2, '2026-08-05', '2026-08-19', null, 'issued', 0],
    [13, 3, '2026-07-29', '2026-08-26', null, 'issued', 0],
    [13, 4, '2026-08-05', '2026-08-19', null, 'issued', 0],
    [0,  5, '2026-08-05', '2026-08-26', null, 'issued', 0],
    [6,  6, '2026-07-22', '2026-08-19', null, 'issued', 0],
    [13, 7, '2026-07-07', '2026-07-21', null, 'issued', 0],
    [5,  8, '2026-07-01', '2026-07-15', null, 'issued', 0],
    [5,  9, '2026-07-07', '2026-07-21', null, 'issued', 0],
    [9, 10, '2026-07-07', '2026-07-21', null, 'issued', 0],
    [6, 11, '2026-07-14', '2026-07-28', null, 'issued', 0],
    [16, 12, '2026-06-10', '2026-06-24', '2026-06-22', 'returned', 0],
    [1,  13, '2026-06-01', '2026-06-15', '2026-06-14', 'returned', 0],
    [7,  14, '2026-06-15', '2026-06-29', '2026-06-27', 'returned', 0],
    [10,  0, '2026-05-20', '2026-06-03', '2026-06-10', 'returned', 14],
    [6,  15, '2026-06-01', '2026-06-15', '2026-06-13', 'returned', 0],
  ];

  let loanCount = 0;
  for (const [bIdx, sIdx, issued, due, returned, status, fine] of LOANS) {
    const bookId = bookIds[bIdx];
    const studentId = active[sIdx % active.length]?.id;
    if (!bookId || !studentId) continue;
    await pool.query(`
      INSERT INTO book_loans (book_id, student_id, issued_date, due_date, returned_date, status, fine_amount, issued_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    `, [bookId, studentId, issued, due, returned || null, status, fine, PRINCIPAL_USER_ID]);
    loanCount++;
  }
  console.log(`[migrate] Library: ${loanCount} loan records inserted`);
}

async function main() {
  console.log('[migrate] Filling demo data gaps...\n');

  const staffRes = await pool.query(
    'SELECT * FROM staff WHERE school_id=$1 AND is_active=true AND basic_salary IS NOT NULL ORDER BY staff_number',
    [SCHOOL_ID]
  );
  if (!staffRes.rows.length) {
    console.log('[migrate] No staff found for school — is DEMO_MODE active and demo seed run?');
    await pool.end(); return;
  }

  await fixPayroll(staffRes.rows);
  console.log('');
  await fixLeave();
  console.log('');
  await fixStaffAttendance(staffRes.rows);
  console.log('');
  await fixLibrary();
  console.log('');
  await fixPaymentMethods();

  await pool.end();
  console.log('\n[migrate] Done.');
}

async function fixPaymentMethods() {
  const result = await pool.query(`
    UPDATE fee_payments fp
    SET payment_method = 'Lenco'
    FROM students s
    WHERE s.id = fp.student_id
      AND s.school_id = $1
      AND fp.payment_method IN ('MTN Mobile Money', 'Airtel Money')
  `, [SCHOOL_ID]);
  console.log(`[migrate] Payment methods: ${result.rowCount} row(s) normalised to Lenco`);
}


main().catch(err => { console.error('[migrate] Failed:', err); process.exit(1); });
