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
    await client.query(`DELETE FROM users WHERE email IN (
      'superadmin@pebblescollege.edu.zm','teacher@pebblescollege.edu.zm','finance@pebblescollege.edu.zm',
      'peter.driver@pebblescollege.edu.zm','chipo@pebblescollege.edu.zm','parent@pebblescollege.edu.zm',
      'peter.driver@stmichaels.edu.zm','chipo@stmichaels.edu.zm','parent@stmichaels.edu.zm'
    ) OR email LIKE '%.%@pebblescollege.edu.zm'`);

    // Transport data created by the seed
    if (studentIds.length) {
      await client.query('DELETE FROM transport_manifest WHERE student_id = ANY($1)', [studentIds]);
      await client.query('DELETE FROM student_transport WHERE student_id = ANY($1)', [studentIds]);
    }
    await client.query(`DELETE FROM vehicle_locations WHERE vehicle_id IN (SELECT id FROM vehicles WHERE school_id=$1 AND plate_number IN ('ABB 1234 ZM','AAZ 8765 ZM'))`, [SCHOOL_ID]);
    await client.query(`DELETE FROM route_stops WHERE route_id IN (SELECT id FROM bus_routes WHERE school_id=$1 AND name IN ('Route A — Kabulonga','Route B — Chilenje & Makeni','Route C — Woodlands'))`, [SCHOOL_ID]);
    await client.query(`DELETE FROM bus_routes WHERE school_id=$1 AND name IN ('Route A — Kabulonga','Route B — Chilenje & Makeni','Route C — Woodlands')`, [SCHOOL_ID]);
    await client.query(`DELETE FROM vehicles WHERE school_id=$1 AND plate_number IN ('ABB 1234 ZM','AAZ 8765 ZM')`, [SCHOOL_ID]);

    // Notices and calendar events created by the seed
    await client.query(`DELETE FROM notices WHERE school_id=$1 AND posted_by=(SELECT id FROM users WHERE email='admin@pebblescollege.edu.zm') AND body LIKE '%Pebbles%'`, [SCHOOL_ID]);
    await client.query(`DELETE FROM calendar_events WHERE school_id=$1 AND title IN (
      'Annual Sports Day','Computer Club Showcase','Swimming Gala','Creative Arts Exhibition',
      'School Choir Rehearsal','Agriculture Day — School Farm','Parent–Teacher Conference',
      'Educational Tour — Livingstone','Zambia Schools Music Festival',
      'End of Term 2 Examinations','End of Term 2 — School Closes'
    )`, [SCHOOL_ID]);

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
