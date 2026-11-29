-- =====================================================
-- SCHOOL ERP DATABASE SCHEMA
-- PostgreSQL
-- =====================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ── SCHOOLS (Multi-tenant) ──────────────────────────
CREATE TABLE schools (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(200) NOT NULL,
  address TEXT,
  phone VARCHAR(20),
  email VARCHAR(100),
  logo_url TEXT,
  latitude DECIMAL(10,7),
  longitude DECIMAL(10,7),
  geofence_radius_m INTEGER DEFAULT 250,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── USERS & AUTH ────────────────────────────────────
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  email VARCHAR(100) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('super_admin','admin','teacher','parent','student','driver','admin_officer','librarian','finance')),
  is_active BOOLEAN DEFAULT true,
  last_login TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── PASSWORD RESETS ─────────────────────────────────
CREATE TABLE password_resets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  used_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── ACADEMIC YEARS & TERMS ──────────────────────────
CREATE TABLE academic_years (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  name VARCHAR(50) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_current BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE terms (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  academic_year_id UUID REFERENCES academic_years(id) ON DELETE CASCADE,
  name VARCHAR(50) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_current BOOLEAN DEFAULT false
);

-- ── GRADES & CLASSES ────────────────────────────────
CREATE TABLE grade_levels (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  name VARCHAR(50) NOT NULL,
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE classes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  grade_level_id UUID REFERENCES grade_levels(id),
  name VARCHAR(50) NOT NULL,
  academic_year_id UUID REFERENCES academic_years(id),
  capacity INTEGER DEFAULT 40,
  created_at TIMESTAMP DEFAULT NOW()
  -- form_teacher_id added below via ALTER, once the staff table (which it
  -- references) exists — see "── FORM TEACHER LINK ──" further down.
);

-- ── SUBJECTS ────────────────────────────────────────
CREATE TABLE subjects (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(20),
  department VARCHAR(100)
);

-- ── STAFF ───────────────────────────────────────────
CREATE TABLE staff (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  staff_number VARCHAR(30) UNIQUE,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  gender VARCHAR(10),
  date_of_birth DATE,
  phone VARCHAR(20),
  address TEXT,
  department VARCHAR(100),
  position VARCHAR(100),
  employment_date DATE,
  employment_type VARCHAR(20) DEFAULT 'permanent',
  basic_salary DECIMAL(10,2),
  nrc_number VARCHAR(30),
  ssn_number VARCHAR(50),
  nhima_number VARCHAR(50),
  tpin VARCHAR(30),
  bank_account VARCHAR(50),
  bank_name VARCHAR(100),
  bank_branch VARCHAR(100),
  bank_branch_code VARCHAR(30),
  bank_sort_code VARCHAR(30),
  payment_method VARCHAR(20) NOT NULL DEFAULT 'BANK' CHECK (payment_method IN ('BANK', 'MOBILE_MONEY')),
  mobile_money_provider VARCHAR(40) CHECK (mobile_money_provider IS NULL OR mobile_money_provider IN ('AIRTEL_MONEY', 'MTN_MOBILE_MONEY', 'ZAMTEL_KWACHA', 'OTHER')),
  mobile_money_provider_other VARCHAR(80),
  mobile_money_number VARCHAR(30),
  lunch_allowance DECIMAL(12,2) NOT NULL DEFAULT 0,
  children_bus_care_allowance DECIMAL(12,2) NOT NULL DEFAULT 0,
  gratuity_opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
  photo_url TEXT,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW(),
  CONSTRAINT staff_payout_destination_check CHECK (
    (payment_method = 'BANK'
      AND mobile_money_provider IS NULL
      AND mobile_money_provider_other IS NULL
      AND mobile_money_number IS NULL)
    OR
    (payment_method = 'MOBILE_MONEY'
      AND bank_name IS NULL AND bank_account IS NULL
      AND bank_branch IS NULL AND bank_branch_code IS NULL AND bank_sort_code IS NULL
      AND mobile_money_provider IS NOT NULL AND mobile_money_number IS NOT NULL
      AND (mobile_money_provider <> 'OTHER' OR NULLIF(BTRIM(mobile_money_provider_other), '') IS NOT NULL))
  )
);

-- ── FORM TEACHER LINK ────────────────────────────────
ALTER TABLE classes ADD COLUMN form_teacher_id UUID REFERENCES staff(id);

-- ── STUDENTS ────────────────────────────────────────
CREATE TABLE students (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  student_number VARCHAR(30) UNIQUE,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  gender VARCHAR(10),
  date_of_birth DATE,
  address TEXT,
  photo_url TEXT,
  admission_date DATE,
  is_active BOOLEAN DEFAULT true,
  archived_at TIMESTAMP,
  blood_type VARCHAR(5),
  allergies TEXT,
  medical_conditions TEXT,
  medications TEXT,
  emergency_contact_name VARCHAR(150),
  emergency_contact_phone VARCHAR(20),
  medical_notes TEXT,
  house VARCHAR(30),
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE enrollments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID REFERENCES students(id),
  class_id UUID REFERENCES classes(id),
  academic_year_id UUID REFERENCES academic_years(id),
  term_id UUID REFERENCES terms(id),
  enrollment_date DATE DEFAULT CURRENT_DATE,
  status VARCHAR(20) DEFAULT 'active',
  UNIQUE(student_id, class_id, academic_year_id)
);

-- ── PARENTS ─────────────────────────────────────────
CREATE TABLE parents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  phone VARCHAR(20),
  email VARCHAR(100),
  address TEXT,
  relationship VARCHAR(30) DEFAULT 'parent',
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE parent_student_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  parent_id UUID REFERENCES parents(id),
  student_id UUID REFERENCES students(id),
  relationship VARCHAR(30) DEFAULT 'parent',
  is_primary BOOLEAN DEFAULT false,
  UNIQUE(parent_id, student_id)
);

