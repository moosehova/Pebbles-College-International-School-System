// Removes everything created by scripts/seed-pebbles-demo.js, and only that.
// Every row the seed script creates uses a recognizable "-D" demo marker in
// its natural key (student_number like 'STU-2024-D0001', staff_number like
// 'STF-D0001'), so this can delete precisely the demo layer without
// touching the pre-existing hand-built demo accounts (Chipo Banda, Grace
// Tembo, etc.) that other parts of the app already depend on.
require('dotenv').config();
const pool = require('../src/config/database');

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';

async function main() {
  console.log('[reset] Removing Pebbles demo dataset (rows with -D marker)...');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const studentIds = (await client.query("SELECT id FROM students WHERE student_number LIKE 'STU-%-D%'")).rows.map(r => r.id);
    const staffIds = (await client.query("SELECT id FROM staff WHERE staff_number LIKE 'STF-D%'")).rows.map(r => r.id);

    if (studentIds.length) {
      await client.query('DELETE FROM grades WHERE student_id = ANY($1)', [studentIds]);
      await client.query('DELETE FROM attendance_records WHERE student_id = ANY($1)', [studentIds]);
      await client.query('DELETE FROM fee_payments WHERE student_id = ANY($1)', [studentIds]);
      await client.query('DELETE FROM fee_invoices WHERE student_id = ANY($1)', [studentIds]);
      await client.query('DELETE FROM enrollments WHERE student_id = ANY($1)', [studentIds]);
      await client.query('DELETE FROM admissions WHERE student_id = ANY($1)', [studentIds]);
      await client.query('DELETE FROM parent_student_links WHERE student_id = ANY($1)', [studentIds]);
      await client.query('DELETE FROM students WHERE id = ANY($1)', [studentIds]);
    }
    // Admissions that never resulted in a student (the extra "in-flight" applications)
    await client.query(`DELETE FROM admissions WHERE school_id=$1 AND student_id IS NULL AND parent_name LIKE '% Family'`, [SCHOOL_ID]);

    // Guardians left with no remaining links (all their linked demo students were just removed)
    await client.query(`
      DELETE FROM parents WHERE school_id=$1 AND email LIKE '%@pebblesparents.zm'
      AND id NOT IN (SELECT parent_id FROM parent_student_links)
    `, [SCHOOL_ID]);
    await client.query(`DELETE FROM users WHERE school_id=$1 AND email LIKE '%@pebblesparents.zm'`, [SCHOOL_ID]);

    if (staffIds.length) {
      await client.query('DELETE FROM assessments WHERE staff_id = ANY($1)', [staffIds]);
      await client.query('DELETE FROM timetable_slots WHERE staff_id = ANY($1)', [staffIds]);
      await client.query('UPDATE classes SET form_teacher_id = NULL WHERE form_teacher_id = ANY($1)', [staffIds]);
      await client.query('DELETE FROM payroll_items WHERE staff_id = ANY($1)', [staffIds]);
      await client.query('DELETE FROM staff WHERE id = ANY($1)', [staffIds]);
    }
    // Payroll runs left with zero items (all their items belonged to demo staff)
    await client.query(`
      DELETE FROM payroll_runs WHERE school_id=$1 AND id NOT IN (SELECT DISTINCT payroll_run_id FROM payroll_items WHERE payroll_run_id IS NOT NULL)
    `, [SCHOOL_ID]);
    await client.query("DELETE FROM users WHERE email IN ('superadmin@pebblescollege.edu.zm','teacher@pebblescollege.edu.zm','finance@pebblescollege.edu.zm') OR email LIKE '%.%@pebblescollege.edu.zm'");

    // Classes/subjects/grade levels created for the demo years — only remove
    // classes tied to the 2024/2025 demo academic years (2026 classes may
    // still be referenced by pre-existing hand-built demo data, leave those).
    await client.query(`
      DELETE FROM classes WHERE school_id=$1 AND academic_year_id IN (
        SELECT id FROM academic_years WHERE school_id=$1 AND name IN ('2024','2025')
      )
    `, [SCHOOL_ID]);
    await client.query(`DELETE FROM terms WHERE academic_year_id IN (SELECT id FROM academic_years WHERE school_id=$1 AND name IN ('2024','2025'))`, [SCHOOL_ID]);
    await client.query(`DELETE FROM academic_years WHERE school_id=$1 AND name IN ('2024','2025')`, [SCHOOL_ID]);

    await client.query('COMMIT');
    console.log(`[reset] Done. Removed ${studentIds.length} students, ${staffIds.length} staff, and their dependent records.`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(err => { console.error('[reset] Failed:', err); process.exit(1); });
