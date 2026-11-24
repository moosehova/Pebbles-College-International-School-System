// One-shot production wipe. Run via deploy-setup.js when TRUNCATE_DEMO=true.
// Removes all demo data, keeps only super_admin accounts.
require('dotenv').config();
const { Client } = require('pg');
const { assertExpectedDatabaseHost } = require('../src/config/dbGuard');

async function main() {
  // Destructive: fail closed BEFORE connecting if EXPECTED_DATABASE_HOST is set and differs.
  assertExpectedDatabaseHost();
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  await client.query(`
    TRUNCATE TABLE
      grades, attendance_records, fee_payments, fee_invoices, fee_structures,
      enrollments, admissions, parent_student_links, parents, students,
      assessments, timetable_slots, payroll_items, payroll_runs,
      staff_attendance, staff_documents, staff_records, staff,
      transport_manifest, student_transport, route_stops, bus_routes, vehicles,
      book_loans, books, leave_requests, notices, calendar_events,
      expenses, journal_lines, journal_entries, accounts, audit_logs,
      messages, classes, subjects, grade_levels, terms, academic_years
    CASCADE
  `);
  await client.query(`DELETE FROM users WHERE role != 'super_admin'`);
  const { rows } = await client.query(`SELECT COUNT(*) AS remaining FROM users`);
  console.log(`[truncate] Done — ${rows[0].remaining} super_admin account(s) kept.`);
  await client.end();
}

main().catch(err => { console.error('[truncate] Failed:', err.message); process.exit(1); });