-- ── TIMETABLE ───────────────────────────────────────
CREATE TABLE timetable_slots (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  class_id UUID REFERENCES classes(id),
  subject_id UUID REFERENCES subjects(id),
  staff_id UUID REFERENCES staff(id),
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 1 AND 5),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  room VARCHAR(50),
  term_id UUID REFERENCES terms(id)
);

-- ── HR: LEAVE MANAGEMENT ─────────────────────────────
CREATE TABLE leave_types (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  days_per_year INTEGER NOT NULL DEFAULT 0,
  is_paid BOOLEAN DEFAULT true
);

CREATE TABLE leave_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  staff_id UUID REFERENCES staff(id) ON DELETE CASCADE,
  leave_type_id UUID REFERENCES leave_types(id),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  days INTEGER NOT NULL,
  reason TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── HR: STAFF DOCUMENTS ──────────────────────────────
CREATE TABLE staff_documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  staff_id UUID REFERENCES staff(id) ON DELETE CASCADE,
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  doc_type VARCHAR(30) NOT NULL DEFAULT 'other' CHECK (doc_type IN ('contract','certificate','id','other')),
  file_url TEXT NOT NULL,
  uploaded_by UUID REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── HR: DISCIPLINARY & PERFORMANCE RECORDS ───────────
CREATE TABLE staff_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  staff_id UUID REFERENCES staff(id) ON DELETE CASCADE,
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  record_type VARCHAR(20) NOT NULL CHECK (record_type IN ('disciplinary','performance','commendation')),
  title VARCHAR(200) NOT NULL,
  description TEXT,
  record_date DATE NOT NULL DEFAULT CURRENT_DATE,
  recorded_by UUID REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── ACCOUNTS: EXPENSES ────────────────────────────────
CREATE TABLE expense_categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL
);

CREATE TABLE expenses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  category_id UUID REFERENCES expense_categories(id),
  description VARCHAR(255) NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method VARCHAR(30),
  receipt_url TEXT,
  recorded_by UUID REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── ACCOUNTS: CHART OF ACCOUNTS & GENERAL LEDGER ─────
CREATE TABLE accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  code VARCHAR(20) NOT NULL,
  name VARCHAR(150) NOT NULL,
  account_type VARCHAR(20) NOT NULL CHECK (account_type IN ('asset','liability','equity','income','expense')),
  is_active BOOLEAN DEFAULT true,
  UNIQUE(school_id, code)
);

CREATE TABLE journal_entries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  reference VARCHAR(100),
  description TEXT NOT NULL,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE journal_lines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_id UUID REFERENCES accounts(id),
  debit DECIMAL(12,2) NOT NULL DEFAULT 0,
  credit DECIMAL(12,2) NOT NULL DEFAULT 0,
  description VARCHAR(255)
);

