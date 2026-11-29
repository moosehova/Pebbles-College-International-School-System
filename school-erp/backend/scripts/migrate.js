// Applies schema.sql to DATABASE_URL exactly once. Safe to run on every deploy —
// it checks for the 'users' table first and does nothing if the schema (and its
// seed data: the demo school, admin account, academic year, term) already exists.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { syncSchema } = require('./syncSchema');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('[migrate] No DATABASE_URL set, skipping.');
    return;
  }

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  });
  await client.connect();

  try {
    const check = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users'
      )
    `);
    if (check.rows[0].exists) {
      console.log('[migrate] Schema already present, skipping full apply.');
    } else {
      console.log('[migrate] No schema found — applying schema.sql...');
      const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
      await client.query(sql);
      console.log('[migrate] Done. Demo admin: admin@pebblescollege.edu.zm / Admin@1234');
    }

    // Incremental, idempotent patches for features added after the initial
    // schema.sql apply — safe to re-run on every deploy.
    await runPatches(client);

    // Auto-sync: detect and add any columns that are referenced in route code
    // but missing from the live DB. Runs after every deploy with zero manual steps.
    await syncSchema(client);
  } finally {
    await client.end();
  }
}

async function runPatches(client) {
  console.log('[migrate] Applying incremental patches...');

  // Add payroll allowance columns to staff table (were in INSERT but missing from schema).
  await client.query(`
    ALTER TABLE staff
      ADD COLUMN IF NOT EXISTS housing_allowance DECIMAL(10,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS transport_allowance DECIMAL(10,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS responsibility_allowance DECIMAL(10,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS nrc_number VARCHAR(30),
      ADD COLUMN IF NOT EXISTS bank_account VARCHAR(50),
      ADD COLUMN IF NOT EXISTS bank_name VARCHAR(100),
      ADD COLUMN IF NOT EXISTS employment_date DATE;
  `);

  // Add individual allowance breakdown columns to payroll_items so payslips show the split.
  await client.query(`
    ALTER TABLE payroll_items
      ADD COLUMN IF NOT EXISTS housing_allowance DECIMAL(10,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS transport_allowance DECIMAL(10,2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS responsibility_allowance DECIMAL(10,2) DEFAULT 0;
  `);

  // Add house column to students (school house / boarding house).
  await client.query(`
    ALTER TABLE students
      ADD COLUMN IF NOT EXISTS house VARCHAR(30);
  `);

  // Widen the role constraint (finance added; receptionist renamed to admin_officer).
  // DROP the old constraint first so the UPDATE can set admin_officer freely,
  // then re-ADD with the new allowed values. All three run in sequence in one call.
  // Drop the hardcoded role CHECK — roles are now managed via the roles table.
  // The UPDATE fixes any legacy 'receptionist' slugs left over from before the rename.
  await client.query(`
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    UPDATE users SET role = 'admin_officer' WHERE role = 'receptionist';
  `);
  // Flip the demo finance user from 'admin' to the real 'finance' role.
  await client.query(`
    UPDATE users SET role = 'finance' WHERE email = 'finance@pebblescollege.edu.zm' AND role = 'admin';
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS zra_settings (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE UNIQUE,
      vsdc_base_url VARCHAR(255),
      tpin VARCHAR(20),
      bhf_id VARCHAR(10) DEFAULT '000',
      dvc_srl_no VARCHAR(50),
      intrl_key VARCHAR(255),
      sign_key VARCHAR(255),
      cmc_key VARCHAR(255),
      last_sales_no INTEGER DEFAULT 0,
      item_registered BOOLEAN DEFAULT false,
      initialized_at TIMESTAMP,
      updated_at TIMESTAMP DEFAULT NOW()
    );
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_rcpt_no INTEGER;
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_intrl_data VARCHAR(255);
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_rcpt_sign VARCHAR(255);
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_sdc_id VARCHAR(50);
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_mrc_no VARCHAR(50);
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_qr_url TEXT;
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_synced_at TIMESTAMP;
    ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS zra_sync_error TEXT;

    CREATE TABLE IF NOT EXISTS calendar_events (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
      title VARCHAR(200) NOT NULL,
      description TEXT,
      event_date DATE NOT NULL,
      end_date DATE,
      type VARCHAR(20) DEFAULT 'other' CHECK (type IN ('holiday','exam','meeting','sports','event','other')),
      audience VARCHAR(20) DEFAULT 'all' CHECK (audience IN ('all','students','parents','staff','admin')),
      class_id UUID REFERENCES classes(id),
      created_by UUID REFERENCES users(id),
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_calendar_events_school_date ON calendar_events(school_id, event_date);

    CREATE TABLE IF NOT EXISTS vehicles (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
      plate_number VARCHAR(30) NOT NULL,
      capacity INTEGER DEFAULT 30,
      driver_user_id UUID REFERENCES users(id),
      driver_name VARCHAR(150),
      driver_phone VARCHAR(20),
      is_active BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS bus_routes (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
      vehicle_id UUID REFERENCES vehicles(id),
      name VARCHAR(150) NOT NULL,
      description TEXT,
      monthly_fee DECIMAL(10,2) DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS route_stops (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      route_id UUID REFERENCES bus_routes(id) ON DELETE CASCADE,
      name VARCHAR(150) NOT NULL,
      latitude DECIMAL(10,7),
      longitude DECIMAL(10,7),
      sequence_order INTEGER DEFAULT 0,
      pickup_time TIME
    );
    CREATE TABLE IF NOT EXISTS student_transport (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      student_id UUID REFERENCES students(id) ON DELETE CASCADE,
      route_id UUID REFERENCES bus_routes(id),
      stop_id UUID REFERENCES route_stops(id),
      is_active BOOLEAN DEFAULT true,
      UNIQUE(student_id)
    );
    CREATE TABLE IF NOT EXISTS transport_manifest (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      route_id UUID REFERENCES bus_routes(id) ON DELETE CASCADE,
      student_id UUID REFERENCES students(id) ON DELETE CASCADE,
      date DATE NOT NULL DEFAULT CURRENT_DATE,
      boarded_at TIMESTAMP,
      dropped_at TIMESTAMP,
      marked_by UUID REFERENCES users(id),
      UNIQUE(student_id, date)
    );
    CREATE TABLE IF NOT EXISTS vehicle_locations (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
      latitude DECIMAL(10,7) NOT NULL,
      longitude DECIMAL(10,7) NOT NULL,
      recorded_at TIMESTAMP DEFAULT NOW()
    );

    ALTER TABLE students ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP;
    ALTER TABLE students ADD COLUMN IF NOT EXISTS blood_type VARCHAR(5);
    ALTER TABLE students ADD COLUMN IF NOT EXISTS allergies TEXT;
    ALTER TABLE students ADD COLUMN IF NOT EXISTS medical_conditions TEXT;
    ALTER TABLE students ADD COLUMN IF NOT EXISTS medications TEXT;
    ALTER TABLE students ADD COLUMN IF NOT EXISTS emergency_contact_name VARCHAR(150);
    ALTER TABLE students ADD COLUMN IF NOT EXISTS emergency_contact_phone VARCHAR(20);
    ALTER TABLE students ADD COLUMN IF NOT EXISTS medical_notes TEXT;
    ALTER TABLE students ADD COLUMN IF NOT EXISTS house VARCHAR(30);

    ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS insurance_expiry DATE;
    ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS road_tax_expiry DATE;
    ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS last_service_date DATE;
    ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS next_service_date DATE;

    ALTER TABLE book_loans ADD COLUMN IF NOT EXISTS returned_condition VARCHAR(20) DEFAULT 'good';

    CREATE TABLE IF NOT EXISTS audit_logs (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id),
      user_email VARCHAR(150),
      action VARCHAR(50) NOT NULL,
      entity_type VARCHAR(50) NOT NULL,
      entity_id UUID,
      entity_label VARCHAR(200),
      before_data JSONB,
      after_data JSONB,
      ip_address VARCHAR(64),
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_school_date ON audit_logs(school_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);

    CREATE TABLE IF NOT EXISTS payroll_statutory_config (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
      year INTEGER NOT NULL,
      napsa_rate DECIMAL(5,4) NOT NULL DEFAULT 0.05,
      napsa_ceiling DECIMAL(10,2) NOT NULL,
      paye_bands JSONB NOT NULL,
      notes TEXT,
      updated_by UUID REFERENCES users(id),
      updated_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(school_id, year)
    );
  `);

  // Seed a current-year statutory config for every school that doesn't have
  // one yet, using the best externally-verified 2026 ZRA/NAPSA figures at
  // the time this was written. These are NOT guaranteed current — an admin
  // should confirm them against the latest ZRA gazette from the Payroll
  // Settings screen.
  const currentYear = new Date().getFullYear();
  await client.query(`
    INSERT INTO payroll_statutory_config (school_id, year, napsa_rate, napsa_ceiling, paye_bands, notes)
    SELECT id, $1, 0.05, 1861.80,
      '[{"upTo":5100,"rate":0},{"upTo":7100,"rate":0.20},{"upTo":9200,"rate":0.30},{"upTo":null,"rate":0.37}]'::jsonb,
      'Auto-seeded default — verify against the current ZRA PAYE gazette before relying on this for real payroll.'
    FROM schools
    ON CONFLICT (school_id, year) DO NOTHING
  `, [currentYear]);

  await client.query(`
    CREATE TABLE IF NOT EXISTS homework (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
      class_id UUID REFERENCES classes(id) ON DELETE CASCADE,
      subject_id UUID REFERENCES subjects(id),
      term_id UUID REFERENCES terms(id),
      staff_id UUID REFERENCES staff(id),
      title VARCHAR(200) NOT NULL,
      description TEXT,
      type VARCHAR(30) DEFAULT 'homework',
      due_date DATE,
      status VARCHAR(20) DEFAULT 'active',
      attachment_url TEXT,
      attachment_name TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_homework_school ON homework(school_id);
    CREATE INDEX IF NOT EXISTS idx_homework_class_term ON homework(class_id, term_id);

    CREATE TABLE IF NOT EXISTS homework_submissions (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      homework_id UUID REFERENCES homework(id) ON DELETE CASCADE,
      student_id UUID REFERENCES students(id) ON DELETE CASCADE,
      status VARCHAR(20) DEFAULT 'not_submitted',
      submission_note TEXT,
      teacher_comment TEXT,
      submitted_at TIMESTAMP,
      reviewed_at TIMESTAMP,
      UNIQUE(homework_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_hw_submissions_homework ON homework_submissions(homework_id);
    CREATE INDEX IF NOT EXISTS idx_hw_submissions_student ON homework_submissions(student_id);
  `);

  // Add name/phone fields to users for the User Management page.
  await client.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name VARCHAR(80);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name  VARCHAR(80);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS phone      VARCHAR(30);
  `);

  // Ensure homework columns added after initial table creation exist on old DBs.
  await client.query(`
    ALTER TABLE homework ADD COLUMN IF NOT EXISTS attachment_url  TEXT;
    ALTER TABLE homework ADD COLUMN IF NOT EXISTS attachment_name TEXT;
  `);

  // Ensure the unique constraint exists — CREATE TABLE IF NOT EXISTS is a no-op
  // on existing tables so the constraint may be missing on older deployments.
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'homework_submissions'::regclass
          AND contype = 'u'
          AND conname LIKE '%homework_id%student_id%'
      ) THEN
        ALTER TABLE homework_submissions
          ADD CONSTRAINT homework_submissions_homework_id_student_id_key
          UNIQUE (homework_id, student_id);
      END IF;
    END $$;
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS role_permissions (
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
      role VARCHAR(30) NOT NULL,
      config JSONB NOT NULL DEFAULT '{}',
      PRIMARY KEY (school_id, role)
    );
  `);

  // Dynamic roles table — replaces the hardcoded CHECK constraint.
  // base_portal determines which frontend portal (/admin, /teacher, etc.) the role maps to.
  // is_system rows are seeded automatically and cannot be deleted from the UI.
  await client.query(`
    CREATE TABLE IF NOT EXISTS roles (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
      slug VARCHAR(50) NOT NULL,
      label VARCHAR(100) NOT NULL,
      base_portal VARCHAR(20) NOT NULL,
      is_system BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(school_id, slug)
    );
  `);

  // Seed the 9 system roles for every school that doesn't have them yet.
  await client.query(`
    INSERT INTO roles (school_id, slug, label, base_portal, is_system)
    SELECT s.id, r.slug, r.label, r.base_portal, true
    FROM schools s
    CROSS JOIN (VALUES
      ('super_admin',   'Super Admin',      'admin'),
      ('admin',         'Principal / Admin', 'admin'),
      ('admin_officer', 'College Manager',  'admin'),
      ('teacher',       'Teacher',          'teacher'),
      ('parent',        'Parent',           'parent'),
      ('student',       'Student',          'student'),
      ('driver',        'Driver',           'driver'),
      ('librarian',     'Librarian',        'librarian'),
      ('finance',       'Finance Officer',  'finance')
    ) AS r(slug, label, base_portal)
    ON CONFLICT (school_id, slug) DO NOTHING;
  `);

  // Bank details + payment instructions for invoice PDFs
  await client.query(`
    ALTER TABLE schools ADD COLUMN IF NOT EXISTS bank_name VARCHAR(100);
    ALTER TABLE schools ADD COLUMN IF NOT EXISTS bank_account VARCHAR(50);
    ALTER TABLE schools ADD COLUMN IF NOT EXISTS bank_branch VARCHAR(100);
    ALTER TABLE schools ADD COLUMN IF NOT EXISTS swift_code VARCHAR(20);
    ALTER TABLE schools ADD COLUMN IF NOT EXISTS mobile_money VARCHAR(100);
    ALTER TABLE schools ADD COLUMN IF NOT EXISTS payment_instructions TEXT;
  `);

  // Invoice line items — allows multiple fee types per invoice (e.g. Tuition + Transport + Lunch)
  await client.query(`
    CREATE TABLE IF NOT EXISTS fee_invoice_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      invoice_id UUID NOT NULL REFERENCES fee_invoices(id) ON DELETE CASCADE,
      description VARCHAR(200) NOT NULL,
      amount NUMERIC(12,2) NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // ── Maintenance & Logistics ────────────────────────────────────────────────
  await client.query(`
    CREATE TABLE IF NOT EXISTS maintenance_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      title VARCHAR(200) NOT NULL,
      description TEXT,
      location VARCHAR(200),
      category VARCHAR(50) NOT NULL DEFAULT 'general',
      priority VARCHAR(20) NOT NULL DEFAULT 'normal',
      status VARCHAR(30) NOT NULL DEFAULT 'open',
      reported_by UUID REFERENCES users(id),
      assigned_to UUID REFERENCES users(id),
      contractor_name VARCHAR(150),
      contractor_phone VARCHAR(30),
      estimated_cost NUMERIC(12,2),
      actual_cost NUMERIC(12,2),
      notes TEXT,
      resolved_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS maintenance_comments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      request_id UUID NOT NULL REFERENCES maintenance_requests(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id),
      comment TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS assets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      asset_number VARCHAR(50),
      name VARCHAR(200) NOT NULL,
      category VARCHAR(50) NOT NULL DEFAULT 'other',
      description TEXT,
      serial_number VARCHAR(100),
      brand VARCHAR(100),
      model VARCHAR(100),
      location VARCHAR(200),
      assigned_to UUID REFERENCES staff(id),
      condition VARCHAR(20) NOT NULL DEFAULT 'good',
      purchase_date DATE,
      purchase_price NUMERIC(12,2),
      supplier VARCHAR(150),
      warranty_expiry DATE,
      is_active BOOLEAN NOT NULL DEFAULT true,
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS store_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      item_code VARCHAR(50),
      name VARCHAR(200) NOT NULL,
      category VARCHAR(50) NOT NULL DEFAULT 'stationery',
      unit VARCHAR(30) NOT NULL DEFAULT 'piece',
      quantity_in_stock NUMERIC(10,2) NOT NULL DEFAULT 0,
      reorder_level NUMERIC(10,2) NOT NULL DEFAULT 0,
      unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
      location VARCHAR(100),
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS store_transactions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      item_id UUID NOT NULL REFERENCES store_items(id),
      type VARCHAR(10) NOT NULL CHECK (type IN ('in','out')),
      quantity NUMERIC(10,2) NOT NULL,
      reference VARCHAR(150),
      notes TEXT,
      issued_to VARCHAR(150),
      recorded_by UUID REFERENCES users(id),
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS purchase_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      title VARCHAR(200) NOT NULL,
      requested_by UUID REFERENCES users(id),
      department VARCHAR(100),
      status VARCHAR(30) NOT NULL DEFAULT 'pending',
      total_estimated NUMERIC(12,2),
      approved_by UUID REFERENCES users(id),
      approved_at TIMESTAMP,
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS purchase_request_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      request_id UUID NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
      description VARCHAR(200) NOT NULL,
      quantity NUMERIC(10,2) NOT NULL DEFAULT 1,
      unit VARCHAR(30),
      estimated_unit_cost NUMERIC(12,2),
      sort_order INTEGER NOT NULL DEFAULT 0
    );
  `);

  // Staff internal chat (direct messages)
  await client.query(`
    CREATE TABLE IF NOT EXISTS staff_chat_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      from_user_id UUID NOT NULL REFERENCES users(id),
      to_user_id UUID NOT NULL REFERENCES users(id),
      body TEXT NOT NULL,
      is_read BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_staff_chat_school ON staff_chat_messages(school_id);
    CREATE INDEX IF NOT EXISTS idx_staff_chat_thread ON staff_chat_messages(school_id, from_user_id, to_user_id);
  `);

  // Group chat channels
  await client.query(`
    CREATE TABLE IF NOT EXISTS chat_groups (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      name VARCHAR(100) NOT NULL,
      description TEXT,
      access TEXT NOT NULL DEFAULT 'staff',
      created_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(school_id, name)
    );

    CREATE TABLE IF NOT EXISTS chat_group_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      group_id UUID NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
      from_user_id UUID NOT NULL REFERENCES users(id),
      body TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_group_msg_group ON chat_group_messages(group_id, created_at);

    CREATE TABLE IF NOT EXISTS chat_group_reads (
      group_id UUID NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id),
      last_read_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (group_id, user_id)
    );
  `);

  // Chat message enhancements: reply + attachments + reactions
  await client.query(`
    ALTER TABLE staff_chat_messages ADD COLUMN IF NOT EXISTS reply_to_id UUID REFERENCES staff_chat_messages(id);
    ALTER TABLE staff_chat_messages ADD COLUMN IF NOT EXISTS attachment_url TEXT;
    ALTER TABLE staff_chat_messages ADD COLUMN IF NOT EXISTS attachment_name TEXT;

    ALTER TABLE chat_group_messages ADD COLUMN IF NOT EXISTS reply_to_id UUID REFERENCES chat_group_messages(id);
    ALTER TABLE chat_group_messages ADD COLUMN IF NOT EXISTS attachment_url TEXT;
    ALTER TABLE chat_group_messages ADD COLUMN IF NOT EXISTS attachment_name TEXT;

    CREATE TABLE IF NOT EXISTS chat_reactions (
      message_id UUID NOT NULL,
      message_type VARCHAR(10) NOT NULL CHECK (message_type IN ('dm','group')),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji VARCHAR(10) NOT NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (message_id, user_id, emoji)
    );
  `);

  // Seed the two default groups for every school that doesn't have them yet
  const schoolRows = await client.query('SELECT id FROM schools');
  for (const { id: schoolId } of schoolRows.rows) {
    await client.query(`
      INSERT INTO chat_groups (school_id, name, description, access)
      VALUES
        ($1, 'All Staff',       'Internal channel for all staff members', 'staff'),
        ($1, 'Parents & Staff', 'Channel for parents and staff to communicate', 'staff_parents')
      ON CONFLICT (school_id, name) DO NOTHING
    `, [schoolId]);
  }

  // Document issuance — stable QR-backed identity for invoices, receipts, payslips
  await client.query(`
    CREATE TABLE IF NOT EXISTS document_issuances (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      document_type VARCHAR(20) NOT NULL CHECK (document_type IN ('invoice','receipt','payslip')),
      source_id UUID NOT NULL,
      document_number VARCHAR(50) NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      issued_by UUID REFERENCES users(id),
      token TEXT NOT NULL UNIQUE,
      snapshot JSONB NOT NULL DEFAULT '{}',
      status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','revoked')),
      superseded_by UUID REFERENCES document_issuances(id),
      UNIQUE (school_id, document_type, source_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_document_issuances_token ON document_issuances(token);
  `);


  // Correct legacy first-contract backfills that used the migration date instead
  // of the employee's original hire date. Restrict this to the employee's only
  // contract row, when effective_from equals its insertion date. Never rewrite
  // contract history where another version exists or where an approved payroll
  // period would be affected. Keep an audit entry for every repair.
  const initialContractRepairs = await client.query(`
    WITH candidates AS (
      SELECT
        sc.id,
        sc.school_id,
        sc.staff_id,
        sc.created_by,
        to_jsonb(sc) AS previous_contract,
        to_jsonb(sc) || jsonb_build_object('effective_from', s.employment_date) AS corrected_contract
      FROM staff_contracts sc
      JOIN staff s ON s.id=sc.staff_id AND s.school_id=sc.school_id
      WHERE sc.is_current=true
        AND s.employment_date IS NOT NULL
        AND sc.effective_from=sc.created_at::date
        AND sc.effective_from<>s.employment_date
        AND (
          SELECT COUNT(*)
          FROM staff_contracts history
          WHERE history.school_id=sc.school_id AND history.staff_id=sc.staff_id
        )=1
        AND NOT EXISTS (
          SELECT 1
          FROM payroll_runs pr
          WHERE pr.school_id=sc.school_id
            AND pr.status IN ('processed','paid')
            AND make_date(pr.year,pr.month,1) >= date_trunc('month',s.employment_date)::date
            AND make_date(pr.year,pr.month,1) < date_trunc('month',sc.effective_from)::date
        )
    )
    INSERT INTO staff_contract_audit
      (school_id, staff_id, staff_contract_id, previous_contract, new_contract, reason, changed_by)
    SELECT
      school_id,
      staff_id,
      id,
      previous_contract,
      corrected_contract,
      'Data repair: initial contract effective date aligned with the original employment date to correct payroll proration.',
      created_by
    FROM candidates
  `);

  const repairedContractDates = await client.query(`
    UPDATE staff_contracts sc
    SET effective_from=s.employment_date, updated_at=NOW()
    FROM staff s
    WHERE s.id=sc.staff_id
      AND s.school_id=sc.school_id
      AND sc.is_current=true
      AND s.employment_date IS NOT NULL
      AND sc.effective_from=sc.created_at::date
      AND sc.effective_from<>s.employment_date
      AND (
        SELECT COUNT(*)
        FROM staff_contracts history
        WHERE history.school_id=sc.school_id AND history.staff_id=sc.staff_id
      )=1
      AND NOT EXISTS (
        SELECT 1
        FROM payroll_runs pr
        WHERE pr.school_id=sc.school_id
          AND pr.status IN ('processed','paid')
          AND make_date(pr.year,pr.month,1) >= date_trunc('month',s.employment_date)::date
          AND make_date(pr.year,pr.month,1) < date_trunc('month',sc.effective_from)::date
      )
  `);
  if (repairedContractDates.rowCount) {
    console.log(`[migrate] Repaired ${repairedContractDates.rowCount} initial staff contract date(s) using original employment dates.`);
  }

  console.log('[migrate] Patches applied.');
}

main().catch(err => {
  console.error('[migrate] Failed:', err);
  process.exit(1);
});
