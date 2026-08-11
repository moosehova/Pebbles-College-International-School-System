// Post-seed sanity check for the Pebbles College demo dataset. Read-only —
// reports counts and flags anything that looks structurally wrong (timetable
// clashes, unreconciled invoices, orphaned links). Non-zero exit on failure.
require('dotenv').config();
const pool = require('../src/config/database');

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
let failures = 0;

function fail(msg) { console.log(`  ✗ ${msg}`); failures++; }
function ok(msg) { console.log(`  ✓ ${msg}`); }

async function main() {
  console.log('[verify] Pebbles College demo dataset verification\n');

  console.log('1. Students by cohort year');
  const byYear = await pool.query(`
    SELECT
      CASE WHEN student_number LIKE 'STU-2024-%' THEN '2024'
           WHEN student_number LIKE 'STU-2025-%' THEN '2025'
           WHEN student_number LIKE 'STU-2026-%' THEN '2026'
           ELSE 'other' END as cohort,
      COUNT(*) as total, COUNT(*) FILTER (WHERE is_active) as active
    FROM students WHERE school_id=$1 GROUP BY 1 ORDER BY 1
  `, [SCHOOL_ID]);
  byYear.rows.forEach(r => console.log(`   ${r.cohort}: ${r.total} students (${r.active} active)`));
  const totalStudents = byYear.rows.reduce((s, r) => s + parseInt(r.total), 0);
  totalStudents >= 150 ? ok(`${totalStudents} total students (target 150-300)`) : fail(`only ${totalStudents} total students, expected 150+`);

  console.log('\n2. Staff');
  const staffCount = await pool.query('SELECT COUNT(*) FROM staff WHERE school_id=$1', [SCHOOL_ID]);
  const teacherLogins = await pool.query("SELECT COUNT(*) FROM users WHERE school_id=$1 AND role='teacher'", [SCHOOL_ID]);
  console.log(`   ${staffCount.rows[0].count} staff records, ${teacherLogins.rows[0].count} teacher portal logins`);
  parseInt(staffCount.rows[0].count) >= 25 ? ok('staff count healthy') : fail('fewer than 25 staff');

  console.log('\n3. Classes');
  const classCount = await pool.query('SELECT COUNT(*) FROM classes WHERE school_id=$1', [SCHOOL_ID]);
  console.log(`   ${classCount.rows[0].count} classes across all years`);
  parseInt(classCount.rows[0].count) >= 15 ? ok('class count healthy') : fail('fewer than 15 classes');

  console.log('\n4. Admissions');
  const admByStatus = await pool.query('SELECT status, COUNT(*) FROM admissions WHERE school_id=$1 GROUP BY status ORDER BY status', [SCHOOL_ID]);
  admByStatus.rows.forEach(r => console.log(`   ${r.status}: ${r.count}`));
  const admTotal = admByStatus.rows.reduce((s, r) => s + parseInt(r.count), 0);
  admTotal >= 50 ? ok(`${admTotal} admissions (target 50+)`) : fail(`only ${admTotal} admissions, expected 50+`);

  console.log('\n5. Attendance');
  const attCount = await pool.query(`
    SELECT COUNT(*) FROM attendance_records ar JOIN students s ON s.id=ar.student_id WHERE s.school_id=$1
  `, [SCHOOL_ID]);
  const attRange = await pool.query(`
    SELECT MIN(date), MAX(date) FROM attendance_records ar JOIN students s ON s.id=ar.student_id WHERE s.school_id=$1
  `, [SCHOOL_ID]);
  console.log(`   ${attCount.rows[0].count} records, spanning ${attRange.rows[0].min} to ${attRange.rows[0].max}`);
  parseInt(attCount.rows[0].count) >= 1000 ? ok('attendance volume healthy (1000+)') : fail('fewer than 1000 attendance records');

  console.log('\n6. Invoices & payments (financial reconciliation)');
  const invStats = await pool.query(`
    SELECT COUNT(*) as invoices, SUM(amount_due) as total_due, SUM(amount_paid) as total_paid,
           COUNT(*) FILTER (WHERE amount_paid > amount_due) as overpaid
    FROM fee_invoices fi JOIN students s ON s.id=fi.student_id WHERE s.school_id=$1
  `, [SCHOOL_ID]);
  const payCount = await pool.query(`SELECT COUNT(*) FROM fee_payments fp JOIN students s ON s.id=fp.student_id WHERE s.school_id=$1`, [SCHOOL_ID]);
  const row = invStats.rows[0];
  console.log(`   ${row.invoices} invoices — K${parseFloat(row.total_due).toLocaleString()} billed, K${parseFloat(row.total_paid).toLocaleString()} collected, K${(row.total_due - row.total_paid).toLocaleString()} outstanding`);
  console.log(`   ${payCount.rows[0].count} payment records`);
  parseInt(row.overpaid) === 0 ? ok('no invoice has amount_paid > amount_due') : fail(`${row.overpaid} invoices are overpaid — reconciliation broken`);
  parseInt(row.invoices) >= 100 ? ok(`${row.invoices} invoices (target 100+)`) : fail(`only ${row.invoices} invoices, expected 100+`);

  console.log('\n7. Assessments & report cards');
  const assessCount = await pool.query(`
    SELECT COUNT(*) FROM assessments a JOIN classes c ON c.id=a.class_id WHERE c.school_id=$1
  `, [SCHOOL_ID]);
  const gradeCount = await pool.query(`
    SELECT COUNT(*) FROM grades g JOIN students s ON s.id=g.student_id WHERE s.school_id=$1
  `, [SCHOOL_ID]);
  console.log(`   ${assessCount.rows[0].count} assessments, ${gradeCount.rows[0].count} individual grade entries`);
  parseInt(gradeCount.rows[0].count) >= 500 ? ok('grade volume healthy (500+)') : fail('fewer than 500 grade entries');

  console.log('\n8. Timetable conflicts');
  const teacherClashes = await pool.query(`
    SELECT staff_id, day_of_week, start_time, COUNT(DISTINCT class_id) as classes
    FROM timetable_slots ts JOIN classes c ON c.id=ts.class_id WHERE c.school_id=$1
    GROUP BY staff_id, day_of_week, start_time HAVING COUNT(DISTINCT class_id) > 1
  `, [SCHOOL_ID]);
  const roomClashes = await pool.query(`
    SELECT room, day_of_week, start_time, COUNT(DISTINCT class_id) as classes
    FROM timetable_slots ts JOIN classes c ON c.id=ts.class_id WHERE c.school_id=$1
    GROUP BY room, day_of_week, start_time HAVING COUNT(DISTINCT class_id) > 1
  `, [SCHOOL_ID]);
  const slotCount = await pool.query(`SELECT COUNT(*) FROM timetable_slots ts JOIN classes c ON c.id=ts.class_id WHERE c.school_id=$1`, [SCHOOL_ID]);
  console.log(`   ${slotCount.rows[0].count} timetable slots`);
  teacherClashes.rows.length === 0 ? ok('no teacher double-bookings') : fail(`${teacherClashes.rows.length} teacher double-booking(s) found`);
  roomClashes.rows.length === 0 ? ok('no room double-bookings') : fail(`${roomClashes.rows.length} room double-booking(s) found`);

  console.log('\n9. Parent-child relationships');
  const parentStats = await pool.query(`
    SELECT COUNT(DISTINCT p.id) as guardians, COUNT(*) as links, COUNT(DISTINCT p.id) FILTER (WHERE p.user_id IS NOT NULL) as with_login
    FROM parents p JOIN parent_student_links psl ON psl.parent_id=p.id WHERE p.school_id=$1
  `, [SCHOOL_ID]);
  const orphanLinks = await pool.query(`
    SELECT COUNT(*) FROM parent_student_links psl
    LEFT JOIN parents p ON p.id=psl.parent_id LEFT JOIN students s ON s.id=psl.student_id
    WHERE p.id IS NULL OR s.id IS NULL
  `);
  console.log(`   ${parentStats.rows[0].guardians} guardians, ${parentStats.rows[0].links} links, ${parentStats.rows[0].with_login} with portal logins`);
  parseInt(orphanLinks.rows[0].count) === 0 ? ok('no orphaned parent-student links') : fail(`${orphanLinks.rows[0].count} orphaned links`);
  parseInt(parentStats.rows[0].with_login) >= 40 ? ok('parent portal login count healthy') : fail('fewer than 40 parent portal logins');

  console.log('\n10. Payroll');
  const payrollStats = await pool.query(`
    SELECT pr.month, pr.year, pr.status, COUNT(pi.id) as items, SUM(pi.net_salary) as total_net
    FROM payroll_runs pr LEFT JOIN payroll_items pi ON pi.payroll_run_id=pr.id
    WHERE pr.school_id=$1 GROUP BY pr.id ORDER BY pr.year DESC, pr.month DESC LIMIT 3
  `, [SCHOOL_ID]);
  payrollStats.rows.forEach(r => console.log(`   ${r.month}/${r.year} (${r.status}): ${r.items} payslips, K${parseFloat(r.total_net || 0).toLocaleString()} total net`));
  payrollStats.rows.length > 0 ? ok('payroll run exists') : fail('no payroll run found');

  console.log(`\n${failures === 0 ? '✅ All checks passed.' : `❌ ${failures} check(s) failed.`}`);
  await pool.end();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => { console.error('[verify] Failed:', err); process.exit(1); });