-- ── TRANSPORT (fleet, routes, live GPS tracking) ─────
CREATE TABLE vehicles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  plate_number VARCHAR(30) NOT NULL,
  capacity INTEGER DEFAULT 30,
  driver_user_id UUID REFERENCES users(id),
  driver_name VARCHAR(150),
  driver_phone VARCHAR(20),
  is_active BOOLEAN DEFAULT true,
  insurance_expiry DATE,
  road_tax_expiry DATE,
  last_service_date DATE,
  next_service_date DATE,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE bus_routes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES vehicles(id),
  name VARCHAR(150) NOT NULL,
  description TEXT,
  monthly_fee DECIMAL(10,2) DEFAULT 0,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE route_stops (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  route_id UUID REFERENCES bus_routes(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  latitude DECIMAL(10,7),
  longitude DECIMAL(10,7),
  sequence_order INTEGER DEFAULT 0,
  pickup_time TIME
);

CREATE TABLE student_transport (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID REFERENCES students(id) ON DELETE CASCADE,
  route_id UUID REFERENCES bus_routes(id),
  stop_id UUID REFERENCES route_stops(id),
  is_active BOOLEAN DEFAULT true,
  UNIQUE(student_id)
);

CREATE TABLE transport_manifest (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  route_id UUID REFERENCES bus_routes(id) ON DELETE CASCADE,
  student_id UUID REFERENCES students(id) ON DELETE CASCADE,
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  boarded_at TIMESTAMP,
  dropped_at TIMESTAMP,
  marked_by UUID REFERENCES users(id),
  UNIQUE(student_id, date)
);

CREATE TABLE vehicle_locations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  latitude DECIMAL(10,7) NOT NULL,
  longitude DECIMAL(10,7) NOT NULL,
  recorded_at TIMESTAMP DEFAULT NOW()
);

-- ── STAFF ATTENDANCE (geo-verified check-in/out) ─────
CREATE TABLE staff_attendance (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  staff_id UUID REFERENCES staff(id) ON DELETE CASCADE,
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  check_in_at TIMESTAMP,
  check_in_lat DECIMAL(10,7),
  check_in_lng DECIMAL(10,7),
  check_in_distance_m INTEGER,
  check_in_within_geofence BOOLEAN,
  check_out_at TIMESTAMP,
  check_out_lat DECIMAL(10,7),
  check_out_lng DECIMAL(10,7),
  check_out_distance_m INTEGER,
  check_out_within_geofence BOOLEAN,
  status VARCHAR(10) NOT NULL DEFAULT 'present' CHECK (status IN ('present','late')),
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(staff_id, date)
);

-- ── ATTENDANCE ──────────────────────────────────────
CREATE TABLE attendance_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID REFERENCES students(id),
  class_id UUID REFERENCES classes(id),
  date DATE NOT NULL,
  status VARCHAR(10) NOT NULL CHECK (status IN ('present','absent','late','excused')),
  marked_by UUID REFERENCES users(id),
  notes TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(student_id, date)
);

-- ── ASSESSMENTS & GRADES ─────────────────────────────
CREATE TABLE assessments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  class_id UUID REFERENCES classes(id),
  subject_id UUID REFERENCES subjects(id),
  staff_id UUID REFERENCES staff(id),
  term_id UUID REFERENCES terms(id),
  title VARCHAR(200) NOT NULL,
  type VARCHAR(30) NOT NULL CHECK (type IN ('test','exam','assignment','practical','cat')),
  max_score DECIMAL(6,2) NOT NULL,
  weight DECIMAL(5,2) DEFAULT 100,
  date DATE,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE grades (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  assessment_id UUID REFERENCES assessments(id),
  student_id UUID REFERENCES students(id),
  score DECIMAL(6,2),
  remarks TEXT,
  graded_by UUID REFERENCES users(id),
  graded_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(assessment_id, student_id)
);

