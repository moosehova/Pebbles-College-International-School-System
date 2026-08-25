-- OSHC (Outside School Hours Care) booking tables.

CREATE TABLE IF NOT EXISTS oshc_settings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE UNIQUE,
  rate_enrolled    DECIMAL(10,2) NOT NULL DEFAULT 160,
  rate_nonenrolled DECIMAL(10,2) NOT NULL DEFAULT 200,
  days_available   TEXT[]        NOT NULL DEFAULT ARRAY['Monday','Tuesday','Wednesday','Thursday','Friday'],
  start_time       TIME          NOT NULL DEFAULT '14:30',
  end_time         TIME          NOT NULL DEFAULT '17:30',
  is_active        BOOLEAN       NOT NULL DEFAULT true,
  updated_at       TIMESTAMP     DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oshc_bookings (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id  UUID REFERENCES schools(id) ON DELETE CASCADE,
  student_id UUID REFERENCES students(id) ON DELETE CASCADE,
  parent_id  UUID REFERENCES parents(id) ON DELETE CASCADE,
  week_start DATE    NOT NULL,  -- always the Monday of the booked week
  days       TEXT[]  NOT NULL,  -- e.g. ['Monday','Wednesday','Friday']
  total_cost DECIMAL(10,2) NOT NULL,
  status     VARCHAR(20) NOT NULL DEFAULT 'confirmed',
  notes      TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(student_id, week_start)
);

CREATE INDEX IF NOT EXISTS idx_oshc_bookings_school_week ON oshc_bookings(school_id, week_start);
CREATE INDEX IF NOT EXISTS idx_oshc_bookings_parent ON oshc_bookings(parent_id);
