-- Public website enquiries and visitor live chat.
-- Additive only: no existing tables or records are changed.

CREATE TABLE IF NOT EXISTS website_enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  full_name VARCHAR(140) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(40),
  topic VARCHAR(100) NOT NULL DEFAULT 'General enquiry',
  message TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'in_progress', 'resolved')),
  source VARCHAR(40) NOT NULL DEFAULT 'school_website',
  handled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_website_enquiries_school_status_date
  ON website_enquiries (school_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS website_chat_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  visitor_token UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  visitor_name VARCHAR(140) NOT NULL,
  visitor_email VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'closed')),
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_website_chat_school_status_last
  ON website_chat_conversations (school_id, status, last_message_at DESC);

CREATE TABLE IF NOT EXISTS website_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES website_chat_conversations(id) ON DELETE CASCADE,
  sender_type VARCHAR(12) NOT NULL CHECK (sender_type IN ('visitor', 'staff')),
  sender_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  sender_name VARCHAR(140) NOT NULL,
  body TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_website_chat_messages_conversation_date
  ON website_chat_messages (conversation_id, created_at);