-- ── FEES ────────────────────────────────────────────
CREATE TABLE fee_structures (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  grade_level_id UUID REFERENCES grade_levels(id),
  term_id UUID REFERENCES terms(id),
  fee_type VARCHAR(50) NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  is_mandatory BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE fee_invoices (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id UUID REFERENCES students(id),
  term_id UUID REFERENCES terms(id),
  fee_type VARCHAR(50) NOT NULL,
  amount_due DECIMAL(10,2) NOT NULL,
  amount_paid DECIMAL(10,2) DEFAULT 0,
  due_date DATE,
  status VARCHAR(20) DEFAULT 'unpaid' CHECK (status IN ('unpaid','partial','paid','waived')),
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE fee_payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  invoice_id UUID REFERENCES fee_invoices(id),
  student_id UUID REFERENCES students(id),
  amount DECIMAL(10,2) NOT NULL,
  payment_method VARCHAR(30) NOT NULL,
  reference_number VARCHAR(100),
  received_by UUID REFERENCES users(id),
  payment_date TIMESTAMP DEFAULT NOW(),
  notes TEXT,
  zra_rcpt_no INTEGER,
  zra_intrl_data VARCHAR(255),
  zra_rcpt_sign VARCHAR(255),
  zra_sdc_id VARCHAR(50),
  zra_mrc_no VARCHAR(50),
  zra_qr_url TEXT,
  zra_synced_at TIMESTAMP,
  zra_sync_error TEXT
);

-- ── ZRA SMART INVOICE (VSDC) ────────────────────────
CREATE TABLE zra_settings (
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

-- ── PAYROLL ─────────────────────────────────────────
-- One row per school per tax year — lets NAPSA/PAYE rates be corrected as ZRA
-- updates them without a code deploy. paye_bands is an array of
-- {upTo: number|null, rate: number} evaluated in order (null = no upper bound).
CREATE TABLE payroll_statutory_config (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  napsa_rate DECIMAL(5,4) NOT NULL DEFAULT 0.05,
  napsa_ceiling DECIMAL(10,2) NOT NULL,
  napsa_earnings_ceiling DECIMAL(10,2) NOT NULL DEFAULT 37236.00,
  nhima_rate DECIMAL(5,4) NOT NULL DEFAULT 0.01,
  nhima_basis VARCHAR(10) NOT NULL DEFAULT 'BASIC' CHECK (nhima_basis IN ('BASIC', 'GROSS')),
  sdl_rate DECIMAL(5,4) NOT NULL DEFAULT 0.0050,
  effective_from DATE,
  is_provisional BOOLEAN NOT NULL DEFAULT FALSE,
  paye_bands JSONB NOT NULL,
  notes TEXT,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(school_id, year)
);

CREATE TABLE payroll_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  month INTEGER NOT NULL,
  year INTEGER NOT NULL,
  status VARCHAR(20) DEFAULT 'draft' CHECK (status IN ('draft','processed','paid')),
  processed_by UUID REFERENCES users(id),
  processed_at TIMESTAMP,
  statutory_config_snapshot JSONB,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(school_id, month, year)
);

CREATE TABLE payroll_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  payroll_run_id UUID REFERENCES payroll_runs(id),
  staff_id UUID REFERENCES staff(id),
  basic_salary DECIMAL(10,2) NOT NULL,
  allowances DECIMAL(10,2) DEFAULT 0,
  gross_salary DECIMAL(10,2) NOT NULL,
  bonus DECIMAL(12,2) NOT NULL DEFAULT 0,
  overtime DECIMAL(12,2) NOT NULL DEFAULT 0,
  commission DECIMAL(12,2) NOT NULL DEFAULT 0,
  leave_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
  fees DECIMAL(12,2) NOT NULL DEFAULT 0,
  other_taxable_emoluments DECIMAL(12,2) NOT NULL DEFAULT 0,
  lunch_allowance DECIMAL(12,2) NOT NULL DEFAULT 0,
  children_bus_care_allowance DECIMAL(12,2) NOT NULL DEFAULT 0,
  gratuity DECIMAL(12,2) NOT NULL DEFAULT 0,
  gratuity_accrual DECIMAL(12,2) NOT NULL DEFAULT 0,
  contract_units DECIMAL(10,2) NOT NULL DEFAULT 0,
  contract_unit_rate DECIMAL(12,2) NOT NULL DEFAULT 0,
  contract_unit_label VARCHAR(32) NOT NULL DEFAULT 'unit',
  variable_earnings_total DECIMAL(12,2) NOT NULL DEFAULT 0,
  napsa_employee DECIMAL(10,2) DEFAULT 0,
  napsa_employer DECIMAL(10,2) DEFAULT 0,
  nhima_employee DECIMAL(10,2) NOT NULL DEFAULT 0,
  nhima_employer DECIMAL(10,2) NOT NULL DEFAULT 0,
  paye_tax DECIMAL(10,2) DEFAULT 0,
  employer_sdl DECIMAL(10,2) NOT NULL DEFAULT 0,
  total_employee_deductions DECIMAL(10,2) NOT NULL DEFAULT 0,
  total_employer_statutory DECIMAL(10,2) NOT NULL DEFAULT 0,
  total_cost_to_company DECIMAL(12,2) NOT NULL DEFAULT 0,
  other_deductions DECIMAL(10,2) DEFAULT 0,
  insufficient_pay BOOLEAN NOT NULL DEFAULT FALSE,
  net_salary DECIMAL(10,2) NOT NULL,
  status VARCHAR(20) DEFAULT 'pending'
);

CREATE TABLE payroll_variable_earnings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
  year SMALLINT NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  bonus DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  overtime DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (overtime >= 0),
  commission DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (commission >= 0),
  leave_pay DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (leave_pay >= 0),
  fees DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (fees >= 0),
  other_taxable_emoluments DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (other_taxable_emoluments >= 0),
  gratuity DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (gratuity >= 0),
  gratuity_accrual DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (gratuity_accrual >= 0),
  contract_units DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (contract_units >= 0),
  contract_unit_rate DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (contract_unit_rate >= 0),
  notes VARCHAR(500),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_payroll_variable_earnings_period UNIQUE (school_id, staff_id, month, year)
);

CREATE INDEX idx_payroll_variable_earnings_period
  ON payroll_variable_earnings (school_id, year, month);


CREATE TABLE payroll_custom_deductions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
  year SMALLINT NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  amount DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_payroll_custom_deductions_period UNIQUE (school_id, staff_id, month, year)
);

CREATE INDEX idx_payroll_custom_deductions_period
  ON payroll_custom_deductions (school_id, year, month);

CREATE TABLE payroll_custom_deductions_audit (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
  year SMALLINT NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  previous_amount DECIMAL(12,2),
  new_amount DECIMAL(12,2) NOT NULL CHECK (new_amount >= 0),
  reason TEXT NOT NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_payroll_custom_deductions_audit_period
  ON payroll_custom_deductions_audit (school_id, staff_id, year, month, changed_at DESC);

CREATE TABLE payroll_variable_earnings_audit (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  month SMALLINT NOT NULL,
  year SMALLINT NOT NULL,
  previous_values JSONB,
  new_values JSONB NOT NULL,
  reason TEXT NOT NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_payroll_variable_earnings_audit_period
  ON payroll_variable_earnings_audit (school_id, year, month, staff_id, changed_at DESC);

-- ── ADMISSIONS ──────────────────────────────────────
CREATE TABLE admissions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  date_of_birth DATE,
  gender VARCHAR(10),
  grade_applied VARCHAR(50),
  parent_name VARCHAR(200),
  parent_phone VARCHAR(20),
  parent_email VARCHAR(100),
  previous_school TEXT,
  documents_complete BOOLEAN DEFAULT false,
  status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','waitlisted')),
  notes TEXT,
  applied_at TIMESTAMP DEFAULT NOW(),
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMP,
  student_id UUID REFERENCES students(id)
);

-- ── NOTICES ─────────────────────────────────────────
CREATE TABLE notices (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  priority VARCHAR(10) DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  audience VARCHAR(20) DEFAULT 'all' CHECK (audience IN ('all','students','parents','staff','admin')),
  posted_by UUID REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW(),
  expires_at TIMESTAMP
);

-- ── CALENDAR ────────────────────────────────────────
CREATE TABLE calendar_events (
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
CREATE INDEX idx_calendar_events_school_date ON calendar_events(school_id, event_date);

-- ── LIBRARY ─────────────────────────────────────────
CREATE TABLE books (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  author VARCHAR(150),
  isbn VARCHAR(30),
  category VARCHAR(100),
  total_copies INTEGER NOT NULL DEFAULT 1,
  available_copies INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE book_loans (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  book_id UUID REFERENCES books(id) ON DELETE CASCADE,
  student_id UUID REFERENCES students(id),
  issued_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  returned_date DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','returned','lost')),
  fine_amount DECIMAL(10,2) DEFAULT 0,
  issued_by UUID REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── PAYMENT TRANSACTIONS (mobile money, etc.) ────────
CREATE TABLE payment_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  student_id UUID REFERENCES students(id),
  invoice_id UUID REFERENCES fee_invoices(id),
  provider VARCHAR(30) NOT NULL DEFAULT 'momo_sandbox',
  external_id VARCHAR(100),
  phone VARCHAR(20) NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','successful','failed')),
  failure_reason TEXT,
  initiated_by UUID REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW(),
  completed_at TIMESTAMP
);

-- ── MESSAGES ─────────────────────────────────────────
CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id),
  from_user_id UUID REFERENCES users(id),
  to_user_id UUID REFERENCES users(id),
  subject VARCHAR(200),
  body TEXT NOT NULL,
  is_read BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ── INDEXES ──────────────────────────────────────────
CREATE INDEX idx_students_school ON students(school_id);
CREATE INDEX idx_students_number ON students(student_number);
CREATE INDEX idx_attendance_student_date ON attendance_records(student_id, date);
CREATE INDEX idx_grades_student ON grades(student_id);
CREATE INDEX idx_fees_student ON fee_invoices(student_id);
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_school ON users(school_id);
CREATE INDEX idx_books_school ON books(school_id);
CREATE INDEX idx_loans_student ON book_loans(student_id);
CREATE INDEX idx_loans_book ON book_loans(book_id);
CREATE INDEX idx_password_resets_user ON password_resets(user_id);
CREATE INDEX idx_payment_tx_student ON payment_transactions(student_id);
CREATE INDEX idx_payment_tx_invoice ON payment_transactions(invoice_id);
CREATE INDEX idx_staff_attendance_staff_date ON staff_attendance(staff_id, date);
CREATE INDEX idx_staff_attendance_school_date ON staff_attendance(school_id, date);
CREATE INDEX idx_vehicles_school ON vehicles(school_id);
CREATE INDEX idx_routes_school ON bus_routes(school_id);
CREATE INDEX idx_stops_route ON route_stops(route_id);
CREATE INDEX idx_student_transport_student ON student_transport(student_id);
CREATE INDEX idx_vehicle_locations_vehicle_time ON vehicle_locations(vehicle_id, recorded_at DESC);
CREATE INDEX idx_manifest_route_date ON transport_manifest(route_id, date);
CREATE INDEX idx_manifest_student_date ON transport_manifest(student_id, date);
CREATE INDEX idx_leave_requests_staff ON leave_requests(staff_id);
CREATE INDEX idx_staff_documents_staff ON staff_documents(staff_id);
CREATE INDEX idx_staff_records_staff ON staff_records(staff_id);
CREATE INDEX idx_expenses_school_date ON expenses(school_id, expense_date);
CREATE INDEX idx_journal_lines_entry ON journal_lines(journal_entry_id);
CREATE INDEX idx_journal_lines_account ON journal_lines(account_id);
CREATE INDEX idx_accounts_school ON accounts(school_id);

-- ── AUDIT LOG ────────────────────────────────────────
-- Who changed what, from what to what, on every critical business mutation
-- (students, fees, grades, payroll, admissions). before_data/after_data hold
-- just the fields that actually changed, not full row dumps.
CREATE TABLE audit_logs (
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
CREATE INDEX idx_audit_logs_school_date ON audit_logs(school_id, created_at DESC);
CREATE INDEX idx_audit_logs_entity ON audit_logs(entity_type, entity_id);

-- Fine-grained financial permission overrides. Missing rows fall back to
-- the built-in role defaults in middleware/auth.js.
CREATE TABLE IF NOT EXISTS role_permissions (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id  UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  role       VARCHAR(30) NOT NULL,
  config     JSONB NOT NULL DEFAULT '{}',
  updated_at TIMESTAMP DEFAULT NOW(),
  CONSTRAINT uq_role_permissions_school_role UNIQUE (school_id, role)
);

-- ── SEED: Demo school & super admin ──────────────────
INSERT INTO schools (id, name, address, phone, email, latitude, longitude, geofence_radius_m)
VALUES ('11111111-1111-1111-1111-111111111111', 'Pebbles College International School', 'Cairo Road, Lusaka, Zambia', '+260977000001', 'admin@pebblescollege.edu.zm', -15.4167, 28.2833, 250);

-- Password: Admin@1234 (bcrypt hash)
INSERT INTO users (id, school_id, email, password_hash, role)
VALUES (
  '22222222-2222-2222-2222-222222222222',
  '11111111-1111-1111-1111-111111111111',
  'admin@pebblescollege.edu.zm',
  '$2a$10$4wnjsSyad52UbYbVsqewQugN7l6EbVsHn2PtTJHdqAFjkIprMnRSW',
  'admin'
);

INSERT INTO academic_years (id, school_id, name, start_date, end_date, is_current)
VALUES ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', '2026', '2026-01-13', '2026-11-28', true);

INSERT INTO terms (id, academic_year_id, name, start_date, end_date, is_current)
VALUES ('44444444-4444-4444-4444-444444444444', '33333333-3333-3333-3333-333333333333', 'Term 2', '2026-05-05', '2026-08-07', true);
